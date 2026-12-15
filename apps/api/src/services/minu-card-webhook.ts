import { createHash, timingSafeEqual } from "node:crypto";
import type { CardPaymentAttempt, Prisma } from "@prisma/client";
import { minuCardStatusUpdate } from "./minu-card-reconciliation";
import { parseMinuAgentTransactionResponse, type MinuTxnEntity } from "./minu-pos-agent";

export function authenticateMinuWebhook(
  header: string | undefined,
  username: string | undefined,
  password: string | undefined,
): boolean {
  if (!username || !password || !header) return false;
  const match = /^Basic ([A-Za-z0-9+/]+=*)$/i.exec(header);
  if (!match) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(
    digest(Buffer.from(match[1], "base64").toString("utf8")),
    digest(`${username}:${password}`),
  );
}

function jsonObject(value: Prisma.JsonValue | undefined): Prisma.JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function scalar(value: unknown): string | null {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value).trim() : null;
}

export function parseMinuWebhook(body: unknown): MinuTxnEntity | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  const invoice = scalar(input.invoice);
  const branchId = scalar(input.branchId);
  const terminalId = scalar(input.terminalId);
  if (!invoice || invoice.length > 128 || !branchId || !terminalId) return null;
  // Card numbers are deliberately not retained in webhook history.
  return {
    invoice, branchId, terminalId,
    status: scalar(input.status), error: scalar(input.error),
    rrn: scalar(input.rrn), message: scalar(input.message) || undefined,
    type: scalar(input.type) || undefined,
  };
}

export function minuWebhookUpdate(
  attempt: CardPaymentAttempt,
  entity: MinuTxnEntity,
  amount: unknown,
  receivedAt = new Date(),
) {
  const payload = jsonObject(attempt.providerPayload);
  if (!payload || payload.provider !== "MINU_AGENT" || payload.invoice !== entity.invoice)
    throw new Error("INVOICE_MISMATCH");
  if (String(payload.branchId ?? "") !== entity.branchId) throw new Error("BRANCH_MISMATCH");
  // Minu checkTxn may expose its internal terminal ID instead of the Agent ID.
  const checkedTerminal = jsonObject(jsonObject(payload.checkTxn)?.entity)?.terminalId;
  if (entity.terminalId !== attempt.terminalId && entity.terminalId !== String(checkedTerminal ?? ""))
    throw new Error("TERMINAL_MISMATCH");
  if (amount !== undefined && amount !== null) {
    const text = scalar(amount);
    if (!text || !/^\d+(\.\d{1,2})?$/.test(text) || Number(text) !== Number(attempt.amount))
      throw new Error("AMOUNT_MISMATCH");
  }
  const result = parseMinuAgentTransactionResponse({ status: "000", entity });
  // An unknown callback is not a terminal outcome, and must not refresh polling
  // timestamps or downgrade a known result. The documented error=true alone
  // does not establish failure, even on a successful callback.
  if (result.pending) return { result, data: null };
  const eligible = attempt.status === "DECLINED" && result.approved
    ? { ...attempt, status: "PENDING" as const } : attempt;
  const update = minuCardStatusUpdate(eligible, result);
  if (!update) return { result, data: null };
  const data: Prisma.CardPaymentAttemptUpdateManyMutationInput = {
    ...update,
    providerPayload: {
      ...payload,
      minuWebhook: { receivedAt: receivedAt.toISOString(), entity: { ...entity } },
    } as Prisma.InputJsonObject,
  };
  return { result, data };
}
