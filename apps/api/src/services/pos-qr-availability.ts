import type { Prisma } from "@mgl/database";

type QrRegister = {
  id: string;
  organizationId: string;
  qpayEnabled: boolean;
  qpayMerchantId: string | null;
};

export const registerQrOverrideKey = (registerId: string) => `pos-register-qr-enabled-${registerId}`;

/** Legacy tills use the organization's QR connection until explicitly overridden. */
export async function isRegisterQrEnabled(
  db: Pick<Prisma.TransactionClient, "organization" | "siteSetting">,
  register: QrRegister,
): Promise<boolean> {
  const override = await db.siteSetting.findUnique({ where: { key: registerQrOverrideKey(register.id) }, select: { value: true } });
  if (override?.value === "false") return false;
  if (register.qpayEnabled) return true;
  if (register.qpayMerchantId) return false;
  const organization = await db.organization.findUnique({ where: { id: register.organizationId },
    select: { qpayEnabled: true, qpayMerchantId: true } });
  return Boolean(organization?.qpayEnabled && organization.qpayMerchantId);
}
