import type { CafeRegularCustomer } from "./restaurant-pos-api";
import {
  calculateCafeRegularCustomerUnitDiscount,
  calculatePosLineAmounts,
  type PosLineAmountInput,
} from "@mgl/types";

export function employeePricingSelection(customer: CafeRegularCustomer | null) {
  if (!customer?.employeePrices) return undefined;
  return {
    customerId: customer.id,
    unitPrices: customer.employeePrices,
    discountPercent: customer.employeeAtCost ? null : customer.discountPercent,
  };
}

export function employeePricesChanged(
  previous: CafeRegularCustomer | null,
  current: CafeRegularCustomer | null,
  productIds: string[],
) {
  return Boolean(
    (previous?.employeePrices || current?.employeePrices) &&
    (previous?.employeeAtCost !== current?.employeeAtCost ||
      previous?.discountPercent !== current?.discountPercent ||
      productIds.some(
        (id) =>
          previous?.employeePrices?.[id] !== current?.employeePrices?.[id],
      )),
  );
}

export function restaurantLinePrice(
  id: string,
  unitPrice: number,
  discountAmount: number,
  customer?: CafeRegularCustomer | null,
) {
  const employeePrice = customer?.employeePrices?.[id];
  return employeePrice === undefined
    ? { unitPrice, discountAmount }
    : {
        unitPrice: employeePrice,
        discountAmount: calculateCafeRegularCustomerUnitDiscount(
          employeePrice,
          customer?.employeeAtCost ? 0 : (customer?.discountPercent ?? 0),
        ),
      };
}

export function restaurantCartTotals(
  lines: PosLineAmountInput[],
  packagingFee = 0,
) {
  let subtotalCents = 0;
  let discountCents = 0;
  for (const line of lines) {
    const amounts = calculatePosLineAmounts(line);
    subtotalCents += Math.round(amounts.subTotal * 100);
    discountCents += Math.round(amounts.discountTotal * 100);
  }
  return {
    subtotal: subtotalCents / 100,
    discount: discountCents / 100,
    total:
      (subtotalCents - discountCents + Math.round(packagingFee * 100)) / 100,
  };
}
