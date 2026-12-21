import type { Prisma } from "@mgl/database";
import {
  calculateCafeRegularCustomerUnitDiscount,
  RETAIL_EMPLOYEE_SALE_PREFIX,
  hasEmployeePricing,
} from "@mgl/types";
import { randomUUID } from "node:crypto";
type EmployeeSaleLine = { productId: string; qty: number; unitPrice: number };
const pricingError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

type CatalogProduct = {
  id: string;
  name: string;
  price: Prisma.Decimal;
  costPrice: Prisma.Decimal | null;
};
type TicketQuantity = { productId: string; qty: number };
type QuoteLine = TicketQuantity & { unitPrice: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function employeeUnitPrices(
  products: CatalogProduct[],
  atCost: boolean,
): Record<string, number> {
  return Object.fromEntries(
    products.map((product) => {
      if (
        atCost &&
        (product.costPrice === null || Number(product.costPrice) < 0)
      ) {
        throw pricingError(
          409,
          `«${product.name}» бүтээгдэхүүний өртөг үнийг бүртгэнэ үү.`,
        );
      }
      return [product.id, Number(atCost ? product.costPrice : product.price)];
    }),
  );
}

export async function saveEmployeePriceQuote(
  tx: Prisma.TransactionClient,
  organizationId: string,
  ticketId: string,
  selection: unknown,
  products: CatalogProduct[],
  lines: TicketQuantity[],
) {
  if (!hasEmployeePricing(organizationId))
    throw pricingError(403, "Ажилтны үнэ энэ байгууллагад идэвхгүй байна.");
  if (
    !isRecord(selection) ||
    typeof selection.customerId !== "string" ||
    !isRecord(selection.unitPrices)
  ) {
    throw pricingError(400, "Ажилтны үнийн мэдээлэл буруу байна.");
  }
  const employee = await tx.cafeRegularCustomer.findFirst({
    where: {
      id: selection.customerId,
      organizationId,
      profileType: "EMPLOYEE",
      isActive: true,
    },
    select: { id: true, employeeAtCost: true, discountPercent: true },
  });
  if (!employee) {
    throw pricingError(403, "Ажилтны үнээр худалдан авах эрх идэвхгүй байна.");
  }
  const discountPercent = employee.employeeAtCost
    ? null
    : Number(employee.discountPercent);
  if ((selection.discountPercent ?? null) !== discountPercent) {
    throw pricingError(
      409,
      "Ажилтны хөнгөлөлт өөрчлөгдсөн байна. Дахин шалгана уу.",
    );
  }
  const prices = employeeUnitPrices(products, employee.employeeAtCost);
  const expected = selection.unitPrices;
  const snapshot = lines.map(({ productId, qty }) => {
    const unitPrice = prices[productId];
    if (unitPrice === undefined || expected[productId] !== unitPrice) {
      throw pricingError(
        409,
        "Ажилтны үнэ өөрчлөгдсөн байна. Дахин шалгана уу.",
      );
    }
    return { productId, qty, unitPrice };
  });
  return tx.posEmployeePriceQuote.create({
    data: {
      ticketId,
      customerId: employee.id,
      discountPercent,
      lines: snapshot,
    },
    select: { id: true },
  });
}

export function priceEmployeeSale<T extends EmployeeSaleLine>(
  snapshot: unknown,
  lines: T[],
  discountPercent: number,
) {
  const mismatch = () =>
    pricingError(
      409,
      "Сагс ажилтны үнээр баталгаажуулсан захиалгатай зөрж байна.",
    );
  if (!Array.isArray(snapshot) || snapshot.length !== lines.length)
    throw mismatch();
  const prices = new Map<string, QuoteLine>();
  for (const item of snapshot) {
    if (
      !isRecord(item) ||
      typeof item.productId !== "string" ||
      typeof item.qty !== "number" ||
      typeof item.unitPrice !== "number" ||
      !Number.isFinite(item.unitPrice) ||
      item.unitPrice < 0
    )
      throw mismatch();
    prices.set(item.productId, {
      productId: item.productId,
      qty: item.qty,
      unitPrice: item.unitPrice,
    });
  }
  return lines.map((line) => {
    const quoted = prices.get(line.productId);
    if (!quoted || quoted.qty !== line.qty) throw mismatch();
    prices.delete(line.productId);
    return {
      ...line,
      priceType: "UNIT" as const,
      unitPrice: quoted.unitPrice,
      discountAmount: calculateCafeRegularCustomerUnitDiscount(
        quoted.unitPrice,
        discountPercent,
      ),
    };
  });
}

export async function createRetailEmployeeQuote(
  tx: Prisma.TransactionClient,
  scope: {
    organizationId: string;
    registerId: string;
    shiftId: string;
    cashierId: string;
  },
  phone: string,
  input: unknown,
) {
  if (!hasEmployeePricing(scope.organizationId))
    throw pricingError(403, "Ажилтны үнэ энэ байгууллагад идэвхгүй байна.");
  if (!Array.isArray(input) || !input.length || input.length > 500)
    throw pricingError(400, "Сагсны мэдээлэл буруу байна.");
  const quantities = new Map<string, number>();
  for (const line of input) {
    if (
      !isRecord(line) ||
      typeof line.productId !== "string" ||
      typeof line.qty !== "number" ||
      !Number.isFinite(line.qty) ||
      line.qty <= 0 ||
      quantities.has(line.productId)
    ) {
      throw pricingError(400, "Сагсны бараа, тоо ширхэг буруу байна.");
    }
    quantities.set(line.productId, line.qty);
  }
  const shift = await tx.posShift.findFirst({
    where: {
      id: scope.shiftId,
      cashierId: scope.cashierId,
      organizationId: scope.organizationId,
      registerId: scope.registerId,
      status: "OPEN",
      mode: "RETAIL",
      register: {
        isActive: true,
        mode: "RETAIL",
        deletedAt: null,
        activationStatus: "APPROVED",
      },
    },
    select: { id: true },
  });
  if (!shift)
    throw pricingError(
      403,
      "Өөрийн нээлттэй жижиглэнгийн кассын ээлжийг сонгоно уу.",
    );
  const employee = await tx.cafeRegularCustomer.findFirst({
    where: {
      organizationId: scope.organizationId,
      normalizedPhone: phone,
      profileType: "EMPLOYEE",
      isActive: true,
    },
    select: {
      id: true,
      name: true,
      employeeAtCost: true,
      discountPercent: true,
    },
  });
  if (!employee)
    throw pricingError(
      404,
      "Энэ байгууллагад бүртгэлтэй ажилтны дугаар олдсонгүй.",
    );
  const products = await tx.product.findMany({
    where: {
      id: { in: [...quantities.keys()] },
      organizationId: scope.organizationId,
      deletedAt: null,
      isActive: true,
      isRestaurantMenuItem: false,
    },
    select: { id: true, name: true, price: true, costPrice: true },
  });
  if (products.length !== quantities.size)
    throw pricingError(409, "Сагсны бүтээгдэхүүний бүртгэл өөрчлөгдсөн байна.");
  const prices = employeeUnitPrices(products, employee.employeeAtCost);
  const discountPercent = employee.employeeAtCost
    ? null
    : Number(employee.discountPercent);
  const lines = [...quantities].map(([productId, qty]) => ({
    productId,
    qty,
    unitPrice: prices[productId],
  }));
  const quote = await tx.posEmployeePriceQuote.create({
    data: {
      id: RETAIL_EMPLOYEE_SALE_PREFIX + randomUUID(),
      registerId: scope.registerId,
      shiftId: shift.id,
      customerId: employee.id,
      discountPercent,
      lines,
    },
    select: { id: true },
  });
  return { id: quote.id, employeeName: employee.name, discountPercent, lines };
}

export async function loadRetailEmployeeQuote(
  db: Pick<Prisma.TransactionClient, "posEmployeePriceQuote">,
  id: string,
  organizationId: string,
  registerId: string | null,
  shiftId: string | undefined,
) {
  if (!hasEmployeePricing(organizationId) || !registerId || !shiftId) {
    throw pricingError(403, "Ажилтны үнийг энэ кассанд хэрэглэх боломжгүй.");
  }
  const quote = await db.posEmployeePriceQuote.findFirst({
    where: {
      id,
      ticketId: null,
      registerId,
      shiftId,
      customer: { organizationId },
    },
    select: {
      lines: true,
      discountPercent: true,
      customer: { select: { id: true, name: true, phone: true } },
    },
  });
  if (!quote)
    throw pricingError(409, "Энэ кассын ажилтны үнэ баталгаажаагүй байна.");
  return quote;
}
