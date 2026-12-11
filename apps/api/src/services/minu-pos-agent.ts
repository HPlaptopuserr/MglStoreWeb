export type MinuAgentResponse<T = unknown> = {
  status?: string;
  message?: string;
  entity?: T;
};

type MinuTokenCacheEntry = {
  token: string;
  expiresAt: number;
};

export type MinuAgentContext = {
  username: string;
  password: string;
  branchId: string;
  baseUrl?: string | null;
};

export type MinuInvoiceResult = {
  invoice: string;
  status: string;
  message?: string;
  raw: MinuAgentResponse;
};

export class MinuAgentApiError extends Error {
  status?: string;
  raw: MinuAgentResponse;

  constructor(message: string, raw: MinuAgentResponse) {
    super(message);
    this.name = "MinuAgentApiError";
    this.status = raw.status;
    this.raw = raw;
  }
}

export const isMinuAgentApiError = (error: unknown): error is MinuAgentApiError =>
  error instanceof MinuAgentApiError;

export function describeMinuAgentInvoiceError(input: {
  message: string;
  terminalId: string;
  branchId?: string | null;
}) {
  const message = input.message.trim();
  if (!/(төхөөрөмжийн мэдээлэл олдсонгүй|device\s+(information\s+)?not\s+found)/iu.test(message)) {
    return message;
  }

  const branch = String(input.branchId || "").trim();
  return [
    `Minu дээр terminalId "${input.terminalId}"${branch ? ` нь branchId "${branch}"-д` : ""} бүртгэлгүй байна.`,
    "T6 төхөөрөмжийн Android Device ID/serial биш, Minu Agent terminalId оруулсан эсэх болон terminal тухайн Minu branch-д хуваарилагдсан эсэхийг шалгана уу.",
  ].join(" ");
}

export type MinuTxnEntity = {
  branchId?: string;
  paySource?: string;
  invoice?: string;
  terminalId?: string;
  type?: string;
  message?: string | null;
  error?: string | number | boolean | null;
  cardNo?: string;
  status?: string | number | null;
  rrn?: string | number | null;
  payerRrn?: string | number | null;
};

export type MinuTxnResult = {
  approved: boolean;
  declined: boolean;
  pending: boolean;
  apiStatus: string;
  terminalStatus: string;
  status: string;
  message?: string;
  transactionId?: string;
  entity?: MinuTxnEntity;
  raw: MinuAgentResponse<MinuTxnEntity>;
};

const tokenCache = new Map<string, MinuTokenCacheEntry>();
const tokenRequests = new Map<string, Promise<string>>();

export class MinuAgentAuthenticationError extends Error {}

export type MinuTokenOptions = {
  forceRefresh?: boolean;
  timeoutMs?: number;
};

function waitForMinuToken(request: Promise<string>, timeoutMs: number): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void request.then(token => {
      signal.removeEventListener("abort", abort);
      resolve(token);
    }, (error: unknown) => {
      signal.removeEventListener("abort", abort);
      reject(error);
    });
  });
}

const baseUrl = (context?: Pick<MinuAgentContext, "baseUrl">) =>
  (context?.baseUrl || process.env.MINU_AGENT_BASE_URL || "https://api.minu.mn").replace(/\/$/, "");

export function assertMinuAgentContext(context: Partial<MinuAgentContext> | null | undefined): MinuAgentContext {
  const username = String(context?.username || "").trim();
  const password = String(context?.password || "").trim();
  const branchId = String(context?.branchId || "").trim();
  if (!username || !password || !branchId) {
    throw new Error("Minu Agent username, password, branchId бүрэн тохируулаагүй байна");
  }
  return {
    username,
    password,
    branchId,
    baseUrl: context?.baseUrl || null,
  };
}

async function readJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Minu API JSON биш хариу буцаалаа: ${text.slice(0, 180)}`);
  }
}

async function fetchMinu<T>(
  path: string,
  init: RequestInit,
  context: Pick<MinuAgentContext, "baseUrl">,
): Promise<T> {
  const res = await fetch(`${baseUrl(context)}${path}`, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(30_000),
  });
  if (path === "/agent/login" && (res.status === 401 || res.status === 403)) {
    await res.body?.cancel();
    throw new MinuAgentAuthenticationError("Minu Agent нэвтрэх эрхийг зөвшөөрөөгүй байна");
  }
  const data = await readJsonResponse<T>(res);
  if (!res.ok) {
    const apiMessage =
      data && typeof data === "object" && "message" in data
        ? String((data as { message?: unknown }).message || "").trim()
        : "";
    throw new Error(apiMessage || `Minu API HTTP ${res.status}`);
  }
  return data;
}

export async function getMinuAgentToken(
  contextInput: MinuAgentContext,
  options: MinuTokenOptions = {},
): Promise<string> {
  const context = assertMinuAgentContext(contextInput);
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new RangeError("Minu login timeout буруу байна");
  }
  const cacheKey = `${baseUrl(context)}:${context.username}:${context.password}`;
  // Share an ongoing login for the exact account without extending a caller's
  // own deadline. Concurrent terminals must not start redundant login requests.
  const pending = tokenRequests.get(cacheKey);
  if (pending) return waitForMinuToken(pending, timeoutMs);
  const cached = tokenCache.get(cacheKey);
  if (!options.forceRefresh && cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }
  tokenCache.delete(cacheKey);
  const request = (async (): Promise<string> => {
    const data = await fetchMinu<MinuAgentResponse<string>>("/agent/login", {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: context.username, password: context.password }),
    }, context);
    if (data.status !== "000" || !data.entity) {
      throw new MinuAgentAuthenticationError(data.message || "Minu Agent login амжилтгүй");
    }
    tokenCache.set(cacheKey, { token: data.entity, expiresAt: Date.now() + 29 * 60 * 1000 });
    return data.entity;
  })();
  tokenRequests.set(cacheKey, request);
  const clearPending = () => { if (tokenRequests.get(cacheKey) === request) tokenRequests.delete(cacheKey); };
  void request.then(clearPending, clearPending);
  return waitForMinuToken(request, timeoutMs);
}

export async function createMinuAgentInvoice(params: {
  context: MinuAgentContext;
  // Authenticate before reserving the terminal. Login failure cannot charge it.
  token: string;
  terminalId: string;
  amount: number;
  invoice: string;
  branchId?: string | null;
  purchaseType?: "card" | "qr";
  deadline?: number;
}): Promise<MinuInvoiceResult> {
  const context = assertMinuAgentContext(params.context);
  const branchId = (params.branchId || "").trim() || context.branchId;
  const remaining = (params.deadline ?? Date.now() + 30_000) - Date.now();
  if (remaining <= 0) throw new Error("Картын 30 секундийн хүлээлт дууссан.");

  const data = await fetchMinu<MinuAgentResponse>("/agent/invoice", {
    signal: AbortSignal.timeout(Math.min(30_000, remaining)),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      terminalId: params.terminalId,
      invoice: params.invoice,
      branchId,
      amount: params.amount,
      purchaseType: params.purchaseType || "card",
    }),
  }, context);

  if (data.status !== "000") {
    throw new MinuAgentApiError(data.message || "Minu invoice үүсгэхэд алдаа гарлаа", data);
  }

  return {
    invoice: params.invoice,
    status: data.status,
    message: data.message,
    raw: data,
  };
}

/** Exact checkTxn cancellation response observed in production on 2026-11-07.
 * Code 10 alone, API success alone, or a message with an RRN is not cancellation. */
export function isMinuTerminalCancellation(data: MinuAgentResponse<MinuTxnEntity>): boolean {
  return String(data.status ?? "").trim() === "000" &&
    String(data.entity?.status ?? "").trim() === "10" &&
    String(data.entity?.error ?? "").trim().toLowerCase() === "true" &&
    ["Цуцлагдлаа", "Гүйлгээ цуцлагдлаа"].includes(String(data.entity?.message ?? "").trim()) &&
    Boolean(String(data.entity?.invoice ?? "").trim()) &&
    !String(data.entity?.rrn ?? "").trim();
}

/** Exact insufficient-funds checkTxn response observed in production.
 * Numeric status 10 or error=true alone remains an unknown outcome. */
export function isMinuInsufficientFunds(data: MinuAgentResponse<MinuTxnEntity>): boolean {
  return String(data.status ?? "").trim() === "000" &&
    String(data.entity?.status ?? "").trim() === "10" &&
    String(data.entity?.error ?? "").trim().toLowerCase() === "true" &&
    String(data.entity?.message ?? "").trim() === "Үлдэгдэл хүрээгүй" &&
    Boolean(String(data.entity?.invoice ?? "").trim()) &&
    !String(data.entity?.rrn ?? "").trim();
}

const TERMINAL_CYCLE_LIMIT_MESSAGE = "limit reached for total number of transactions in cycle";

const TERMINAL_FAILURE_MESSAGES = new Set([
  "not permitted",
  "transaction refused",
  "пин буруу",
  "system error",
  "systemerror",
  TERMINAL_CYCLE_LIMIT_MESSAGE,
]);

/** Explicit terminal errors settle the attempt and permit a deliberate retry.
 * Code 10 also carries intermediate prompts; never classify it on its own or
 * discard a conflicting bank reference. Preserve the provider reply for audit. */
export function isMinuTerminalRefusal(data: MinuAgentResponse<MinuTxnEntity>): boolean {
  return String(data.status ?? "").trim() === "000" &&
    String(data.entity?.status ?? "").trim() === "10" &&
    String(data.entity?.error ?? "").trim().toLowerCase() === "true" &&
    TERMINAL_FAILURE_MESSAGES.has(String(data.entity?.message ?? "").trim().toLowerCase()) &&
    Boolean(String(data.entity?.invoice ?? "").trim()) &&
    !String(data.entity?.rrn ?? "").trim();
}

export function parseMinuAgentTransactionResponse(
  data: MinuAgentResponse<MinuTxnEntity>,
): MinuTxnResult {
  const topStatus = String(data.status ?? "").trim();
  const entityStatus = String(data.entity?.status ?? "").trim();
  const rrn = String(data.entity?.rrn ?? "").trim();
  const entityError = String(data.entity?.error ?? "").trim();
  const normalizedEntityStatus = entityStatus.toUpperCase();
  const normalizedTopStatus = topStatus.toUpperCase();
  const normalizedEntityError = entityError.toUpperCase();
  const approvedStatuses = new Set([
    "000",
    "SUCCESS",
    "APPROVED",
    "PAID",
    "COMPLETED",
    "COMPLETE",
    "OK",
  ]);
  const declinedStatuses = new Set([
    "DECLINED",
    "FAILED",
    "FAIL",
    "CANCELLED",
    "CANCELED",
    "ERROR",
    "REJECTED",
  ]);
  const successErrorCodes = new Set([
    "",
    "0",
    "00",
    "000",
    "FALSE",
    "NULL",
    "UNDEFINED",
    "SUCCESS",
    "OK",
  ]);
  const hasFailureError = !successErrorCodes.has(normalizedEntityError);
  const explicitlyDeclined =
    isMinuTerminalCancellation(data) ||
    isMinuInsufficientFunds(data) ||
    isMinuTerminalRefusal(data) ||
    declinedStatuses.has(normalizedEntityError) ||
    declinedStatuses.has(normalizedEntityStatus) ||
    declinedStatuses.has(normalizedTopStatus);

  // Minu's top-level status means the checkTxn API call succeeded. The actual
  // payment result is normally in entity.status. Some terminal versions leave
  // that field empty after approval but return a bank RRN, which is also a
  // successful transaction signal as long as entity.error is not a failure.
  // Minu's document shows `error: "true"` on both the pending checkTxn
  // example and the successful webhook example. It is therefore not a
  // success/failure boolean. Only an explicit entity status (or an RRN with no
  // terminal failure code) proves that the card transaction was approved.
  const approved =
    !explicitlyDeclined &&
    normalizedTopStatus === "000" &&
    (approvedStatuses.has(normalizedEntityStatus) || (Boolean(rrn) && !hasFailureError));
  // An API error or a conflicting bank reference does not prove no debit.
  // Only a successful inquiry identifying a failed terminal invoice may unlock.
  const declined = !approved && explicitlyDeclined && normalizedTopStatus === "000" &&
    Boolean(String(data.entity?.invoice ?? "").trim()) && !rrn;
  // A successful checkTxn API call is not proof that the card was charged.
  // Unknown and intermediate terminal states must remain pending until Minu
  // returns an explicit paid state or a bank RRN.
  const pending = !approved && !declined;
  const status = entityStatus || topStatus;
  const confirmationFailed = pending && normalizedTopStatus === "000" &&
    !entityStatus && !rrn && normalizedEntityError === "TRUE";
  const cycleLimitDeclined = declined &&
    String(data.entity?.message ?? "").trim().toLowerCase() === TERMINAL_CYCLE_LIMIT_MESSAGE;

  return {
    approved,
    declined,
    pending,
    apiStatus: topStatus,
    terminalStatus: entityStatus,
    status,
    message: cycleLimitDeclined
      ? "Банк/терминал тухайн цикл дэх гүйлгээний тооны лимит хүрсэн гэж татгалзлаа. Лимитийг Minu/банкаар шалгуулна уу. QR эсвэл бэлнээр төлж болно."
      : confirmationFailed
      ? "Төлбөрийн баталгаажуулалт амжилтгүй. Minu гүйлгээний эцсийн төлөв буцаасангүй."
      : data.entity?.message || data.message,
    transactionId: rrn || data.entity?.invoice,
    entity: data.entity,
    raw: data,
  };
}

export async function checkMinuAgentTransaction(contextInput: MinuAgentContext, invoice: string, options: { deadline?: number } = {}): Promise<MinuTxnResult> {
  const context = assertMinuAgentContext(contextInput);
  const remaining = () => Math.max(1, Math.min(30_000, (options.deadline ?? Date.now() + 30_000) - Date.now()));
  if (options.deadline !== undefined && Date.now() >= options.deadline) throw new Error("Картын 30 секундийн хүлээлт дууссан.");
  const token = await getMinuAgentToken(context, { timeoutMs: remaining() });
  if (options.deadline !== undefined && Date.now() >= options.deadline) throw new Error("Картын 30 секундийн хүлээлт дууссан.");
  const data = await fetchMinu<MinuAgentResponse<MinuTxnEntity>>("/agent/checkTxn", {
    signal: AbortSignal.timeout(remaining()),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ invoice }),
  }, context);

  return parseMinuAgentTransactionResponse(data);
}

/** The provider diagnostics stay on the attempt for support and reconciliation. */
export const MINU_CARD_PENDING_MESSAGE =
  "Картын төлбөрийн хариу хүлээгдэж байна. Терминалаа шалгана уу. Энэ төлбөрөөр дахин карт бүү уншуулаарай.";
