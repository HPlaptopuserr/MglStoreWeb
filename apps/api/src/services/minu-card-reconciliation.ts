import { MINU_CARD_WAIT_MS } from "@mgl/types";
import { prisma, PosPaymentStatus, Prisma } from "@mgl/database";
import type { CardPaymentAttempt } from "@prisma/client";
import { getMinuAgentContextForRegister } from "./minu-register-context";
import { checkMinuAgentTransaction, type MinuTxnResult } from "./minu-pos-agent";
import { checkoutFromPayload, releaseResolvedCheckoutReservation } from "./pos-card-checkout";
import { lockOrganizationInventory } from "./vendor-inventory-warehouse.service";

export function minuCardInvoice(attempt: CardPaymentAttempt): string | null {
  const payload = attempt.providerPayload;
  if (
    attempt.consumedAt || attempt.saleReference ||
    (attempt.status !== PosPaymentStatus.PENDING && attempt.status !== PosPaymentStatus.FAILED) ||
    !payload || typeof payload !== "object" || Array.isArray(payload) ||
    payload.provider !== "MINU_AGENT" || typeof payload.invoice !== "string"
  ) return null;
  return payload.invoice.trim() || null;
}

/** Explicit terminal approval is sufficient; some Minu terminals omit the RRN. */
export function minuCardStatusUpdate(
  attempt: CardPaymentAttempt,
  result: MinuTxnResult,
): Prisma.CardPaymentAttemptUpdateManyMutationInput | null {
  const invoice = minuCardInvoice(attempt);
  if (!invoice) return null;
  if ((result.approved || result.declined || result.entity?.invoice) && result.entity?.invoice !== invoice) {
    throw new Error("Minu хариуны нэхэмжлэх төлбөртэй таарахгүй байна");
  }
  const payload = attempt.providerPayload as Prisma.JsonObject;
  return {
    status: result.approved ? PosPaymentStatus.APPROVED
      : result.declined ? PosPaymentStatus.DECLINED : PosPaymentStatus.PENDING,
    ...(result.approved ? {
      transactionId: result.transactionId || invoice,
      traceno: String(result.entity?.rrn ?? "").trim() || null,
    } : {}),
    message: result.message || "Minu төлбөрийн төлөвийг автоматаар шалгаж байна",
    providerPayload: { ...payload, checkTxn: result.raw } as object,
  };
}

export function minuCardPollingExpired(attempt: Pick<CardPaymentAttempt, "createdAt">, now = Date.now()) {
  return now >= attempt.createdAt.getTime() + MINU_CARD_WAIT_MS;
}

/** End the cashier wait without claiming that an unknown bank transaction failed. */
export async function expireMinuCardAttempt(attempt: CardPaymentAttempt) {
  if (!minuCardInvoice(attempt) || !minuCardPollingExpired(attempt)) return attempt;
  const payload = attempt.providerPayload as Prisma.JsonObject;
  if (payload.pollingStoppedAt) return attempt;
  return prisma.$transaction(async tx => {
    if (attempt.organizationId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${attempt.organizationId}:${attempt.terminalId}`}, 0))`;
      await lockOrganizationInventory(tx, attempt.organizationId);
    }
    const current = await tx.cardPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
    if (!minuCardInvoice(current)) return current;
    const currentPayload = current.providerPayload as Prisma.JsonObject;
    if (currentPayload.pollingStoppedAt) return current;
    const checkout = checkoutFromPayload(currentPayload);
    const deferred = currentPayload.deferredCheckout;
    const changed = await tx.cardPaymentAttempt.updateMany({ where: {
      id: current.id, updatedAt: current.updatedAt, consumedAt: null, saleReference: null,
      status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] },
    }, data: { providerPayload: {
      ...currentPayload, terminalGuardVersion: 0, pollingStoppedAt: new Date().toISOString(),
      requiresPaymentReconciliation: true,
      ...(deferred && typeof deferred === "object" && !Array.isArray(deferred)
        ? { deferredCheckout: { ...deferred, active: false } } : {}),
    } } });
    if (changed.count && checkout && current.organizationId) {
      await tx.posCardStockReservation.deleteMany({ where: {
        organizationId: current.organizationId, clientSaleId: checkout.clientSaleId,
      } });
    }
    return tx.cardPaymentAttempt.findUniqueOrThrow({ where: { id: current.id } });
  });
}

export async function expirePendingMinuCards(scope: { organizationId?: string; terminalId?: string } = {}) {
  const attempts = await prisma.cardPaymentAttempt.findMany({ where: {
    ...scope, status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] }, consumedAt: null, saleReference: null,
    createdAt: { lte: new Date(Date.now() - MINU_CARD_WAIT_MS) },
    AND: [
      { providerPayload: { path: ["provider"], equals: "MINU_AGENT" } },
      { providerPayload: { path: ["pollingStoppedAt"], equals: Prisma.AnyNull } },
    ],
  }, take: 100, orderBy: { createdAt: "asc" } });
  for (const attempt of attempts) await expireMinuCardAttempt(attempt);
}

export async function applyMinuCardResult(
  attempt: CardPaymentAttempt, result: MinuTxnResult,
  data: Prisma.CardPaymentAttemptUpdateManyMutationInput | null,
  source: "POLL" | "WEBHOOK" = "POLL",
) {
  if (data) {
    const checkout = checkoutFromPayload(attempt.providerPayload);
    await prisma.$transaction(async (tx) => {
      if (attempt.organizationId)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${attempt.organizationId}:${attempt.terminalId}`}, 0))`;
      if (checkout && attempt.organizationId) await lockOrganizationInventory(tx, attempt.organizationId);
      // A late pending/declined response must never overwrite approval or consumption.
      const changed = await tx.cardPaymentAttempt.updateMany({
        where: {
          id: attempt.id,
          updatedAt: attempt.updatedAt,
          status: {
            in: result.approved
              ? [
                  PosPaymentStatus.PENDING,
                  PosPaymentStatus.FAILED,
                  PosPaymentStatus.DECLINED,
                ]
              : [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED],
          },
          consumedAt: null,
          saleReference: null,
        },
        data,
      });
      if (source === "WEBHOOK" && changed.count) {
        await tx.auditLog.create({ data: {
          action: "PAYMENT_STATUS_CHANGED",
          meta: { attemptId: attempt.id, organizationId: attempt.organizationId, source,
            from: attempt.status, to: result.approved ? "APPROVED" : "DECLINED",
            lateApproval: result.approved && attempt.status === PosPaymentStatus.DECLINED },
        } });
      }
      if (changed.count && result.declined && checkout && attempt.organizationId) {
        await releaseResolvedCheckoutReservation(tx, attempt.organizationId, checkout.clientSaleId);
      }
    });
  }
  return prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
}

async function reconcileAttempt(attempt: CardPaymentAttempt) {
  const invoice = minuCardInvoice(attempt);
  if (!invoice) return { attempt, result: null };
  if (minuCardPollingExpired(attempt)) return { attempt: await expireMinuCardAttempt(attempt), result: null };
  const context = await getMinuAgentContextForRegister(attempt.registerId);
  if (!context) throw new Error("Minu Agent merchant тохиргоо олдсонгүй");
  const result = await checkMinuAgentTransaction(context, invoice, { deadline: attempt.createdAt.getTime() + MINU_CARD_WAIT_MS });
  if (minuCardPollingExpired(attempt)) return { attempt: await expireMinuCardAttempt(attempt), result: null };
  const data = minuCardStatusUpdate(attempt, result);

  return {
    attempt: await applyMinuCardResult(attempt, result, data),
    result,
  };
}

const inFlight = new Map<string, ReturnType<typeof reconcileAttempt>>();

export function reconcileMinuCardAttempt(attempt: CardPaymentAttempt) {
  const existing = inFlight.get(attempt.id);
  if (existing) return existing;
  const work = reconcileAttempt(attempt).finally(() => { inFlight.delete(attempt.id); });
  inFlight.set(attempt.id, work);
  return work;
}

/** Reconcile bank state even while the cashier's browser is offline. Never charge. */
export async function reconcilePendingMinuCards() {
  await expirePendingMinuCards();
  const now = Date.now();
  const attempts = await prisma.cardPaymentAttempt.findMany({
    where: {
      status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] },
      consumedAt: null,
      saleReference: null,
      createdAt: { gt: new Date(now - MINU_CARD_WAIT_MS) },
      updatedAt: { lt: new Date(now - 15_000) },
      providerPayload: { path: ["provider"], equals: "MINU_AGENT" },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: 25,
  });
  // Small batches bound provider traffic; failures retain the original invoice.
  const reconcile = async (attempt: CardPaymentAttempt) => {
    try {
      await reconcileMinuCardAttempt(attempt);
    } catch {
      // Avoid logging provider credentials or raw responses. The invoice can be
      // located by attempt ID, and a newer successful poll must win this race.
      console.warn("[pos card] Minu reconciliation failed", { attemptId: attempt.id });
      await prisma.cardPaymentAttempt.updateMany({
        where: { id: attempt.id, updatedAt: attempt.updatedAt, status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] }, consumedAt: null, saleReference: null },
        data: { updatedAt: new Date() },
      });
    }
  };
  for (let offset = 0; offset < attempts.length; offset += 3) {
    await Promise.all(attempts.slice(offset, offset + 3).map(reconcile));
  }
}
