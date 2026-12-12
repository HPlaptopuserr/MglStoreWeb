import { CardTerminalRequestStatus, PosActivationStatus, prisma } from "@mgl/database";

export const LOCAL_BRIDGE_CARD_PROVIDERS = new Set(["ANDROID_PGW", "QPOSLANE", "GANTIGO", "IDPAY"]);
const CLOUD_CARD_PROVIDERS = new Set(["MINU_AGENT", "PUSH_ECR"]);

const normalizeNullableString = (value: unknown) => {
  const normalized = String(value ?? "").trim();
  return normalized || null;
};

const isSupportedCardProvider = (provider: string | null | undefined) =>
  Boolean(provider && (LOCAL_BRIDGE_CARD_PROVIDERS.has(provider) || CLOUD_CARD_PROVIDERS.has(provider)));

/** Older manual tills predate the explicit MANUAL provider value. */
export const isLegacyManualCardConfig = (config: {
  cardEnabled: boolean;
  cardProviderType: string | null;
  cardTerminalId: string | null;
  terminalBridgeUrl: string | null;
}) => !config.cardEnabled && !normalizeNullableString(config.cardProviderType) &&
  !normalizeNullableString(config.cardTerminalId) && !normalizeNullableString(config.terminalBridgeUrl);

export const isUsableCardConfig = (config: {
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

export async function resolveOrganizationCardTerminalFallback(input: {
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
