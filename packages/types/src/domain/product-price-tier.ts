export const PRODUCT_PRICE_TIERS = {
  A_PLUS: { label: "A+", markupPercent: 200 },
  A: { label: "A", markupPercent: 100 },
  B: { label: "B", markupPercent: 50 },
  C: { label: "C", markupPercent: 30 },
  D: { label: "D", markupPercent: 20 },
  F: { label: "F", markupPercent: 10 },
} as const;

export type ProductPriceTier = keyof typeof PRODUCT_PRICE_TIERS;

export function isProductPriceTier(value: unknown): value is ProductPriceTier {
  return typeof value === "string" && Object.hasOwn(PRODUCT_PRICE_TIERS, value);
}

/** Add the tier's markup to acquisition cost, rounded to the nearest möngö. */
export function calculateProductTierPrice(
  costPrice: number,
  tier: ProductPriceTier,
): number | null {
  if (!Number.isFinite(costPrice) || costPrice <= 0) return null;
  const costCents = Math.round((costPrice + Number.EPSILON) * 100);
  const priceCents = Math.round(
    (costCents * (100 + PRODUCT_PRICE_TIERS[tier].markupPercent)) / 100,
  );
  return Number.isSafeInteger(priceCents) && costCents > 0
    ? priceCents / 100
    : null;
}
