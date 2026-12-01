import { buildVatRecoveryPayload } from "../utils/ebarimt-vat-recovery";
import { calculateEbarimtVat } from "../utils/ebarimt-vat";
import type { PosReceipt } from "../types/receipt.types";
import type { RegisterConfig, SalePaymentLine } from "../types/pos.types";
import {
  EBARIMT_GROCERY_FALLBACK_CLASSIFICATION_CODE,
  isValidEbarimtTaxProductCode,
  normalizePosMeasureUnit,
  POS_WEIGHT_STEP_KG,
} from "@mgl/types";
import { posRequest } from "./_pos-client";

type EbarimtPayment = {
  code: string;
  status: "PAID";
  paidAmount: number;
};

export type EbarimtInfo = {
  operatorTIN?: string;
  operatorName?: string;
  posNo?: string;
  lastSentDate?: string | null;
  version?: string;
  merchants?: Array<{
    tin?: string;
    name?: string;
    vatPayer?: boolean;
  }>;
};

type EbarimtReceiptContent = {
  totalAmount?: number | string;
  totalVAT?: number | string;
  totalCityTax?: number | string;
  id?: string;
  billId?: string;
  ddtd?: string;
  status?: string;
  qrData?: string;
  qrdata?: string;
  qrText?: string;
  qrCode?: string;
  qr?: string;
  lottery?: string;
  lotteryNo?: string;
  date?: string;
  receipts?: Array<{
    id?: string;
    receiptId?: string;
    qrData?: string;
    qrdata?: string;
    qrText?: string;
    qrCode?: string;
    qr?: string;
    lottery?: string;
    lotteryNo?: string;
  }>;
  message?: string;
};

type EbarimtWrapperResponse = {
  StatusCode?: number;
  Content?: string;
  message?: string;
};

export type LocalInvalidReceipt = {
  id: string;
  [key: string]: unknown;
};

export type EbarimtBuyer =
  | { type: "B2C" }
  | { type: "B2B"; tin: string; regNo?: string; name?: string | null };

export type EbarimtTinLookupResult = {
  regNo: string;
  tin: string;
  name?: string | null;
};

export type AttachEbarimtPayload = {
  status: "SUCCESS" | "FAILED";
  billId?: string | null;
  receiptId?: string | null;
  qrData?: string | null;
  lottery?: string | null;
  date?: string | null;
  error?: string | null;
  payload?: unknown;
  receiptType?: "B2C" | "B2B" | null;
  customerName?: string | null;
  customerTin?: string | null;
  customerRegNo?: string | null;
};

export type EbarimtReturnReceiptResult = {
  id: string;
  date: string;
  response: unknown;
};

const money = (value: number) => Math.round((Number(value) || 0) * 100) / 100;
const DEFAULT_POS_API_URL = "http://localhost:7080";
const DEFAULT_LOCAL_BRIDGE_URL = "http://127.0.0.1:7420";
const BRIDGE_TIN_LOOKUP_TIMEOUT_MS = 3_500;
const DEFAULT_BRANCH_NO = "001";
const DEFAULT_DISTRICT_CODE = "0101";
const DEFAULT_CLASSIFICATION_CODE =
  EBARIMT_GROCERY_FALLBACK_CLASSIFICATION_CODE;
const EBARIMT_CONFIG = {
  BRANCH_NO: process.env.NEXT_PUBLIC_EBARIMT_BRANCH_NO,
  DISTRICT_CODE: process.env.NEXT_PUBLIC_EBARIMT_DISTRICT_CODE,
  CLASSIFICATION_CODE: process.env.NEXT_PUBLIC_EBARIMT_CLASSIFICATION_CODE,
};

class PosApiHttpError extends Error {}
export class EbarimtTinLookupUnavailableError extends Error {}
class BridgeTinLookupError extends Error {
  constructor(
    message: string,
    readonly final = false,
  ) {
    super(message);
  }
}

function getPosApiUrl(baseUrlOverride?: string | null) {
  const configured =
    baseUrlOverride ||
    process.env.NEXT_PUBLIC_EBARIMT_POS_API_URL ||
    (typeof window !== "undefined"
      ? localStorage.getItem("mgl_ebarimt_pos_api_url")
      : "") ||
    DEFAULT_POS_API_URL;
  return configured.replace(/\/+$/, "");
}

function getPosApiFetchUrls(path: string, baseUrlOverride?: string | null) {
  const baseUrl = getPosApiUrl(baseUrlOverride);
  if (typeof window !== "undefined") {
    const params = new URLSearchParams({ path });
    if (baseUrl) params.set("baseUrl", baseUrl);
    const proxyUrl = `/api/ebarimt/posapi?${params.toString()}`;
    const directUrl = `${baseUrl}${path}`;
    return directUrl === proxyUrl ? [proxyUrl] : [directUrl, proxyUrl];
  }

  return [`${baseUrl}${path}`];
}

function getEbarimtConfig(key: keyof typeof EBARIMT_CONFIG, fallback: string) {
  const envValue = EBARIMT_CONFIG[key];
  return String(envValue || fallback).trim() || fallback;
}

function pickText(...values: unknown[]) {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return null;
}

function getRegisterPosApiUrl(register?: RegisterConfig | null) {
  return register?.ebarimtPosApiUrl || null;
}

function normalizeTin(value: unknown) {
  return String(value ?? "").replace(/\D/g, "");
}

function getStoredBridgeUrl() {
  if (typeof window === "undefined") return "";
  try {
    return (
      localStorage.getItem("mgl_ebarimt_tin_bridge_url") ||
      localStorage.getItem("mgl_pos_bridge_url") ||
      ""
    );
  } catch {
    return "";
  }
}

function getTinLookupBridgeUrls(register?: RegisterConfig | null) {
  const candidates = [
    register?.terminalBridgeUrl || "",
    getStoredBridgeUrl(),
    DEFAULT_LOCAL_BRIDGE_URL,
  ];
  return Array.from(
    new Set(
      candidates
        .map((url) =>
          String(url || "")
            .trim()
            .replace(/\/+$/, ""),
        )
        .filter(Boolean),
    ),
  );
}

function isValidTin(value: unknown) {
  return /^\d{11,14}$/.test(normalizeTin(value));
}

async function lookupEbarimtTinFromBridge(
  regNo: string,
  register?: RegisterConfig | null,
): Promise<EbarimtTinLookupResult | null> {
  if (typeof window === "undefined") return null;

  for (const bridgeUrl of getTinLookupBridgeUrls(register)) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      BRIDGE_TIN_LOOKUP_TIMEOUT_MS,
    );

    try {
      const res = await fetch(
        `${bridgeUrl}/ebarimt/tin?regNo=${encodeURIComponent(regNo)}`,
        {
          cache: "no-store",
          signal: controller.signal,
        },
      );
      const text = await res.text();

      let payload: Partial<EbarimtTinLookupResult> & { message?: string } = {};
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        if (res.status === 404) continue;
        throw new BridgeTinLookupError(
          `Local bridge TIN lookup returned non-JSON (HTTP ${res.status})`,
        );
      }

      if (!res.ok) {
        if (res.status >= 500) continue;
        throw new BridgeTinLookupError(
          payload.message ||
            `Local bridge TIN lookup failed (HTTP ${res.status})`,
          true,
        );
      }

      const tin = normalizeTin(payload.tin);
      if (!isValidTin(tin)) {
        throw new BridgeTinLookupError(
          "Local bridge returned invalid TIN",
          true,
        );
      }

      return {
        regNo: String(payload.regNo || regNo).replace(/\D/g, "") || regNo,
        tin,
        name: pickText(payload.name),
      };
    } catch (error) {
      if (error instanceof BridgeTinLookupError && error.final) throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

function selectMerchant(info: EbarimtInfo, register?: RegisterConfig | null) {
  const configuredTin = normalizeTin(register?.ebarimtMerchantTin);
  const merchants = Array.isArray(info.merchants) ? info.merchants : [];

  if (configuredTin) {
    const merchant = merchants.find(
      (item) => normalizeTin(item.tin) === configuredTin,
    );
    if (merchants.length > 0 && !merchant) {
      throw new Error(
        "Configured eBarimt merchantTin was not found in PosAPI /rest/info",
      );
    }
    return {
      merchant,
      merchantTin: configuredTin,
    };
  }

  if (merchants.length > 1) {
    throw new Error(
      "Multiple eBarimt merchants found. Set ebarimtMerchantTin on this POS register.",
    );
  }

  const merchant = merchants[0];
  return {
    merchant,
    merchantTin: normalizeTin(merchant?.tin) || normalizeTin(info.operatorTIN),
  };
}

async function fetchLocalPosApiUrl<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 10_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init?.headers);
    if (init?.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const res = await fetch(url, {
      ...init,
      headers,
      signal: init?.signal || controller.signal,
      cache: "no-store",
    });

    const raw = await res.text();
    if (!res.ok) {
      throw new PosApiHttpError(
        raw || `eBarimt PosAPI алдаа гарлаа (HTTP ${res.status})`,
      );
    }

    if (!raw) return {} as T;

    try {
      return JSON.parse(raw) as T;
    } catch {
      return raw as T;
    }
  } catch (error: any) {
    if (error?.name === "AbortError") {
      throw new Error("eBarimt PosAPI timeout боллоо");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLocalPosApi<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 10_000,
  baseUrlOverride?: string | null,
): Promise<T> {
  const urls = getPosApiFetchUrls(path, baseUrlOverride);
  let lastError: unknown;

  for (const url of urls) {
    try {
      return await fetchLocalPosApiUrl<T>(url, init, timeoutMs);
    } catch (error) {
      lastError = error;
      // A failed response does not prove that a receipt mutation was rejected.
      // Trying a second transport could issue the same fiscal receipt twice.
      const method = (init?.method || "GET").toUpperCase();
      if (error instanceof PosApiHttpError || !["GET", "HEAD"].includes(method)) break;
    }
  }

  throw lastError;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

function receiptIdFrom(value: Record<string, unknown>) {
  return pickText(
    value.id,
    value.receiptId,
    value.billId,
    value.ddtd,
    value.saleId,
  );
}

export interface InvalidReceiptSnapshot {
  receipts: LocalInvalidReceipt[];
  recognized: boolean;
  rawKind: string;
  keys: string[];
}

export function parseInvalidReceiptSnapshot(raw: unknown): InvalidReceiptSnapshot {
  const value = parseMaybeJson(raw);
  const keys = typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.keys(value).slice(0, 20) : [];
  if (Array.isArray(value)) {
    const receipts = value.flatMap((item: unknown) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
      const record = item as Record<string, unknown>;
      const id = receiptIdFrom(record);
      return id ? [{ ...record, id }] : [];
    });
    return { receipts, recognized: receipts.length === value.length, rawKind: "array", keys };
  }
  if (typeof value !== "object" || value === null)
    return { receipts: [], recognized: false, rawKind: value === null ? "null" : typeof value, keys };
  const record = value as Record<string, unknown>;
  for (const key of ["Content", "content", "data", "receipts", "list", "items"]) {
    if (key in record) {
      const nested = parseInvalidReceiptSnapshot(record[key]);
      return { ...nested, rawKind: "object", keys };
    }
  }
  const id = receiptIdFrom(record);
  return { receipts: id ? [{ ...record, id }] : [], recognized: Boolean(id), rawKind: "object", keys };
}

export async function getLocalEbarimtInfo(
  register?: RegisterConfig | null,
): Promise<EbarimtInfo> {
  return fetchLocalPosApi<EbarimtInfo>(
    "/rest/info",
    undefined,
    10_000,
    getRegisterPosApiUrl(register),
  );
}

export async function sendLocalEbarimtData(
  register?: RegisterConfig | null,
): Promise<EbarimtInfo> {
  const baseUrl = getRegisterPosApiUrl(register);
  await fetchLocalPosApi<unknown>(
    "/rest/sendData",
    undefined,
    600_000,
    baseUrl,
  );
  return getLocalEbarimtInfo(register);
}

export async function lookupEbarimtTin(
  regNo: string,
  register?: RegisterConfig | null,
): Promise<EbarimtTinLookupResult> {
  const normalized = regNo.replace(/\D/g, "");
  const bridgeResult = await lookupEbarimtTinFromBridge(normalized, register);
  if (bridgeResult) return bridgeResult;

  const res = await fetch(
    `/api/ebarimt/tin?regNo=${encodeURIComponent(normalized)}`,
    {
      cache: "no-store",
    },
  ).catch(() => {
    throw new EbarimtTinLookupUnavailableError("eBarimt TIN лавлагаа түр боломжгүй байна.");
  });
  const payload = await res.json().catch(() => ({}));

  if (!res.ok) {
    if (res.status >= 500) {
      throw new EbarimtTinLookupUnavailableError("eBarimt TIN лавлагаа түр боломжгүй байна.");
    }
    throw new Error(
      payload?.message || `eBarimt TIN lookup failed (HTTP ${res.status})`,
    );
  }

  const result = payload as Partial<EbarimtTinLookupResult>;
  const tin = normalizeTin(result.tin);
  const name = pickText(result.name);
  if (!isValidTin(tin)) {
    throw new Error("Байгууллагын TIN мэдээлэл дутуу ирлээ");
  }

  return {
    regNo: String(result.regNo || normalized).replace(/\D/g, "") || normalized,
    tin,
    name,
  };
}

export async function getLocalEbarimtInvalidReceiptSnapshot(
  register?: RegisterConfig | null,
): Promise<InvalidReceiptSnapshot> {
  const raw = await fetchLocalPosApi<unknown>(
    "/rest/receipt/invalid/list", undefined, 10_000, getRegisterPosApiUrl(register),
  );
  return parseInvalidReceiptSnapshot(raw);
}

export async function getLocalEbarimtInvalidReceipts(
  register?: RegisterConfig | null,
): Promise<LocalInvalidReceipt[]> {
  const snapshot = await getLocalEbarimtInvalidReceiptSnapshot(register);
  if (!snapshot.recognized) throw new Error("PosAPI-ийн баримтын жагсаалтыг баталгаажуулж чадсангүй.");
  return snapshot.receipts;
}

export async function sendLocalEbarimtInvalidReceipt(
  id: string,
  register?: RegisterConfig | null,
): Promise<unknown> {
  return fetchLocalPosApi<unknown>(
    `/rest/receipt/invalid/send/${encodeURIComponent(id)}`,
    undefined,
    10_000,
    getRegisterPosApiUrl(register),
  );
}

export async function sendAllLocalEbarimtInvalidReceipts(
  register?: RegisterConfig | null,
): Promise<{
  total: number;
  sent: number;
  failed: Array<{ id: string; error: string }>;
  receipts: LocalInvalidReceipt[];
}> {
  const receipts = await getLocalEbarimtInvalidReceipts(register);
  const failed: Array<{ id: string; error: string }> = [];
  let sent = 0;

  for (const receipt of receipts) {
    try {
      await sendLocalEbarimtInvalidReceipt(receipt.id, register);
      sent += 1;
    } catch (error: any) {
      failed.push({
        id: receipt.id,
        error: error?.message || "Invalid receipt send failed",
      });
    }
  }

  return { total: receipts.length, sent, failed, receipts };
}

function parseReceiptResponse(
  raw: EbarimtWrapperResponse | EbarimtReceiptContent,
): EbarimtReceiptContent {
  if ("Content" in raw) {
    if (raw.StatusCode && raw.StatusCode >= 400) {
      throw new Error(
        raw.message || "eBarimt PosAPI баримт үүсгэхэд алдаа гарлаа",
      );
    }
    if (!raw.Content) return {};
    return JSON.parse(raw.Content) as EbarimtReceiptContent;
  }
  return raw;
}

function paymentCode(method: string) {
  const normalized = method.toUpperCase();
  if (normalized === "CARD") return "PAYMENT_CARD";
  if (normalized === "QR" || normalized === "QPAY") return "BANK_TRANSFER_QPAY";
  return "CASH";
}

function buildPayments(
  receipt: PosReceipt,
  payments: SalePaymentLine[],
): EbarimtPayment[] {
  const source =
    payments.length > 0
      ? payments
      : [{ method: receipt.paymentMethod, amount: receipt.grandTotal }];
  const result: EbarimtPayment[] = source.map((item) => {
    if (!Number.isFinite(item.amount) || item.amount < 0) throw new Error("eBarimt төлбөрийн дүн буруу байна.");
    return { code: paymentCode(item.method), status: "PAID", paidAmount: money(item.amount) };
  });
  const paidCents = result.reduce((sum, item) => sum + Math.round(item.paidAmount * 100), 0);
  const totalCents = Math.round(receipt.grandTotal * 100);
  if (!Number.isSafeInteger(totalCents) || totalCents < 0 || paidCents !== totalCents ||
      (payments.length === 0 && Number(receipt.loyalty?.redeemedPoints || 0) > 0)) {
    throw new Error("eBarimt нийт дүн болон төлбөрийн задаргаа зөрүүтэй байна. M Point ашигласан бол татварын төлбөрийн ангиллыг баталгаажуулна уу. Давхар төлбөр авахгүй.");
  }
  return result;
}

function makeBillIdSuffix(receiptNo: string) {
  const suffix = receiptNo.replace(/[^a-z0-9]/gi, "").slice(-20);
  return suffix || `T${Date.now()}`;
}

function numericBarcode(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 13);
  return digits.padEnd(13, "0") || "0000000000000";
}

function vatAmount(total: number, explicitTax: number, vatPayer: boolean) {
  if (!vatPayer) return 0;
  if (explicitTax > 0) return money(explicitTax);
  return money(total / 11);
}

function lineVatAmount(
  line: PosReceipt["lines"][number],
  total: number,
  vatPayer: boolean,
  receiptTaxType: string,
) {
  if (receiptTaxType !== "VAT_ABLE") return 0;
  return vatAmount(total, line.taxAmount, vatPayer);
}

const TAX_TYPES_REQUIRING_PRODUCT_CODE = new Set(["VAT_FREE", "VAT_ZERO"]);

function normalizedReceiptTaxType(value: unknown) {
  const taxType = String(value || "VAT_ABLE").toUpperCase();
  if (
    taxType === "VAT_FREE" ||
    taxType === "VAT_ZERO" ||
    taxType === "NOT_VAT"
  ) {
    return taxType;
  }
  return "VAT_ABLE";
}

function normalizedTaxProductCode(value: unknown) {
  const code = String(value ?? "").replace(/\D/g, "");
  return code.length === 3 ? code : "";
}

function getLineTaxProductCode(
  line: PosReceipt["lines"][number],
  receiptTaxType: string,
) {
  if (!TAX_TYPES_REQUIRING_PRODUCT_CODE.has(receiptTaxType)) return "";
  const code = normalizedTaxProductCode(line.taxProductCode);
  if (code && isValidEbarimtTaxProductCode(receiptTaxType, code)) return code;
  throw new Error(
    `${line.name} бараанд ${receiptTaxType} төрлийн албан жагсаалтын 3 оронтой eBarimt татварын код сонгоогүй байна.`,
  );
}

function padDatePart(value: number) {
  return String(value).padStart(2, "0");
}

function formatPosApiReceiptDate(value: unknown) {
  const text = String(value ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) return text;

  const parsed = text ? new Date(text.replace(" ", "T")) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return "";
  const useUtcParts = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text);
  const year = useUtcParts ? parsed.getUTCFullYear() : parsed.getFullYear();
  const month = useUtcParts ? parsed.getUTCMonth() + 1 : parsed.getMonth() + 1;
  const day = useUtcParts ? parsed.getUTCDate() : parsed.getDate();
  const hours = useUtcParts ? parsed.getUTCHours() : parsed.getHours();
  const minutes = useUtcParts ? parsed.getUTCMinutes() : parsed.getMinutes();
  const seconds = useUtcParts ? parsed.getUTCSeconds() : parsed.getSeconds();

  return [
    year,
    "-",
    padDatePart(month),
    "-",
    padDatePart(day),
    " ",
    padDatePart(hours),
    ":",
    padDatePart(minutes),
    ":",
    padDatePart(seconds),
  ].join("");
}

function assertReturnReceiptResponse(raw: unknown) {
  const parsed = parseMaybeJson(raw);
  if (typeof parsed !== "object" || parsed === null) return;

  const value = parsed as Record<string, unknown>;
  const statusCode = Number(
    value.StatusCode ?? value.statusCode ?? value.status,
  );
  if (Number.isFinite(statusCode) && statusCode >= 400) {
    throw new Error(
      pickText(value.message, value.Message, value.error) ||
        `eBarimt return failed (status ${statusCode})`,
    );
  }
}

export async function returnLocalEbarimtReceipt(
  receipt: PosReceipt,
  register?: RegisterConfig | null,
): Promise<EbarimtReturnReceiptResult | null> {
  if (String(receipt.ebarimt?.status || "").toUpperCase() !== "SUCCESS")
    return null;

  const id = pickText(receipt.ebarimt?.billId, receipt.ebarimt?.receiptId);
  if (!id) {
    throw new Error("eBarimt return requires original receipt billId.");
  }

  const date = formatPosApiReceiptDate(
    receipt.ebarimt?.date || receipt.createdAt,
  );
  if (!date) {
    throw new Error("eBarimt return requires original receipt date.");
  }

  const response = await fetchLocalPosApi<unknown>(
    "/rest/receipt",
    { method: "DELETE", body: JSON.stringify({ id, date }) },
    10_000,
    getRegisterPosApiUrl(register),
  );
  assertReturnReceiptResponse(response);
  return { id, date, response };
}

export async function issueLocalEbarimtReceipt(
  receipt: PosReceipt,
  payments: SalePaymentLine[],
  register?: RegisterConfig | null,
  buyer: EbarimtBuyer = { type: "B2C" },
  beforeDispatch?: () => void | Promise<void>,
): Promise<AttachEbarimtPayload> {
  const baseUrl = getRegisterPosApiUrl(register);
  const info = await fetchLocalPosApi<EbarimtInfo>(
    "/rest/info",
    undefined,
    10_000,
    baseUrl,
  );
  const { merchant, merchantTin } = selectMerchant(info, register);
  const posNo = pickText(register?.ebarimtPosNo, info.posNo);

  if (!merchantTin || !posNo) {
    throw new Error("eBarimt PosAPI дээр merchant эсвэл posNo олдсонгүй");
  }

  const vatPayer = merchant?.vatPayer !== false;
  const groupedReceipts = new Map<
    string,
    {
      taxType: string;
      totalAmount: number;
      totalVAT: number;
      totalCityTax: number;
      items: Array<{
        name: string;
        barCode: string;
        barCodeType: string;
        classificationCode: string;
        taxProductCode?: string;
        measureUnit: string;
        qty: number;
        unitPrice: number;
        totalAmount: number;
        totalVAT: number;
        totalCityTax: number;
      }>;
    }
  >();

  receipt.lines.forEach((line) => {
    // A non-VAT merchant still reports an ordinary domestic sale as VAT_ABLE;
    // PosAPI represents that merchant's VAT amount as zero.
    const receiptTaxType = vatPayer
      ? normalizedReceiptTaxType(line.taxType)
      : "VAT_ABLE";
    const totalAmount = money(line.lineTotal);
    const measureUnit = normalizePosMeasureUnit(line.measureUnit);
    const minimumQty = measureUnit === "kg" ? POS_WEIGHT_STEP_KG : 1;
    const qty = Math.max(minimumQty, Number(line.qty) || minimumQty);
    const taxProductCode = getLineTaxProductCode(line, receiptTaxType);
    const item = {
      name: line.name,
      barCode: numericBarcode(line.productId),
      barCodeType: "UNDEFINED",
      classificationCode:
        line.classificationCode ||
        getEbarimtConfig("CLASSIFICATION_CODE", DEFAULT_CLASSIFICATION_CODE),
      ...(taxProductCode ? { taxProductCode } : {}),
      measureUnit,
      qty,
      unitPrice: money(totalAmount / qty),
      totalAmount,
      totalVAT: lineVatAmount(line, totalAmount, vatPayer, receiptTaxType),
      totalCityTax: money(line.cityTaxAmount || 0),
    };
    const group = groupedReceipts.get(receiptTaxType) || {
      taxType: receiptTaxType,
      totalAmount: 0,
      totalVAT: 0,
      totalCityTax: 0,
      items: [],
    };
    group.items.push(item);
    group.totalAmount = money(group.totalAmount + item.totalAmount);
    group.totalVAT = money(group.totalVAT + item.totalVAT);
    group.totalCityTax = money(group.totalCityTax + item.totalCityTax);
    groupedReceipts.set(receiptTaxType, group);
  });
  const receiptGroups = Array.from(groupedReceipts.values()).map((group) => {
    const allocation = calculateEbarimtVat(group.items, vatPayer, group.taxType);
    return {
      ...group,
      totalVAT: allocation.totalVAT,
      items: group.items.map((item, index) => ({
        ...item,
        totalVAT: allocation.itemVAT[index],
      })),
    };
  });
  const totalVAT = money(
    receiptGroups.reduce((sum, group) => sum + group.totalVAT, 0),
  );
  const totalCityTax = money(
    receiptGroups.reduce((sum, group) => sum + group.totalCityTax, 0),
  );
  const isB2B = buyer.type === "B2B";

  const payload = {
    totalAmount: money(receipt.grandTotal),
    totalVAT,
    totalCityTax,
    branchNo: getEbarimtConfig("BRANCH_NO", DEFAULT_BRANCH_NO),
    districtCode: getEbarimtConfig("DISTRICT_CODE", DEFAULT_DISTRICT_CODE),
    merchantTin,
    posNo,
    type: isB2B ? "B2B_RECEIPT" : "B2C_RECEIPT",
    ...(isB2B ? { customerTin: buyer.tin } : {}),
    billIdSuffix: makeBillIdSuffix(receipt.receiptNo),
    receipts: receiptGroups.map((group) => ({
      totalAmount: group.totalAmount,
      taxType: group.taxType,
      merchantTin,
      ...(isB2B ? { customerTin: buyer.tin } : {}),
      totalVAT: group.totalVAT,
      totalCityTax: group.totalCityTax,
      items: group.items,
    })),
    payments: buildPayments(receipt, payments),
  };

  const itemTotalCents = receiptGroups.reduce((sum, group) => sum + Math.round(group.totalAmount * 100), 0);
  if (itemTotalCents !== Math.round(payload.totalAmount * 100)) {
    throw new Error("eBarimt барааны нийлбэр болон борлуулалтын нийт дүн зөрүүтэй байна. Борлуулалтын баримтаа шалгана уу.");
  }
  await beforeDispatch?.();
  const raw = await fetchLocalPosApi<
    EbarimtWrapperResponse | EbarimtReceiptContent
  >(
    "/rest/receipt",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    10_000,
    baseUrl,
  );
  const content = parseReceiptResponse(raw);

  if (String(content.status || "").toUpperCase() !== "SUCCESS") {
    throw new Error(
      content.message || "eBarimt баримт SUCCESS төлөвтэй ирсэнгүй",
    );
  }

  for (const field of ["totalAmount", "totalVAT", "totalCityTax"] as const) {
    const reported = content[field];
    if (reported !== undefined && (!Number.isFinite(Number(reported)) || String(reported).trim() === "" ||
        Math.round(Number(reported) * 100) !== Math.round(payload[field] * 100))) {
      throw new Error(`eBarimt хариуны ${field} дүн борлуулалтын илгээсэн дүнтэй зөрүүтэй байна. PosAPI дээр өмнөх баримтыг шалгана уу; дахин баримт үүсгэхгүй.`);
    }
  }

  const firstReceipt = Array.isArray(content.receipts)
    ? content.receipts[0]
    : undefined;
  const billId = pickText(content.id, content.billId, content.ddtd);
  const receiptId = pickText(firstReceipt?.id, firstReceipt?.receiptId);
  const qrData = pickText(
    content.qrData,
    content.qrdata,
    content.qrText,
    content.qrCode,
    content.qr,
    firstReceipt?.qrData,
    firstReceipt?.qrdata,
    firstReceipt?.qrText,
    firstReceipt?.qrCode,
    firstReceipt?.qr,
  );
  const lottery = pickText(
    content.lottery,
    content.lotteryNo,
    firstReceipt?.lottery,
    firstReceipt?.lotteryNo,
  );

  return {
    status: "SUCCESS",
    billId,
    receiptId,
    qrData,
    lottery,
    date: pickText(content.date),
    payload: content,
    receiptType: buyer.type,
    customerName: buyer.type === "B2B" ? pickText(buyer.name) : null,
    customerTin: buyer.type === "B2B" ? buyer.tin : null,
    customerRegNo: buyer.type === "B2B" ? pickText(buyer.regNo) : null,
  };
}

export async function attachEbarimtReceipt(
  saleId: string,
  payload: AttachEbarimtPayload,
): Promise<Pick<PosReceipt, "ebarimt">> {
  return posRequest<Pick<PosReceipt, "ebarimt">>(
    saleId.startsWith("credit-payment:")
      ? `/pos/credit-payments/${encodeURIComponent(saleId.slice("credit-payment:".length))}/ebarimt`
      : `/pos/sales/${encodeURIComponent(saleId)}/ebarimt`,
    {
      method: "POST",
      body: payload,
      signal: AbortSignal.timeout(15_000),
    },
  );
}


export async function correctRejectedEbarimtVat(
  source: unknown, receiptNo: string, originalId: string, totalAmount: number,
  register: RegisterConfig,
): Promise<unknown> {
  const payload = buildVatRecoveryPayload(source, receiptNo, originalId, totalAmount);
  const raw = await fetchLocalPosApi<EbarimtWrapperResponse | EbarimtReceiptContent>(
    "/rest/receipt", { method: "POST", body: JSON.stringify(payload) }, 10_000, getRegisterPosApiUrl(register),
  );
  const response = parseReceiptResponse(raw);
  if (response.status !== "SUCCESS") throw new Error(response.message || "PosAPI баримтын засварыг баталгаажуулаагүй байна.");
  return response;
}
