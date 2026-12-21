import { prisma, type Prisma } from "@mgl/database";
import { hasEmployeePricing } from "@mgl/types";

export type PosDiscountProfileType = "REGULAR_CUSTOMER" | "EMPLOYEE";

const TRUE_VALUES = new Set(["1", "true", "on", "yes"]);

export function resolvePosDiscountProfileType(
  enabledValue: unknown,
  modeValue: unknown,
): PosDiscountProfileType | null {
  const enabled = TRUE_VALUES.has(
    String(enabledValue ?? "")
      .trim()
      .toLowerCase(),
  );
  if (!enabled) return null;

  const mode = String(modeValue ?? "RESTAURANT")
    .trim()
    .toUpperCase();
  return mode === "CAFE" ? "REGULAR_CUSTOMER" : "EMPLOYEE";
}

export async function getPosDiscountProfileType(
  organizationId: string,
  db: Pick<Prisma.TransactionClient, "siteSetting"> = prisma,
) {
  const enabledKey = `self-service-enabled-${organizationId}`;
  const modeKey = `self-service-mode-${organizationId}`;
  const settings = await db.siteSetting.findMany({
    where: { key: { in: [enabledKey, modeKey] } },
    select: { key: true, value: true },
  });
  const values = new Map(settings.map(({ key, value }) => [key, value]));
  return resolvePosDiscountProfileType(values.get(enabledKey), values.get(modeKey)) ??
    (hasEmployeePricing(organizationId) ? "EMPLOYEE" : null);
}
