import { attemptBridgeKey, BridgePairingError, lockBridgeRegister, registerBridgeKey } from "../../../services/pos-bridge-keys";
import androidPgwRoutes from "./android-pgw.routes";
import { readSignedBridgeResult, signBridgePayload } from "../../../services/android-pgw-bridge";
import { isMissingCardRequestArchived, lockCardRequest } from "./missing-card-attempt-archive";
import { lockOrganizationInventory } from "../../../services/vendor-inventory-warehouse.service";
import { isDatabaseUnavailable } from "../../../lib/database-availability";
import { retryDisconnectedRead } from "../../../lib/retry-disconnected-read";
import { randomUUID } from "node:crypto";
import { reconcileMinuCardAttempt } from "../../../services/minu-card-reconciliation";
import { androidPgwResultStatus, hasAndroidPgwCancellation, normalizeVerifiedAndroidPgwCancellation } from "../../../services/android-pgw-result";
import { isPaymentRequestId, matchesPaymentRequest } from "../../../services/payment-request-identity";
import { Router, type Router as ExpressRouter } from "express";
import { prisma, AuditAction, InventoryReason, PaymentMethod, PosPaymentStatus, PosQPayStatus, PosActivationStatus, ShiftStatus, PosSaleStatus, CardTerminalRequestStatus } from "@mgl/database";
import { Prisma } from "@mgl/database";
import { parseCardCheckout, reserveCardCheckout, checkoutFromPayload, sameCheckout } from "../../../services/pos-card-checkout";
import { adjustStock, resolveOrgWarehouse } from "../../../services/inventory.service";
import { hasOrgMembership } from "../../../services/permission.service";
import { checkQPayPayment, createQPayInvoice } from "../../../services/qpay";
import { buildQPayMerchantContextFromPosRegister } from "../../../services/qpay.merchant-context";
import { getVendorMerchantConfig } from "../../../services/vendor-merchant.service";
import {
  createMinuAgentInvoice,
  getMinuAgentToken,
  minuPendingPaymentMessage,
  describeMinuAgentInvoiceError,
  isMinuAgentApiError,
  type MinuAgentContext,
} from "../../../services/minu-pos-agent";
import {
  requirePosUser, requireAdminUser, normalizePaymentMethod, normalizeRegisterName,
  roundMoney, moneyMatches, signPayload, timingSafeEqualHex, getHeaderValue,
  parseBridgeResultStatus, parseQPaySuccess, parseOptionalDate,
  makePushEcrReferral, pushEcrHeaders, pushEcrBaseUrl,
  pushEcrApiKey, pushEcrClientId, allowPosSimulation, isProdLikeEnv, bridgeSharedSecret,
  bridgeChargeTimeoutMs, pushEcrDefaultTerminalId, MONEY_EPSILON,
  type AuthUser, type ApiError, type SaleLineInput, type SalePaymentLineInput,
  type CreateSaleBody, type PushEcrPurchaseResponse, toApiError, parseAuthClaims, runtimeEnv,
} from "./_shared";

const router: ExpressRouter = Router();
router.use(androidPgwRoutes);
const LOCAL_BRIDGE_CARD_PROVIDERS = new Set(["ANDROID_PGW", "QPOSLANE", "GANTIGO", "IDPAY"]);
const CLOUD_CARD_PROVIDERS = new Set(["MINU_AGENT", "PUSH_ECR"]);

const normalizeNullableString = (value: unknown) => {
  const normalized = String(value ?? "").trim();
  return normalized || null;
};

const isSupportedCardProvider = (provider: string | null | undefined) =>
  Boolean(provider && (LOCAL_BRIDGE_CARD_PROVIDERS.has(provider) || CLOUD_CARD_PROVIDERS.has(provider)));

const isUsableCardConfig = (config: {
  cardEnabled?: boolean;
  cardProviderType?: string | null;
  cardTerminalId?: string | null;
  terminalBridgeUrl?: string | null;
}) => {
  if (config.cardEnabled === false) return false;
  const provider = normalizeNullableString(config.cardProviderType);
  if (!isSupportedCardProvider(provider)) return false;
  if (provider && LOCAL_BRIDGE_CARD_PROVIDERS.has(provider)) {
    return Boolean(normalizeNullableString(config.terminalBridgeUrl));
  }
  return Boolean(normalizeNullableString(config.cardTerminalId));
};

async function resolveOrganizationCardTerminalFallback(input: {
  organizationId: string;
  currentRegisterId?: string | null;
}) {
  const orgRegister = await prisma.posRegister.findFirst({
    where: {
      organizationId: input.organizationId,
      deletedAt: null,
      isActive: true,
      activationStatus: PosActivationStatus.APPROVED,
      cardEnabled: true,
      cardProviderType: { not: null },
      ...(input.currentRegisterId ? { id: { not: input.currentRegisterId } } : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    select: {
      cardProviderType: true,
      cardTerminalId: true,
      terminalBridgeUrl: true,
    },
  });
  if (orgRegister && isUsableCardConfig({ ...orgRegister, cardEnabled: true })) {
    return {
      cardProviderType: orgRegister.cardProviderType,
      cardTerminalId: orgRegister.cardTerminalId,
      terminalBridgeUrl: orgRegister.terminalBridgeUrl,
    };
  }

  const request = await prisma.cardTerminalRequest.findFirst({
    where: {
      organizationId: input.organizationId,
      status: CardTerminalRequestStatus.APPROVED,
      providerType: { in: ["ANDROID_PGW", "MINU_AGENT", "PUSH_ECR", "QPOSLANE", "GANTIGO", "IDPAY"] },
    },
    orderBy: [{ reviewedAt: "desc" }, { updatedAt: "desc" }],
    select: {
      providerType: true,
      cardTerminalId: true,
      terminalBridgeUrl: true,
    },
  });
  if (!request) return null;
  const requestConfig = {
    cardProviderType: normalizeNullableString(request.providerType),
    cardTerminalId: normalizeNullableString(request.cardTerminalId),
    terminalBridgeUrl: normalizeNullableString(request.terminalBridgeUrl),
  };
  return isUsableCardConfig({ ...requestConfig, cardEnabled: true }) ? requestConfig : null;
}

type CardAttemptResponseSource = {
  id: string;
  amount: unknown;
  terminalId: string;
  bridgeUrl: string | null;
  status: PosPaymentStatus;
  transactionId: string | null;
  message: string | null;
  createdAt: Date;
  updatedAt: Date;
  providerPayload?: unknown;
  registerId?: string | null;
};

const matchesRestaurantSaleIdentity = (payload: Prisma.JsonValue, value: unknown): boolean => {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value) || !payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const requested = value as Record<string, unknown>;
  const saved = payload.saleIdentity;
  return Boolean(saved && typeof saved === "object" && !Array.isArray(saved) &&
    saved.clientSaleId === requested.clientSaleId && saved.restaurantTicketId === requested.restaurantTicketId);
};

const firstString = (...values: unknown[]) => {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
};

const pushEcrConfigError = () => {
  if (!pushEcrApiKey || !pushEcrClientId) {
    return "Push ECR API key/client id тохируулаагүй байна";
  }
  return "";
};

const toCardAttemptResponse = async (attempt: CardAttemptResponseSource) => {
  const payload = attempt.providerPayload as Prisma.JsonObject | null;
  // Enrollment is opt-in. Existing Vendor/Org/POS clients do not relay request
  // signatures and must keep their deployed bridge protocol until paired.
  const secret = payload?.bridgeBindingId && payload.mode === "client-bridge" && attempt.status === PosPaymentStatus.PENDING
    ? await attemptBridgeKey(attempt) : "";
  return ({
  ...(secret && (attempt.providerPayload as Prisma.JsonObject | null)?.mode === "client-bridge" && attempt.status === PosPaymentStatus.PENDING ? {
    bridgeRequestSignature: signBridgePayload(JSON.stringify({ attemptId: attempt.id, amount: Number(attempt.amount), terminalId: attempt.terminalId }), secret),
  } : {}),
  attemptId: attempt.id,
  amount: Number(attempt.amount),
  terminalId: attempt.terminalId,
  bridgeUrl: attempt.bridgeUrl,
  status: attempt.status,
  transactionId: attempt.transactionId || undefined,
  message: attempt.message || undefined,
  createdAt: attempt.createdAt.toISOString(),
  updatedAt: attempt.updatedAt.toISOString(),
});
};

router.post(["/pos/payments/card/authorize", "/pos/payments/card/authorize-v2"], async (req, res) => {
  const standaloneCards = req.path.endsWith("/authorize-v2");
  const actor = await requirePosUser(req, res);
  if (!actor) return;

  const amount = Number(req.body?.amount || 0);
  const terminalId = String(req.body?.terminalId || "terminal-1");
  const bridgeUrl: string | null = req.body?.bridgeUrl || null;
  const registerId: string | null = req.body?.registerId || null;
  const bodyOrganizationId: string | null = req.body?.organizationId || null;
  const clientBridge = req.body?.clientBridge === true;
  const requestedAttemptId = String(req.body?.attemptId || "").trim();

  if (requestedAttemptId && !isPaymentRequestId(requestedAttemptId)) {
    return res.status(400).json({ message: "Картын төлбөрийн хүсэлтийн дугаар буруу байна" });
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ message: "CARD amount буруу байна" });
  }

  // Detect cloud terminal providers early so we can skip local bridge validation
  let cardProviderType: string | null = null;
  let isPushEcr = false;
  let isMinuAgent = false;
  let isAndroidPgw = false;
  let inheritedCardTerminalId: string | null = null;
  let inheritedTerminalBridgeUrl: string | null = null;
  let incompleteAutomaticCardConfig = false;
  if (registerId) {
    const regForProvider = await prisma.posRegister.findUnique({
      where: { id: registerId },
      select: {
        cardEnabled: true,
        cardProviderType: true,
        cardTerminalId: true,
        terminalBridgeUrl: true,
        organizationId: true,
        organization: { select: { minuAgentEnabled: true } },
      },
    });
    if (!regForProvider) {
      return res.status(404).json({ message: "POS register олдсонгүй" });
    }
    // Old open tills retain the legacy integration until they load the new UI.
    // Only the v2 endpoint enables standalone cards and own-register routing.
    let effectiveCardConfig = {
      cardEnabled: regForProvider.cardEnabled,
      cardProviderType: regForProvider.cardProviderType,
      cardTerminalId: regForProvider.cardTerminalId,
      terminalBridgeUrl: regForProvider.terminalBridgeUrl,
    };
    if (!standaloneCards && !isUsableCardConfig(effectiveCardConfig)) {
      const fallback = await resolveOrganizationCardTerminalFallback({ organizationId: regForProvider.organizationId, currentRegisterId: registerId });
      if (fallback) effectiveCardConfig = { cardEnabled: true, ...fallback };
    }
    // Configured automatic tills never become manual because settings are broken.
    incompleteAutomaticCardConfig = effectiveCardConfig.cardEnabled && !isUsableCardConfig(effectiveCardConfig);
    const terminalCardEnabled = effectiveCardConfig.cardEnabled !== false;
    cardProviderType = terminalCardEnabled ? effectiveCardConfig.cardProviderType ?? null : null;
    inheritedCardTerminalId = terminalCardEnabled ? effectiveCardConfig.cardTerminalId ?? null : null;
    inheritedTerminalBridgeUrl = terminalCardEnabled ? effectiveCardConfig.terminalBridgeUrl ?? null : null;
    isPushEcr = cardProviderType === "PUSH_ECR";
    isMinuAgent = cardProviderType === "MINU_AGENT" || (!standaloneCards && !cardProviderType && terminalCardEnabled && regForProvider.organization.minuAgentEnabled);
    isAndroidPgw = cardProviderType === "ANDROID_PGW";
  }
  const isLocalBridgeProvider = Boolean(
    cardProviderType && LOCAL_BRIDGE_CARD_PROVIDERS.has(cardProviderType)
  );
  const effectiveBridgeUrl = standaloneCards && registerId
    ? (isLocalBridgeProvider ? inheritedTerminalBridgeUrl : null)
    : bridgeUrl || (isLocalBridgeProvider ? inheritedTerminalBridgeUrl : null);

  if (effectiveBridgeUrl !== null) {
    try {
      const parsed = new URL(effectiveBridgeUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        return res.status(400).json({ message: "bridgeUrl зөвхөн http/https байх ёстой" });
      }
    } catch {
      return res.status(400).json({ message: "bridgeUrl формат буруу байна" });
    }
  }

  const usesLocalBridge = Boolean(effectiveBridgeUrl && !isPushEcr && !isMinuAgent);

  if (clientBridge && usesLocalBridge && !isAndroidPgw) {
    return res.status(400).json({
      message: "clientBridge горим зөвхөн ANDROID_PGW terminal дээр дэмжигдэнэ",
    });
  }

  if (usesLocalBridge && isProdLikeEnv && !bridgeSharedSecret && !clientBridge && !(isAndroidPgw && registerId)) {
    return res.status(500).json({
      message: "POS bridge shared secret тохируулаагүй байна",
    });
  }

  let attemptExists = false;
  try {
    let effectiveOrganizationId: string | null = null;
    let registerCardTerminalId: string | null = null;
    let minuAgentContext: MinuAgentContext | null = null;
    const manualCardReason = "terminal-not-configured";
    if (registerId) {
      const register = await prisma.posRegister.findUnique({
        where: { id: registerId },
        select: {
          id: true,
          organizationId: true,
          activationStatus: true,
          isActive: true,
          cardTerminalId: true,
          organization: {
            select: {
              minuAgentEnabled: true,
              minuAgentUsername: true,
              minuAgentPassword: true,
              minuAgentBranchId: true,
            },
          },
        },
      });

      if (!register) {
        return res.status(404).json({ message: "POS register олдсонгүй" });
      }
      if (!register.isActive || register.activationStatus !== PosActivationStatus.APPROVED) {
        return res.status(403).json({ message: "POS register идэвхгүй эсвэл батлагдаагүй байна" });
      }
      if (actor.role !== "ADMIN" && !(await hasOrgMembership(actor.id, register.organizationId))) {
        return res.status(403).json({ message: "Өөр байгууллагын register дээр authorize хийх боломжгүй" });
      }

      registerCardTerminalId = register.cardTerminalId || inheritedCardTerminalId || null;
      effectiveOrganizationId = register.organizationId;
      // Configuration may change after an accepted payment. Retrying its identity
      // still returns the original record, without creating or charging anything.
      if (requestedAttemptId) {
        const existing = await prisma.cardPaymentAttempt.findUnique({ where: { id: requestedAttemptId } });
        if (existing) {
          attemptExists = true;
          if (!matchesRestaurantSaleIdentity(existing.providerPayload, req.body?.saleIdentity)) throw toApiError(409, "Төлбөрийн захиалга өөрчлөгдсөн байна.");
          if (existing.initiatedById !== actor.id || !matchesPaymentRequest(existing, { registerId, organizationId: effectiveOrganizationId, amount })) throw toApiError(409, "Картын төлбөрийн хүсэлт зөрүүтэй байна");
          const savedPayload = existing.providerPayload as Prisma.JsonObject | null;
          if (req.body?.checkout !== undefined && savedPayload?.mode !== "manual-card") {
            const saved = checkoutFromPayload(existing.providerPayload);
            if (!saved || !sameCheckout(saved, parseCardCheckout(req.body.checkout))) throw toApiError(409, "Төлбөртэй сагсны мэдээлэл өөрчлөгдсөн байна");
          }
          return res.json(await toCardAttemptResponse(existing));
        }
      }

      if (incompleteAutomaticCardConfig) {
        return res.status(422).json({ message: "API картын терминалын тохиргоо дутуу байна. Тохиргоогоо шалгана уу.", code: "CARD_CONFIG_INCOMPLETE" });
      }
      if (isMinuAgent) {
        const org = register.organization;
        if (!org.minuAgentEnabled || !org.minuAgentUsername || !org.minuAgentPassword || !org.minuAgentBranchId) {
          return res.status(422).json({ message: "Minu merchant тохиргоо дутуу байна. Төлбөр эхлээгүй.", code: "MINU_CONFIG_INCOMPLETE" });
        } else {
          minuAgentContext = {
            username: org.minuAgentUsername,
            password: org.minuAgentPassword,
            branchId: org.minuAgentBranchId,
          };
        }
      }
    }

    if (!effectiveOrganizationId) {
      effectiveOrganizationId =
        actor.role === "ADMIN"
          ? bodyOrganizationId
          : (actor.organizationId || bodyOrganizationId);
    }

    if (actor.role !== "ADMIN" && bodyOrganizationId && bodyOrganizationId !== effectiveOrganizationId) {
      return res.status(403).json({ message: "organizationId зөрүүтэй байна" });
    }

    if (isPushEcr) {
      const effectiveTerminalId =
        terminalId !== "terminal-1"
          ? terminalId
          : (registerCardTerminalId || pushEcrDefaultTerminalId || "");
      const configError = pushEcrConfigError();
      if (!effectiveTerminalId || effectiveTerminalId === "terminal-1" || configError) {
        return res.status(422).json({ message: "Push ECR терминалын тохиргоо дутуу байна. Төлбөр эхлээгүй.", code: "CARD_CONFIG_INCOMPLETE" });
      }
    }

    if (isMinuAgent) {
      const effectiveTerminalId =
        terminalId !== "terminal-1"
          ? terminalId
          : (registerCardTerminalId || "");
      if (!effectiveTerminalId || effectiveTerminalId === "terminal-1") {
        return res.status(422).json({ message: "Minu terminalId тохируулаагүй байна. Төлбөр эхлээгүй.", code: "MINU_CONFIG_INCOMPLETE" });
      }
      if (terminalId !== "terminal-1" && registerCardTerminalId && terminalId !== registerCardTerminalId) {
        return res.status(422).json({ message: "Minu терминал кассын тохиргоотой зөрүүтэй байна. Төлбөр эхлээгүй." });
      }
    }

    const manualCardAttempt = !usesLocalBridge && !isPushEcr && !isMinuAgent;
    if (manualCardAttempt && !standaloneCards) return res.status(422).json({ message: "Картын терминалын тохиргоо дутуу байна. Төлбөр эхлээгүй.", code: "CARD_CONFIG_INCOMPLETE" });
    if (manualCardAttempt && !registerId) return res.status(400).json({ message: "Гараар авсан картын төлбөрт касс шаардлагатай" });
    const attemptId = requestedAttemptId || randomUUID();
    const minuInvoice = `MGL-${attemptId.replace(/-/g, "").slice(0, 24).toUpperCase()}`;
    const checkout = !manualCardAttempt && (isMinuAgent || (isAndroidPgw && clientBridge)) && req.body?.checkout !== undefined ? parseCardCheckout(req.body.checkout) : null;
    const saleIdentityInput: unknown = req.body?.saleIdentity;
    let saleIdentity: { clientSaleId: string; restaurantTicketId: string } | null = null;
    if (saleIdentityInput !== undefined) {
      const value = saleIdentityInput as Record<string, unknown> | null;
      if (!value || typeof value.clientSaleId !== "string" || !value.clientSaleId.trim() || value.clientSaleId.length > 200 ||
          typeof value.restaurantTicketId !== "string" || !value.restaurantTicketId.trim() || value.restaurantTicketId.length > 200)
        throw toApiError(400, "Захиалгын мэдээлэл буруу байна.");
      saleIdentity = { clientSaleId: value.clientSaleId, restaurantTicketId: value.restaurantTicketId };
    }
    const effectiveTerminalId = terminalId !== "terminal-1" ? terminalId : (registerCardTerminalId || terminalId);
    let minuToken: string | null = null;
    if (isMinuAgent) {
      // Refresh an old terminal result automatically before rejecting a new
      // request. Never hold a database transaction open across provider I/O.
      const active = await prisma.cardPaymentAttempt.findFirst({ where: {
        id: { not: attemptId },
        organizationId: effectiveOrganizationId, terminalId: effectiveTerminalId,
        status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] }, consumedAt: null,
        AND: [
          { providerPayload: { path: ["provider"], equals: "MINU_AGENT" } },
          { providerPayload: { path: ["terminalGuardVersion"], equals: 1 } },
        ],
      } });
      if (active) {
        let current = active;
        try { current = (await reconcileMinuCardAttempt(active)).attempt; }
        catch { console.warn("[pos card] Minu automatic preflight failed", { attemptId: active.id }); }
        if (current.status === PosPaymentStatus.APPROVED) {
          throw toApiError(409, "Өмнөх картын төлбөр амжилттай болсон. Шинэ төлбөр эхлүүлээгүй.");
        }
        if (current.status !== PosPaymentStatus.DECLINED) {
          throw toApiError(409, minuPendingPaymentMessage(current.message));
        }
      }
      if (!minuAgentContext) throw toApiError(422, "Minu merchant тохиргоо дутуу байна. Төлбөр эхлээгүй.");
      try { minuToken = await getMinuAgentToken(minuAgentContext); }
      catch {
        // No invoice has been sent, and no terminal or stock is reserved yet.
        throw toApiError(502, "Minu холболт амжилтгүй. Төлбөр эхлээгүй, дахин оролдоно уу.");
      }
    }
    const created = await prisma.$transaction(async tx => {
      let bridgeBindingId: string | null = null;
      if (isAndroidPgw && registerId) {
        await lockBridgeRegister(tx, registerId);
        const key = await registerBridgeKey(registerId, tx);
        if (!key.secret && isProdLikeEnv && !clientBridge) throw toApiError(503, "POS bridge shared secret тохируулаагүй байна");
        bridgeBindingId = key.bindingId;
        if (bridgeBindingId && (!clientBridge || effectiveBridgeUrl !== inheritedTerminalBridgeUrl))
          throw toApiError(422, "Vendor кассын шинэ bridge холболтыг ашиглана уу");
      }

      if (!manualCardAttempt && isMinuAgent) {
        // Database lock also covers requests from other tabs and API instances.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${effectiveOrganizationId}:${effectiveTerminalId}`}, 0))`;
      }
      await lockCardRequest(tx, attemptId);
      const existing = await tx.cardPaymentAttempt.findUnique({ where: { id: attemptId } });
      if (existing) {
        attemptExists = true;
        if (!matchesRestaurantSaleIdentity(existing.providerPayload, req.body?.saleIdentity)) throw toApiError(409, "Төлбөрийн захиалга өөрчлөгдсөн байна.");
        if (existing.initiatedById !== actor.id || !matchesPaymentRequest(existing, {
          registerId, organizationId: effectiveOrganizationId, amount,
        })) throw toApiError(409, "Картын төлбөрийн хүсэлт зөрүүтэй байна");
        const savedCheckout = checkoutFromPayload(existing.providerPayload);
        if (checkout && (!savedCheckout || !sameCheckout(checkout, savedCheckout))) throw toApiError(409, "Төлбөртэй сагсны мэдээлэл өөрчлөгдсөн байна");
        return { attempt: existing, isNew: false };
      }
      if (await isMissingCardRequestArchived(tx, attemptId)) {
        throw toApiError(409, "Энэ картын хүсэлт серверт үүсээгүй нь шалгагдаж, тусад нь хадгалагдсан байна. Хуучин хүсэлтээр дахин төлбөр эхлүүлэхгүй.");
      }
      if (bridgeBindingId && registerId) {
        const binding = await tx.posBridgeBinding.findUnique({ where: { id: bridgeBindingId } });
        const unresolved = await tx.cardPaymentAttempt.findFirst({ where: { registerId, consumedAt: null,
          status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] } }, select: { id: true } });
        if (binding?.activeCommandId || binding?.hasUnresolvedOperation || unresolved)
          throw toApiError(409, "Терминалын өмнөх төлбөр эсвэл үйлдлийг эхлээд шалгана уу");
      }
      if (manualCardAttempt) {
        const pending = await tx.cardPaymentAttempt.findFirst({ where: {
          registerId, organizationId: effectiveOrganizationId, consumedAt: null,
          status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] },
          providerPayload: { path: ["terminalGuardVersion"], equals: 1 },
        } });
        if (pending) throw toApiError(409, "Өмнөх автомат картын төлбөрийн төлөвийг эхлээд шалгана уу.");
      }
      if (!manualCardAttempt && isMinuAgent) {
        // This guard owns invoices created by the serialized dispatch flow.
        // Historical unknown payments remain recoverable; their age or missing
        // bank response does not prove cancellation or permanently lock a till.
        // Roll out only after terminals have no payment currently in progress.
        const active = await tx.cardPaymentAttempt.findFirst({ where: { organizationId: effectiveOrganizationId,
          terminalId: effectiveTerminalId, status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED] }, consumedAt: null,
          AND: [
            { providerPayload: { path: ["provider"], equals: "MINU_AGENT" } },
            { providerPayload: { path: ["terminalGuardVersion"], equals: 1 } },
          ] } });
        if (active) throw toApiError(409, minuPendingPaymentMessage(active.message));
        if (saleIdentity) {
          if (!effectiveOrganizationId || !registerId) throw toApiError(400, "Кассын мэдээлэл дутуу байна.");
          await lockOrganizationInventory(tx, effectiveOrganizationId);
          const ticket = await tx.restaurantTicket.findFirst({ where: {
            id: saleIdentity.restaurantTicketId, organizationId: effectiveOrganizationId, posSaleId: null,
          } });
          const register = await tx.posRegister.findUnique({ where: { id: registerId } });
          if (!ticket || !register || register.mode === "RETAIL" || ticket.branchId !== register.branchId || ticket.status === "CANCELLED")
            throw toApiError(409, "Захиалга касстай таарахгүй эсвэл хаагдсан байна.");
          const previous = await tx.cardPaymentAttempt.findFirst({ where: {
            organizationId: effectiveOrganizationId, consumedAt: null,
            status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED, PosPaymentStatus.APPROVED] },
            OR: [
              { providerPayload: { path: ["saleIdentity", "restaurantTicketId"], equals: saleIdentity.restaurantTicketId } },
              { providerPayload: { path: ["deferredCheckout", "restaurantTicketId"], equals: saleIdentity.restaurantTicketId } },
            ],
          } });
          if (previous) throw toApiError(409, "Энэ захиалгын картын төлбөр бүртгэлтэй. Дахин төлбөр эхлүүлэхгүй.");
        }
      }
      if (checkout) {
        if (!effectiveOrganizationId || !registerId) throw toApiError(400, "Кассын мэдээлэл дутуу байна");
        await reserveCardCheckout(tx, { checkout, organizationId: effectiveOrganizationId, registerId, amount, cashierId: actor.id, reserveStock: isMinuAgent });
      }
      const attempt = await tx.cardPaymentAttempt.create({
      data: {
        id: attemptId,
        registerId: registerId || null,
        organizationId: effectiveOrganizationId || null,
        initiatedById: actor?.id || null,
        terminalId: isMinuAgent ? effectiveTerminalId : terminalId,
        bridgeUrl: usesLocalBridge ? effectiveBridgeUrl : null,
        amount,
        status: manualCardAttempt ? PosPaymentStatus.APPROVED : PosPaymentStatus.PENDING,
        transactionId: manualCardAttempt ? `manual-card-${attemptId}` : null,
        message: manualCardAttempt ? "Гараар авсан картын төлбөр бүртгэгдлээ" : null,
        providerPayload: manualCardAttempt
          ? {
              mode: "manual-card",
              provider: "MANUAL_CARD",
              configuredProvider: cardProviderType,
              reason: manualCardReason,
              env: runtimeEnv,
            } as object
          : isMinuAgent ? {
              provider: "MINU_AGENT",
              terminalGuardVersion: 1,
              invoice: minuInvoice,
              terminalId: terminalId !== "terminal-1" ? terminalId : registerCardTerminalId,
              branchId: minuAgentContext?.branchId || null,
              ...(saleIdentity ? { saleIdentity } : {}),
              ...(checkout ? { checkout: JSON.parse(JSON.stringify(checkout)) as Prisma.InputJsonValue } : {}),
            } : usesLocalBridge && clientBridge ? {
              provider: "ANDROID_PGW", mode: "client-bridge", terminalId, ...(bridgeBindingId ? { bridgeBindingId } : {}),
              ...(checkout ? { checkout: JSON.parse(JSON.stringify(checkout)) as Prisma.InputJsonValue } : {}),
            } : undefined,
      },
      });
      return { attempt, isNew: true };
    }, { timeout: 30_000 });
    const { attempt } = created;
    attemptExists = true;
    if (!created.isNew) return res.json(await toCardAttemptResponse(attempt));

    void prisma.auditLog.create({
      data: {
        userId: actor?.id || null,
        action: AuditAction.POS_CARD_AUTHORIZED,
        ip: req.ip,
        meta: { attemptId: attempt.id, amount, terminalId, registerId },
      },
    });

    if (!manualCardAttempt && usesLocalBridge && !clientBridge) {
      // Forward to local bridge; bridge translates to terminal native protocol.
      void (async () => {
        try {
          const requestPayload = JSON.stringify({ attemptId: attempt.id, amount, terminalId });
          const bridgeRes = await fetch(`${effectiveBridgeUrl}/charge`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(bridgeSharedSecret
                ? { "x-mgl-bridge-signature": signPayload(requestPayload, bridgeSharedSecret) }
                : {}),
            },
            body: requestPayload,
            signal: AbortSignal.timeout(bridgeChargeTimeoutMs),
          });
          const responseText = await bridgeRes.text();
          if (!bridgeRes.ok) {
            throw new Error(`Bridge HTTP ${bridgeRes.status}: ${responseText.slice(0, 200)}`);
          }
          if (bridgeSharedSecret) {
            const responseSig = String(getHeaderValue(bridgeRes.headers.get("x-mgl-bridge-signature") || undefined) || "");
            if (!timingSafeEqualHex(responseSig, signPayload(responseText, bridgeSharedSecret))) {
              throw new Error("Bridge response signature mismatch");
            }
          }

          const bridgeData = JSON.parse(responseText) as {
            status?: string;
            transactionId?: string;
            message?: string;
          };

          const newStatus = parseBridgeResultStatus(bridgeData.status);

          await prisma.cardPaymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: newStatus,
              transactionId: bridgeData.transactionId || null,
              message: bridgeData.message || null,
              providerPayload: bridgeData as object,
            },
          });
        } catch (error) {
          await prisma.cardPaymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PosPaymentStatus.FAILED,
              message: error instanceof Error ? error.message : "Bridge холболт амжилтгүй боллоо",
            },
          });
        }
      })();
    } else if (!manualCardAttempt && isPushEcr) {
      // Push ECR: call PayPRO cloud API directly (terminal handles the card transaction)
      // terminalId priority: request body → register.cardTerminalId → env PUSH_ECR_TERMINAL_ID
      const effectiveTerminalId = terminalId !== "terminal-1" ? terminalId
        : (registerCardTerminalId || pushEcrDefaultTerminalId || terminalId);

      // referralcode: max 10 chars per Push ECR API spec
      const referralCode = makePushEcrReferral(attempt.id);

      void (async () => {
        try {
          const ecrRes = await fetch(`${pushEcrBaseUrl}/payment/purchase`, {
            method: "POST",
            headers: pushEcrHeaders(),
            body: JSON.stringify({
              terminalId: effectiveTerminalId,
              amount,
              payment: 1, // 1=Card, 4=SocialPay QR, 7=Monpay QR
              referralcode: referralCode,
              skipPrint: false,
            }),
            signal: AbortSignal.timeout(120_000),
          });
          const ecrData = (await ecrRes.json()) as PushEcrPurchaseResponse;
          await prisma.cardPaymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: ecrData.succeed ? PosPaymentStatus.APPROVED : PosPaymentStatus.DECLINED,
              transactionId: ecrData.ezTransactionId || ecrData.systemRef || ecrData.traceno || null,
              traceno: ecrData.traceno || null,
              message: ecrData.message || null,
              providerPayload: {
                ...ecrData,
                _referralCode: referralCode,
                _terminalId: effectiveTerminalId,
              } as object,
            },
          });
        } catch (err) {
          await prisma.cardPaymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PosPaymentStatus.FAILED,
              message: err instanceof Error ? err.message : "Push ECR холболт амжилтгүй боллоо",
            },
          });
        }
      })();
    } else if (!manualCardAttempt && isMinuAgent) {
      const effectiveTerminalId = terminalId !== "terminal-1" ? terminalId : (registerCardTerminalId || terminalId);
      const invoice = minuInvoice;

      void (async () => {
        try {
          if (!effectiveTerminalId || effectiveTerminalId === "terminal-1") {
            throw new Error("Minu terminalId тохируулаагүй байна. POS Register дээр terminalId оруулна уу.");
          }

          const minuResult = await createMinuAgentInvoice({
            context: minuAgentContext!,
            token: minuToken!,
            terminalId: effectiveTerminalId,
            amount,
            invoice,
            purchaseType: "card",
          });

          await prisma.cardPaymentAttempt.updateMany({
            where: { id: attempt.id, updatedAt: attempt.updatedAt, status: PosPaymentStatus.PENDING, consumedAt: null },
            data: {
              terminalId: effectiveTerminalId,
              message: minuResult.message || "Minu terminal руу төлбөр илгээгдлээ",
              providerPayload: {
                ...(attempt.providerPayload as Prisma.JsonObject),
                provider: "MINU_AGENT",
                invoice,
                terminalId: effectiveTerminalId,
                branchId: minuAgentContext?.branchId || null,
                createInvoice: minuResult.raw,
              } as object,
            },
          });
        } catch (err) {
          const rawMessage = err instanceof Error ? err.message : "Minu Agent холболт амжилтгүй боллоо";
          const branchId = minuAgentContext?.branchId || null;
          const message = describeMinuAgentInvoiceError({
            message: rawMessage,
            terminalId: effectiveTerminalId,
            branchId,
          });
          const apiError = isMinuAgentApiError(err)
            ? {
                status: err.status || null,
                message,
                rawMessage: err.raw.message || rawMessage,
                entity: err.raw.entity ?? null,
              }
            : { message, rawMessage };
          console.warn("minu agent invoice failed", {
            attemptId: attempt.id,
            invoice,
            terminalId: effectiveTerminalId,
            branchId,
            amount,
            status: apiError.status || null,
            message,
          });
          await prisma.cardPaymentAttempt.updateMany({
            where: { id: attempt.id, updatedAt: attempt.updatedAt, status: PosPaymentStatus.PENDING, consumedAt: null },
            data: {
              // A lost invoice response does not prove the terminal did not charge.
              status: PosPaymentStatus.PENDING,
              message,
              providerPayload: {
                ...(attempt.providerPayload as Prisma.JsonObject),
                provider: "MINU_AGENT",
                invoice,
                terminalId: effectiveTerminalId,
                branchId,
                request: {
                  terminalId: effectiveTerminalId,
                  branchId,
                  amount,
                  purchaseType: "card",
                },
                error: apiError,
              } as object,
            },
          });
        }
      })();
    } else if (!manualCardAttempt && allowPosSimulation && !isPushEcr && !isMinuAgent && !isLocalBridgeProvider) {
      setTimeout(() => {
        void prisma.cardPaymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PosPaymentStatus.APPROVED,
            transactionId: `card-txn-${Date.now()}`,
            message: "Card simulation approval",
            providerPayload: { mode: "simulation", env: runtimeEnv },
          },
        });
      }, 1800);
    }

    return res.status(201).json(await toCardAttemptResponse(attempt));
  } catch (error) {
    console.error("card authorize error", error);
    const failure = error as Partial<ApiError>;
    if (failure.status && failure.message) return res.status(failure.status).json({
      message: failure.message, ...(!attemptExists ? { code: "CARD_PAYMENT_NOT_STARTED" } : {}),
    });
    return res.status(500).json({ message: "Card authorize хийхэд алдаа гарлаа" });
  }
});

router.post(["/pos/payments/card/client-bridge-result", "/pos/payments/card/client-bridge-result-v2"], async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;

  const attemptId = String(req.body?.attemptId || "").trim();
  const result = req.body?.result;

  if (!attemptId || !result || typeof result !== "object" || Array.isArray(result)) {
    return res.status(400).json({ message: "attemptId болон terminal result шаардлагатай" });
  }

  try {
    const attempt = await prisma.cardPaymentAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt) return res.status(404).json({ message: "Card attempt олдсонгүй" });

    if (actor.role !== "ADMIN" && attempt.organizationId && !(await hasOrgMembership(actor.id, attempt.organizationId))) {
      return res.status(403).json({ message: "Өөр байгууллагын card attempt шинэчлэх боломжгүй" });
    }

    if (attempt.status !== PosPaymentStatus.PENDING) {
      return res.json(await toCardAttemptResponse(attempt));
    }

    let bridgeData = result as Record<string, unknown>;
    const originalPayload = attempt.providerPayload as Prisma.JsonObject | null;
    if (originalPayload?.mode !== "client-bridge" || originalPayload.provider !== "ANDROID_PGW") {
      return res.status(403).json({ message: "Энэ төлбөр локал bridge-ийн хүсэлт биш байна" });
    }
    if (bridgeData.manualCard === true) {
      return res.status(422).json({ code: "CARD_MANUAL_FALLBACK_FORBIDDEN", message: "API төлбөрийг гараар төлсөн гэж автоматаар бүртгэх боломжгүй. Терминалын төлөвийг шалгана уу." });
    }
    // Only explicit enrollment opts a register's attempts into mandatory proof.
    if (originalPayload.bridgeBindingId) {
      const resultSecret = await attemptBridgeKey(attempt);
      // A browser may report a transport failure, but can never declare bank success/decline.
      if (!req.body?.bridgeResponse && ["PENDING", "DECLINED"].includes(String(bridgeData.status))) {
        return res.json(await toCardAttemptResponse(attempt));
      }
      try {
        bridgeData = readSignedBridgeResult(req.body?.bridgeResponse, req.body?.bridgeSignature, resultSecret);
        if (bridgeData.provider !== "ANDROID_PGW" || bridgeData.attemptId !== attempt.id || Number(bridgeData.requestAmount) !== Number(attempt.amount) ||
            bridgeData.requestedTerminalId !== attempt.terminalId) throw new Error("Terminal result belongs to a different payment");
        bridgeData = normalizeVerifiedAndroidPgwCancellation(bridgeData, {
          attemptId: attempt.id,
          amount: Number(attempt.amount),
          terminalId: attempt.terminalId,
        });
      } catch (error: unknown) {
        return res.status(422).json({ message: error instanceof Error ? error.message : "Invalid signed result" });
      }
    }
    const newStatus = androidPgwResultStatus(bridgeData, attempt.id);
    const transactionId = firstString(
      bridgeData.transactionId,
      bridgeData.rrn,
      bridgeData.RRN,
      bridgeData.invoice,
      bridgeData.traceNo,
    );
    const traceNo = firstString(bridgeData.traceno, bridgeData.traceNo, bridgeData.rrn, bridgeData.RRN);
    const message = firstString(bridgeData.message, bridgeData.desc, bridgeData.description);

    const providerPayload: Record<string, unknown> = { ...originalPayload, ...bridgeData, provider: "ANDROID_PGW", mode: "client-bridge" };
    // Enrollment metadata belongs to the stored server attempt, never a browser
    // relay or terminal result. Legacy clients cannot opt themselves into pairing.
    // The bank response cannot replace the basket validated before charging.
    if (originalPayload.checkout) providerPayload.checkout = originalPayload.checkout;
    else delete providerPayload.checkout;
    if (originalPayload.bridgeBindingId) providerPayload.bridgeBindingId = originalPayload.bridgeBindingId;
    else delete providerPayload.bridgeBindingId;

    await prisma.cardPaymentAttempt.updateMany({
      where: { id: attempt.id, status: PosPaymentStatus.PENDING, consumedAt: null, saleReference: null },
      data: {
        status: newStatus,
        transactionId: transactionId || null,
        traceno: traceNo || null,
        message: message || null,
        providerPayload: providerPayload as object,
      },
    });
    const updated = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
    return res.json(await toCardAttemptResponse(updated));
  } catch (error) {
    if (error instanceof BridgePairingError) return res.status(error.status).json({ message: error.message });
    console.error("client bridge result error", error);
    return res.status(500).json({ message: "Card terminal үр дүн хадгалахад алдаа гарлаа" });
  }
});

router.post("/pos/payments/push-ecr/cancel", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;

  // terminalId: from request body, fallback to env default
  const terminalId = String(req.body?.terminalId || pushEcrDefaultTerminalId || "");
  if (!terminalId) {
    return res.status(400).json({ message: "terminalId шаардлагатай" });
  }
  const configError = pushEcrConfigError();
  if (configError) return res.status(500).json({ message: configError });

  try {
    const ecrRes = await fetch(`${pushEcrBaseUrl}/payment/cancel`, {
      method: "POST",
      headers: pushEcrHeaders(),
      // NOTE: Push ECR API has a typo in the param name: 'termianlId' (not 'terminalId')
      body: JSON.stringify({ termianlId: terminalId }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await ecrRes.json()) as { succeed: boolean; message?: string };
    return res.json({ succeed: data.succeed, message: data.message });
  } catch (err) {
    return res.status(500).json({
      succeed: false,
      message: err instanceof Error ? err.message : "Push ECR cancel амжилтгүй боллоо",
    });
  }
});

/**
 * POST /pos/payments/push-ecr/inquiry
 * Check status of a Push ECR transaction by referralcode.
 * Useful when polling status after a purchase request.
 */
router.post("/pos/payments/push-ecr/inquiry", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;

  const terminalId = String(req.body?.terminalId || pushEcrDefaultTerminalId || "");
  const referralcode = String(req.body?.referralcode || "").slice(0, 10);

  if (!terminalId || !referralcode) {
    return res.status(400).json({ message: "terminalId болон referralcode шаардлагатай" });
  }
  const configError = pushEcrConfigError();
  if (configError) return res.status(500).json({ message: configError });

  try {
    const ecrRes = await fetch(`${pushEcrBaseUrl}/payment/inquiry`, {
      method: "POST",
      headers: pushEcrHeaders(),
      body: JSON.stringify({ terminalId, referralcode }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await ecrRes.json()) as PushEcrPurchaseResponse;
    return res.json(data);
  } catch (err) {
    return res.status(500).json({
      succeed: false,
      message: err instanceof Error ? err.message : "Push ECR inquiry амжилтгүй боллоо",
    });
  }
});

/**
 * POST /pos/payments/push-ecr/healthcheck
 * Check if terminal is online and ready.
 */
router.post("/pos/payments/push-ecr/healthcheck", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;

  const terminalId = String(req.body?.terminalId || pushEcrDefaultTerminalId || "");
  if (!terminalId) {
    return res.status(400).json({ message: "terminalId шаардлагатай" });
  }
  const configError = pushEcrConfigError();
  if (configError) return res.status(500).json({ message: configError });

  try {
    const ecrRes = await fetch(`${pushEcrBaseUrl}/payment/healthcheck`, {
      method: "POST",
      headers: pushEcrHeaders(),
      body: JSON.stringify({ terminalId }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await ecrRes.json()) as { succeed: boolean; message?: string };
    return res.json(data);
  } catch (err) {
    return res.status(500).json({
      succeed: false,
      message: err instanceof Error ? err.message : "Terminal healthcheck амжилтгүй боллоо",
    });
  }
});

/**
 * POST /pos/payments/push-ecr/void
 * Буцаалт хийх — purchase-ийн traceno шаардлагатай.
 */
router.post("/pos/payments/push-ecr/void", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;

  const terminalId = String(req.body?.terminalId || pushEcrDefaultTerminalId || "");
  const traceno = String(req.body?.traceno || "");
  const skipPrint = req.body?.skipPrint === true;

  if (!terminalId) return res.status(400).json({ message: "terminalId шаардлагатай" });
  if (!traceno) return res.status(400).json({ message: "traceno шаардлагатай" });
  const configError = pushEcrConfigError();
  if (configError) return res.status(500).json({ message: configError });

  try {
    const ecrRes = await fetch(`${pushEcrBaseUrl}/payment/void`, {
      method: "POST",
      headers: pushEcrHeaders(),
      body: JSON.stringify({ terminalId, traceno, skipPrint }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await ecrRes.json();
    return res.json(data);
  } catch (err) {
    return res.status(500).json({
      succeed: false,
      message: err instanceof Error ? err.message : "Push ECR void амжилтгүй боллоо",
    });
  }
});

/**
 * POST /pos/payments/push-ecr/settlement
 * Өдрийн нэгтгэл хийх.
 */
router.post("/pos/payments/push-ecr/settlement", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;

  const terminalId = String(req.body?.terminalId || pushEcrDefaultTerminalId || "");
  const skipPrint = req.body?.skipPrint === true;

  if (!terminalId) return res.status(400).json({ message: "terminalId шаардлагатай" });
  const configError = pushEcrConfigError();
  if (configError) return res.status(500).json({ message: configError });

  try {
    const ecrRes = await fetch(`${pushEcrBaseUrl}/payment/settlement`, {
      method: "POST",
      headers: pushEcrHeaders(),
      body: JSON.stringify({ terminalId, skipPrint }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await ecrRes.json().catch(() => ({
      succeed: false,
      message: `Push ECR settlement HTTP ${ecrRes.status}`,
    }));
    if (!ecrRes.ok || data?.succeed !== true) {
      return res.status(502).json({
        ...data,
        succeed: false,
        message: data?.message || "Push ECR settlement амжилтгүй боллоо",
      });
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({
      succeed: false,
      message: err instanceof Error ? err.message : "Push ECR settlement амжилтгүй боллоо",
    });
  }
});

router.get("/pos/payments/card/status/:attemptId", async (req, res) => {
  const id = String(req.params.attemptId || "");
  res.setHeader("Cache-Control", "no-store");
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    const attempt = await retryDisconnectedRead(() => prisma.cardPaymentAttempt.findUnique({ where: { id } }));
    if (!attempt) return res.status(404).json({ message: "Card attempt олдсонгүй" });
    if (actor.role !== "ADMIN" && attempt.organizationId && !(await hasOrgMembership(actor.id, attempt.organizationId))) {
      return res.status(403).json({ message: "Өөр байгууллагын card attempt харах боломжгүй" });
    }
    let freshAttempt = attempt;
    let providerApiStatus: string | undefined;
    let providerStatus: string | undefined;
    let providerError: string | undefined;
    let providerHasRrn: boolean | undefined;
    const payload = attempt.providerPayload as Record<string, unknown> | null;
    // Enrollment metadata is server-owned. Results stored for an enrolled
    // attempt have already passed the signature and request identity checks.
    const recoveredPayload = payload?.bridgeBindingId
      ? normalizeVerifiedAndroidPgwCancellation(payload, {
        attemptId: attempt.id,
        amount: Number(attempt.amount),
        terminalId: attempt.terminalId,
      })
      : payload;
    const recoveredPairedCancellation = recoveredPayload !== payload && recoveredPayload?.status === "DECLINED";
    if (attempt.status === PosPaymentStatus.PENDING && !attempt.consumedAt && !attempt.saleReference &&
        payload?.mode === "client-bridge" && (recoveredPairedCancellation || hasAndroidPgwCancellation(payload, attempt.id))) {
      // Recover already stored cancellations during the cashier's normal poll.
      // Never issue another terminal request or overwrite a concurrent result.
      await prisma.cardPaymentAttempt.updateMany({
        where: { id, status: PosPaymentStatus.PENDING, updatedAt: attempt.updatedAt, consumedAt: null, saleReference: null },
        data: {
          status: PosPaymentStatus.DECLINED,
          ...(recoveredPairedCancellation && recoveredPayload ? {
            message: firstString(recoveredPayload.message) || attempt.message,
            providerPayload: recoveredPayload as Prisma.InputJsonObject,
          } : {}),
        },
      });
      freshAttempt = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id } });
    }
    if (payload?.provider === "MINU_AGENT") {
      try {
        const reconciled = await reconcileMinuCardAttempt(attempt);
        freshAttempt = reconciled.attempt;
        const result = reconciled.result;
        providerApiStatus = result?.apiStatus || undefined;
        providerStatus = result?.terminalStatus || undefined;
        providerError = String(result?.entity?.error ?? "").trim() || undefined;
        providerHasRrn = result ? Boolean(String(result.entity?.rrn ?? "").trim()) : undefined;
      } catch (error: unknown) {
        // Another poll/worker may already have approved the payment. Read its result.
        freshAttempt = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id } });
        providerError = error instanceof Error ? error.message : "Minu status шалгахад алдаа гарлаа";
      }
    }

    const responseMessage =
      freshAttempt.status === PosPaymentStatus.PENDING && payload?.provider === "MINU_AGENT"
        ? minuPendingPaymentMessage(freshAttempt.message)
        : freshAttempt.message;

    return res.json({
      ...await toCardAttemptResponse(freshAttempt),
      attemptId: freshAttempt.id,
      amount: Number(freshAttempt.amount),
      terminalId: freshAttempt.terminalId,
      bridgeUrl: freshAttempt.bridgeUrl,
      status: freshAttempt.status,
      transactionId: freshAttempt.transactionId,
      message: responseMessage,
      providerApiStatus,
      providerStatus,
      providerError,
      providerHasRrn,
      createdAt: freshAttempt.createdAt.toISOString(),
      updatedAt: freshAttempt.updatedAt.toISOString(),
    });
  } catch (error) {
    console.error("card status error", error);
    if (isDatabaseUnavailable(error)) {
      res.setHeader("Retry-After", "5");
      return res.status(503).json({
        code: "SERVICE_UNAVAILABLE",
        message: "Төлбөрийн төлөв шалгах сервер түр саатлаа. Төлсөн бол дахин карт уншуулахгүй хүлээнэ үү.",
      });
    }
    return res.status(500).json({ message: "Card статус авахад алдаа гарлаа" });
  }
});


export default router;
