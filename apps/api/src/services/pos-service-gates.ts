import { prisma } from "@mgl/database";

export type ControlledPosService =
  | "QR_MENU"
  | "KITCHEN_DISPLAY"
  | "MOBILE_API"
  | "STAFF_INVITES";
export type ObservedPosService =
  | ControlledPosService
  | "DEVICE"
  | "EBARIMT"
  | "CARD"
  | "QR"
  | "PRINTER"
  | "CATALOG"
  | "KITCHEN"
  | "POS"
  | "SHIFT"
  | "QR_PAYMENT"
  | "ATTENDANCE"
  | "MANUAL_ATTENDANCE"
  | "SALES"
  | "INVENTORY"
  | "ORDERS"
  | "TASKS";

const prefixes: Record<ControlledPosService, string> = {
  QR_MENU: "qr-menu-enabled-",
  KITCHEN_DISPLAY: "kitchen-display-enabled-",
  MOBILE_API: "mobile-app-enabled-",
  STAFF_INVITES: "staff-invites-enabled-",
};
export const posServiceSettingKey = (
  organizationId: string,
  service: ControlledPosService,
): string => {
  if (!organizationId || organizationId.length > 128)
    throw new Error("Verified organization scope required");
  return `${prefixes[service]}${organizationId}`;
};
/** Missing settings preserve legacy availability. Only the stored explicit false disables a service. */
export function readPosServiceEnabled(
  value: string | null | undefined,
): boolean {
  return value?.trim().toLowerCase() !== "false";
}
interface SettingsReader {
  siteSetting: {
    findUnique(input: {
      where: { key: string };
      select: { value: true };
    }): Promise<{ value: string } | null>;
  };
}
/** Call only after resolving table ownership or validating the actor's real organization access. */
export async function isPosServiceEnabled(
  organizationId: string,
  service: ControlledPosService,
  db: SettingsReader = prisma,
): Promise<boolean> {
  const key = posServiceSettingKey(organizationId, service);
  const setting = await db.siteSetting.findUnique({
    where: { key },
    select: { value: true },
  });
  return readPosServiceEnabled(setting?.value);
}
