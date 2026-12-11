import type { Prisma } from "@mgl/database";
import type { PosSetupServices } from "@mgl/types";
import { readServices } from "./pos-setup.policy";

/** Configuration evidence only: never probe a bank or return merchant credentials. */
export async function currentSetupPayments(
  tx: Prisma.TransactionClient,
  organizationId: string,
  registerId: string | null,
) {
  const organization = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { qpayEnabled: true, qpayMerchantId: true },
  });
  const register = registerId
    ? await tx.posRegister.findFirst({
        where: { id: registerId, organizationId, deletedAt: null },
        select: {
          qpayEnabled: true,
          qpayMerchantId: true,
          cardEnabled: true,
          cardProviderType: true,
          ebarimtEnabled: true,
        },
      })
    : null;
  const scope = register?.qpayMerchantId?.trim()
    ? ("REGISTER" as const)
    : organization.qpayMerchantId?.trim()
      ? ("ORGANIZATION" as const)
      : null;
  return {
    qr: { connected: scope !== null, scope },
    services: readServices({
      qr: Boolean(
        register?.qpayEnabled ||
        (scope === "ORGANIZATION" && organization.qpayEnabled),
      ),
      ebarimt: register?.ebarimtEnabled === true,
      cardProvider: register?.cardEnabled ? register.cardProviderType : null,
    }),
  };
}

export function prefillSetupServices(
  stored: PosSetupServices,
  current: PosSetupServices,
): PosSetupServices {
  return {
    ...stored,
    qr: current.qr,
    ebarimt: current.ebarimt,
    cardProvider: current.cardProvider,
  };
}
