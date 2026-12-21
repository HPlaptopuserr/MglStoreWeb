import type { CartLine } from "./pos";
import { calculateCafeRegularCustomerUnitDiscount } from "./cafe-regular-customer";

export const NOMAD_MONGOL_ORGANIZATION_ID =
  "e4d1bc1f-3245-49db-b527-c82a3c69d92d";
export const MGL_001_ORGANIZATION_ID = "6aa49646-85ee-4e36-be79-a63ebb2567ce";
export const RETAIL_EMPLOYEE_SALE_PREFIX = "employee-sale-";

export function hasEmployeePricing(organizationId?: string | null) {
  return (
    organizationId === NOMAD_MONGOL_ORGANIZATION_ID ||
    organizationId === MGL_001_ORGANIZATION_ID
  );
}

export type RetailEmployeeQuote = {
  id: string;
  employeeName: string;
  discountPercent: number | null;
  lines: { productId: string; qty: number; unitPrice: number }[];
};

export function employeePriceLabel(percent: number | null) {
  return percent === null ? "Өртөг үнээр" : `${percent}% хөнгөлөлт`;
}

export function isEmployeeCartPricing(
  value: unknown,
): value is NonNullable<CartLine["employeePricing"]> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<NonNullable<CartLine["employeePricing"]>>;
  const original = candidate.original;
  return (
    typeof candidate.quoteId === "string" &&
    candidate.quoteId.startsWith(RETAIL_EMPLOYEE_SALE_PREFIX) &&
    typeof candidate.employeeName === "string" &&
    (candidate.discountPercent === null ||
      (typeof candidate.discountPercent === "number" &&
        candidate.discountPercent >= 0 &&
        candidate.discountPercent <= 100)) &&
    Boolean(
      original &&
      Number.isFinite(original.unitPrice) &&
      original.unitPrice >= 0 &&
      ["UNIT", "WHOLESALE", "ORDER"].includes(original.priceType) &&
      Number.isFinite(original.discountAmount) &&
      original.discountAmount >= 0 &&
      original.discountAmount <= original.unitPrice,
    )
  );
}

export function applyRetailEmployeeQuote(
  cart: CartLine[],
  quote: RetailEmployeeQuote | null,
): CartLine[] {
  const prices = new Map(quote?.lines.map((line) => [line.productId, line]));
  if (quote && prices.size !== cart.length)
    throw new Error("Сагс өөрчлөгдсөн байна. Ажилтны үнийг дахин шалгана уу.");
  return cart.map(({ employeePricing, ...line }) => {
    const original = employeePricing?.original ?? {
      unitPrice: line.unitPrice,
      priceType: line.priceType,
      discountAmount: line.discountAmount,
    };
    if (!quote) return { ...line, ...original };
    const price = prices.get(line.productId);
    if (!price || price.qty !== line.qty)
      throw new Error(
        "Сагс өөрчлөгдсөн байна. Ажилтны үнийг дахин шалгана уу.",
      );
    return {
      ...line,
      priceType: "UNIT",
      unitPrice: price.unitPrice,
      discountAmount: calculateCafeRegularCustomerUnitDiscount(
        price.unitPrice,
        quote.discountPercent ?? 0,
      ),
      employeePricing: {
        quoteId: quote.id,
        employeeName: quote.employeeName,
        discountPercent: quote.discountPercent,
        original,
      },
    };
  });
}
