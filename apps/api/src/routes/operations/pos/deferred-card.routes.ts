import { Router, type Router as ExpressRouter } from "express";
import bcrypt from "bcryptjs";
import rateLimit from "express-rate-limit";
import { isValidAccessPin } from "../../business/org-access-pin";
import { AuditAction, prisma, Prisma } from "@mgl/database";
import type { CardPaymentAttempt } from "@prisma/client";
import { MINU_CARD_WAIT_MS, type DeferredCardCheckout, type MinuTerminalBlock } from "@mgl/types";
import { canAccessPosOrganization, requirePosUser, type AuthUser } from "./_shared";
import { CardRecoveryError } from "../../../services/card-payment-recovery";
import { minuCardInvoice, reconcileMinuCardAttempt } from "../../../services/minu-card-reconciliation";
import { isPaymentRequestId } from "../../../services/payment-request-identity";
import { randomUUID } from "node:crypto";

const router: ExpressRouter = Router();
const releaseAttemptLimiter = rateLimit({
  windowMs: 15 * 60_000, max: 10, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false,
  message: { message: "Олон удаа оролдлоо. 15 минутын дараа дахин оролдоно уу." },
});
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

function deferred(attempt: CardPaymentAttempt): DeferredCardCheckout | null {
  const saved = object(object(attempt.providerPayload)?.deferredCheckout);
  if (!saved || (saved.kind !== "RETAIL" && saved.kind !== "SELF_SERVICE") ||
      typeof saved.snapshot !== "string" || typeof saved.clientSaleId !== "string") return null;
  return { attemptId: attempt.id, amount: Number(attempt.amount), terminalId: attempt.terminalId,
    status: attempt.status, message: attempt.message, transactionId: attempt.transactionId, createdAt: attempt.createdAt.toISOString(),
    kind: saved.kind, clientSaleId: saved.clientSaleId, snapshot: saved.snapshot };
}

async function registerFor(value: unknown, actor: AuthUser) {
  const register = typeof value === "string" ? await prisma.posRegister.findUnique({ where: { id: value } }) : null;
  if (!register || register.deletedAt || !register.isActive || register.activationStatus !== "APPROVED")
    throw new CardRecoveryError(400, "Идэвхтэй кассаа сонгоно уу.");
  if (!canAccessPosOrganization(actor, register.organizationId)) throw new CardRecoveryError(403, "Энэ кассын төлбөрт хандах эрхгүй.");
  return register;
}

function terminalBlockFilter(register: Awaited<ReturnType<typeof registerFor>>): Prisma.CardPaymentAttemptWhereInput {
  return {
    organizationId: register.organizationId, terminalId: register.cardTerminalId ?? "",
    consumedAt: null, saleReference: null, status: { in: ["PENDING", "FAILED"] },
    AND: [
      { providerPayload: { path: ["provider"], equals: "MINU_AGENT" } },
      { providerPayload: { path: ["terminalGuardVersion"], equals: 1 } },
    ],
  };
}

router.get("/pos/payments/card/deferred", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;
  res.setHeader("Cache-Control", "no-store");
  try {
    const register = await registerFor(req.query.registerId, actor);
    const attempts = await prisma.cardPaymentAttempt.findMany({ where: {
      registerId: register.id, organizationId: register.organizationId, consumedAt: null, saleReference: null,
      providerPayload: { path: ["deferredCheckout", "active"], equals: true },
    }, orderBy: { createdAt: "asc" }, take: 100 });
    const terminalBlock: MinuTerminalBlock | null = register.cardEnabled && register.cardTerminalId && register.cardProviderType === "MINU_AGENT"
      ? await prisma.cardPaymentAttempt.findFirst({
          where: terminalBlockFilter(register), orderBy: { createdAt: "asc" },
          select: { id: true, amount: true },
        }).then(async row => {
          if (!row) return null;
          const organization = await prisma.organization.findUnique({
            where: { id: register.organizationId }, select: { accessPinHash: true },
          });
          return { attemptId: row.id, amount: Number(row.amount), requiresPin: Boolean(organization?.accessPinHash) };
        })
      : null;
    return res.json({ checkouts: attempts.map(deferred).filter(item => item !== null), terminalBlock });
  } catch (error: unknown) {
    return res.status(error instanceof CardRecoveryError ? error.status : 500).json({
      message: error instanceof CardRecoveryError ? error.message : "Хүлээгдэж буй сагсыг авч чадсангүй.",
    });
  }
});

router.post("/pos/payments/card/terminal-block/:attemptId/release", releaseAttemptLimiter, async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;
  try {
    const register = await registerFor(req.body?.registerId, actor);
    const id = String(req.params.attemptId);
    if (!isPaymentRequestId(id) || req.body?.confirmedTerminalClosedAndUnpaid !== true)
      throw new CardRecoveryError(400, "Терминал дээр өмнөх хүсэлт хаагдсан, суутгал хийгдээгүйг баталгаажуулна уу.");
    if (!register.cardEnabled || register.cardProviderType !== "MINU_AGENT" || !register.cardTerminalId)
      throw new CardRecoveryError(409, "Minu картын терминалаа шалгана уу.");
    const filter = { ...terminalBlockFilter(register), id };
    const original = await prisma.cardPaymentAttempt.findFirst({ where: filter });
    if (!original) throw new CardRecoveryError(409, "Өмнөх хүсэлтийн төлөв өөрчлөгдсөн. Дахин шалгана уу.");
    if (Date.now() - original.createdAt.getTime() < MINU_CARD_WAIT_MS)
      throw new CardRecoveryError(409, "Картын хүсэлт ажиллаж байна. Терминал дээр шалгаад түр хүлээнэ үү.");
    const credential: unknown = req.body?.credential;
    const organization = await prisma.organization.findUnique({
      where: { id: register.organizationId }, select: { accessPinHash: true },
    });
    const pinHash = organization?.accessPinHash;
    const passwordHash = pinHash ? null : (await prisma.user.findUnique({
      where: { id: actor.id }, select: { passwordHash: true },
    }))?.passwordHash;
    const hash = pinHash || passwordHash;
    if (!hash) throw new CardRecoveryError(403, "Байгууллагын хамгаалалтын PIN тохируулна уу.");
    if (typeof credential !== "string" || !credential || credential.length > 256 ||
        (pinHash && !isValidAccessPin(credential)) || !(await bcrypt.compare(credential, hash)))
      throw new CardRecoveryError(403, pinHash ? "PIN код буруу байна." : "Кассын нэвтрэх нууц үг буруу байна.");
    const observation = await reconcileMinuCardAttempt(original).catch(() => null);
    if (!observation?.result) throw new CardRecoveryError(409, "Өмнөх төлбөрийг шалгаж чадсангүй. Дахин оролдоно уу.");
    if (observation.attempt.status === "DECLINED") return res.json({ attemptId: id });
    if (observation.attempt.status === "APPROVED")
      throw new CardRecoveryError(409, "Өмнөх төлбөр баталгаажсан. Тэр захиалгыг дуусгана уу.");
    const invoice = minuCardInvoice(original);
    const entity = observation.result.entity;
    if (!invoice || observation.result.apiStatus !== "000" || entity?.invoice !== invoice ||
        String(entity.rrn ?? "").trim() || String(entity.payerRrn ?? "").trim())
      throw new CardRecoveryError(409, "Өмнөх төлбөрийг тулгаж чадсангүй. Терминалын гүйлгээг шалгана уу.");

    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${register.organizationId}:${register.cardTerminalId}`}, 0))`;
      const current = await tx.cardPaymentAttempt.findFirst({ where: filter });
      const payload = object(current?.providerPayload);
      if (!current || !payload || current.updatedAt.getTime() !== observation.attempt.updatedAt.getTime() ||
          current.transactionId || current.traceno || minuCardInvoice(current) !== invoice)
        throw new CardRecoveryError(409, "Өмнөх хүсэлтийн төлөв өөрчлөгдсөн. Дахин шалгана уу.");
      const auditId = randomUUID();
      const releasedAt = new Date().toISOString();
      const changed = await tx.cardPaymentAttempt.updateMany({
        where: { ...filter, updatedAt: current.updatedAt },
        data: { providerPayload: {
          ...payload, terminalGuardVersion: 0, requiresPaymentReconciliation: true,
          manualRelease: { auditId, releasedAt, actorId: actor.id, reason: "TERMINAL_CLOSED_AND_UNPAID_CONFIRMED", financialOutcome: "UNRESOLVED" },
        } as Prisma.InputJsonObject },
      });
      if (changed.count !== 1) throw new CardRecoveryError(409, "Төлбөрийн төлөв өөрчлөгдсөн. Дахин шалгана уу.");
      await tx.auditLog.create({ data: { id: auditId, userId: actor.id, action: AuditAction.POS_REGISTER_UPDATED,
        meta: { event: "POS_CARD_TERMINAL_GUARD_MANUALLY_RELEASED", organizationId: register.organizationId,
          registerId: current.registerId, releasedFromRegisterId: register.id, terminalId: current.terminalId, attemptId: id, invoice, amount: Number(current.amount),
          paymentStatus: current.status, releasedAt },
      } });
    });
    return res.json({ attemptId: id });
  } catch (error: unknown) {
    return res.status(error instanceof CardRecoveryError ? error.status : 500).json({
      message: error instanceof CardRecoveryError ? error.message : "Терминалыг чөлөөлж чадсангүй. Дахин оролдоно уу.",
    });
  }
});

// Save before releasing the browser checkout. Financial status, invoice, terminal
// guard and stock reservation remain unchanged. No provider request is made here.
router.post("/pos/payments/card/deferred/:attemptId", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;
  try {
    const register = await registerFor(req.body?.registerId, actor);
    const attemptId = String(req.params.attemptId);
    const result = await prisma.$transaction(async tx => {
      const original = await tx.cardPaymentAttempt.findUnique({ where: { id: attemptId } });
      if (!original || original.organizationId !== register.organizationId || original.registerId !== register.id)
        throw new CardRecoveryError(404, "Төлбөр олдсонгүй.");
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${original.organizationId}:${original.terminalId}`}, 0))`;
      const attempt = await tx.cardPaymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
      const payload = object(attempt.providerPayload);
      if (payload?.provider !== "MINU_AGENT" || attempt.consumedAt || attempt.saleReference)
        throw new CardRecoveryError(409, "Энэ төлбөрийг хүлээлгэх боломжгүй.");
      const existing = deferred(attempt);
      if (req.body?.resume === true) {
        if (!existing || attempt.status !== "DECLINED")
          throw new CardRecoveryError(409, "Зөвхөн амжилтгүй болсон төлбөрийн сагсыг жагсаалтаас гаргана.");
        // The caller durably restores the original checkout before acknowledging.
        await tx.cardPaymentAttempt.update({ where: { id: attemptId }, data: {
          providerPayload: { ...payload, deferredCheckout: { ...object(payload.deferredCheckout), active: false, resumedAt: new Date().toISOString(), resumedById: actor.id } } as Prisma.InputJsonObject,
        } });
        return existing;
      }
      if (existing) return existing;
      const { kind, snapshot, clientSaleId } = req.body as Record<string, unknown>;
      if ((kind !== "RETAIL" && kind !== "SELF_SERVICE") || typeof snapshot !== "string" || snapshot.length > 250_000 ||
          typeof clientSaleId !== "string" || !clientSaleId || clientSaleId.length > 200)
        throw new CardRecoveryError(400, "Сагсны мэдээлэл буруу байна.");
      let data: Record<string, unknown> | null;
      try { data = object(JSON.parse(snapshot)); } catch { data = null; }
      const checkout = kind === "RETAIL" ? data : object(data?.checkout);
      const entries = checkout?.paymentEntries;
      const matches = kind === "RETAIL"
        ? Array.isArray(entries) && entries.some(entry => object(entry)?.attemptId === attemptId)
        : object(checkout?.cardAttempt)?.attemptId === attemptId;
      if (!checkout || checkout.clientSaleId !== clientSaleId || !matches ||
          (kind === "RETAIL" && (register.mode !== "RETAIL" || object(payload.checkout)?.clientSaleId !== clientSaleId)) ||
          (kind === "SELF_SERVICE" && (register.mode !== "SELF_SERVICE" || data?.registerId !== register.id || data?.organizationId !== register.organizationId)))
        throw new CardRecoveryError(409, "Сагс төлбөртэй таарахгүй байна.");
      const restaurantTicketId = kind === "SELF_SERVICE" ? object(checkout.ticket)?.id : undefined;
      if (kind === "SELF_SERVICE") {
        const ticket = typeof restaurantTicketId === "string" ? await tx.restaurantTicket.findFirst({ where: {
          id: restaurantTicketId, organizationId: register.organizationId, branchId: register.branchId, posSaleId: null,
        } }) : null;
        if (!ticket || (object(payload.saleIdentity)?.restaurantTicketId && object(payload.saleIdentity)?.restaurantTicketId !== restaurantTicketId))
          throw new CardRecoveryError(409, "Захиалга төлбөртэй таарахгүй байна.");
      }
      const saved = await tx.cardPaymentAttempt.update({ where: { id: attemptId }, data: {
        providerPayload: { ...payload, deferredCheckout: { kind, clientSaleId, snapshot, active: true, savedAt: new Date().toISOString(), savedById: actor.id, ...(typeof restaurantTicketId === "string" ? { restaurantTicketId } : {}) } } as Prisma.InputJsonObject,
      } });
      return deferred(saved);
    });
    return res.json(result);
  } catch (error: unknown) {
    return res.status(error instanceof CardRecoveryError ? error.status : 500).json({
      message: error instanceof CardRecoveryError ? error.message : "Сагсыг хадгалж чадсангүй. Одоогийн сагс хадгалагдсан хэвээр байна.",
    });
  }
});

export default router;
