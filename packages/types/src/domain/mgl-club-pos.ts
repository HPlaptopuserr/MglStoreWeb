export const MGL_CLUB_POS_TIERS = {
  GOLD: { label: "Алтан гишүүн", percent: 25 },
  TIER_2: { label: "2-р түвшний гишүүн", percent: 15 },
  TIER_3: { label: "3-р түвшний гишүүн", percent: 10 },
} as const;

export type MglClubPosTier = keyof typeof MGL_CLUB_POS_TIERS;
export interface MglClubPosMembership {
  phone: string;
  name: string;
  tier: MglClubPosTier;
  expiresAt: string;
}

export interface MglClubPosDiscountSnapshot {
  saleId: string;
  receiptNo: string;
  organizationId: string;
  organizationName: string;
  branchName: string;
  registerId: string | null;
  cashierId: string;
  cashierName: string;
  membership: MglClubPosMembership;
  percent: number;
  subTotal: number;
  discountTotal: number;
  grandTotal: number;
  createdAt: string;
}

export interface MglClubPosDiscountRecord extends MglClubPosDiscountSnapshot {
  id: string;
  status: "COMPLETED" | "VOIDED" | "REFUNDED" | "UNKNOWN";
  voidedAt: string | null;
}

export function isMglClubPosDiscountSnapshot(
  value: unknown,
): value is MglClubPosDiscountSnapshot {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    [
      "saleId",
      "receiptNo",
      "organizationId",
      "organizationName",
      "branchName",
      "cashierId",
      "cashierName",
    ].every((key) => typeof row[key] === "string" && row[key] !== "") &&
    (row.registerId === null || typeof row.registerId === "string") &&
    isMglClubPosMembership(row.membership) &&
    typeof row.percent === "number" &&
    row.percent > 0 &&
    row.percent <= 100 &&
    typeof row.subTotal === "number" &&
    Number.isFinite(row.subTotal) &&
    row.subTotal > 0 &&
    typeof row.discountTotal === "number" &&
    Number.isFinite(row.discountTotal) &&
    row.discountTotal > 0 &&
    row.discountTotal <= row.subTotal &&
    typeof row.grandTotal === "number" &&
    Number.isFinite(row.grandTotal) &&
    row.grandTotal >= 0 &&
    typeof row.createdAt === "string" &&
    Number.isFinite(Date.parse(row.createdAt))
  );
}

export function isMglClubPosDiscountRecord(
  value: unknown,
): value is MglClubPosDiscountRecord {
  if (!isMglClubPosDiscountSnapshot(value)) return false;
  const row = value as unknown as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    (row.status === "COMPLETED" ||
      row.status === "VOIDED" ||
      row.status === "REFUNDED" ||
      row.status === "UNKNOWN") &&
    (row.voidedAt === null ||
      (typeof row.voidedAt === "string" &&
        Number.isFinite(Date.parse(row.voidedAt))))
  );
}

export function isMglClubPosMembership(
  value: unknown,
): value is MglClubPosMembership {
  if (!value || typeof value !== "object") return false;
  const member = value as Record<string, unknown>;
  return (
    typeof member.phone === "string" &&
    /^\d{8}$/.test(member.phone) &&
    typeof member.name === "string" &&
    (member.tier === "GOLD" ||
      member.tier === "TIER_2" ||
      member.tier === "TIER_3") &&
    typeof member.expiresAt === "string" &&
    Number.isFinite(Date.parse(member.expiresAt))
  );
}

/** Discounts are per unit, rounded to cents, matching the POS line calculation. */
export function mglClubPosUnitDiscount(
  price: number,
  tier: MglClubPosTier,
): number {
  return Math.round(price * MGL_CLUB_POS_TIERS[tier].percent) / 100;
}
