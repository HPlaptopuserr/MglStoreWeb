import { AuditAction, Prisma, type PosQPayStatus } from "@mgl/database";
import { calculatePosLineAmounts, normalizePosMeasureUnit, RETAIL_EMPLOYEE_SALE_PREFIX, toPosStoredStockQuantity } from "@mgl/types";
import { lockOrganizationInventory } from "./vendor-inventory-warehouse.service";
import { assertProductInventoryOwnership } from "./warehouse-product-ownership";
import { loadRetailEmployeeQuote, priceEmployeeSale } from "./pos-employee-pricing";

export interface CardCheckoutLine {
  productId: string;
  qty: number;
  unitPrice: number;
  priceType?: "UNIT" | "WHOLESALE" | "ORDER";
  discountAmount?: number;
}
export interface CardCheckout {
  clientSaleId: string;
  branchId: string;
  shiftId: string;
  lines: CardCheckoutLine[];
  /** Explicit plain QR checkout intent; omitted legacy context is not inferred. */
  autoFinalizeEligible?: boolean;
  /** The sale can be recovered automatically, but the cashier must choose the receipt buyer. */
  receiptChoiceRequired?: boolean;
}
function fail(message: string, code?: string): never {
  throw { status: 409, message, ...(code ? { code } : {}) };
}

export function parseCardCheckout(value: unknown): CardCheckout {
  if (!value || typeof value !== "object")
    return fail("Сагсны мэдээлэл буруу байна");
  const input = value as Record<string, unknown>;
  if (
    ![input.clientSaleId, input.branchId, input.shiftId].every(
      (v) => typeof v === "string" && v.trim().length > 0,
    ) ||
    !Array.isArray(input.lines) ||
    input.lines.length === 0 ||
    input.lines.length > 500
  )
    return fail("Сагс, кассын ээлжийн мэдээлэл дутуу байна");
  if (input.autoFinalizeEligible !== undefined && typeof input.autoFinalizeEligible !== "boolean")
    return fail("Төлбөрийн автоматаар дуусгах тохиргоо буруу байна");
  if (input.receiptChoiceRequired !== undefined && typeof input.receiptChoiceRequired !== "boolean")
    return fail("Баримтын төрлийн сонголтын тохиргоо буруу байна");
  const lines = input.lines.map((value: unknown): CardCheckoutLine => {
    if (!value || typeof value !== "object")
      return fail("Сагсны мөр буруу байна");
    const line = value as Record<string, unknown>;
    if (
      typeof line.productId !== "string" ||
      !line.productId.trim() ||
      typeof line.qty !== "number" ||
      !Number.isFinite(line.qty) ||
      line.qty <= 0 ||
      Math.abs(line.qty * 1000 - Math.round(line.qty * 1000)) > 0.000001 ||
      typeof line.unitPrice !== "number" ||
      !Number.isSafeInteger(Math.round(line.unitPrice * 100)) ||
      line.unitPrice < 0 ||
      Math.abs(line.unitPrice * 100 - Math.round(line.unitPrice * 100)) >
        0.000001 ||
      (line.priceType !== undefined &&
        !["UNIT", "WHOLESALE", "ORDER"].includes(String(line.priceType)))
    )
      return fail("Сагсны үнэ, тоо хэмжээ буруу байна");
    const discountAmount = line.discountAmount ?? 0;
    if (
      typeof discountAmount !== "number" ||
      !Number.isFinite(discountAmount) ||
      discountAmount < 0 ||
      discountAmount > line.unitPrice
    )
      return fail("Сагсны хөнгөлөлт буруу байна");
    return {
      productId: line.productId,
      qty: line.qty,
      unitPrice: line.unitPrice,
      priceType: (line.priceType ?? "UNIT") as CardCheckoutLine["priceType"],
      discountAmount,
    };
  });
  if (new Set(lines.map((l) => l.productId)).size !== lines.length)
    return fail("Сагсанд давхардсан бараа байна");
  return {
    clientSaleId: input.clientSaleId as string,
    branchId: input.branchId as string,
    shiftId: input.shiftId as string,
    lines,
    ...(typeof input.autoFinalizeEligible === "boolean" ? { autoFinalizeEligible: input.autoFinalizeEligible } : {}),
    ...(typeof input.receiptChoiceRequired === "boolean" ? { receiptChoiceRequired: input.receiptChoiceRequired } : {}),
  };
}

export function checkoutFromPayload(
  payload: Prisma.JsonValue,
): CardCheckout | null {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !["MINU_AGENT", "ANDROID_PGW", "QPAY", "SYSTEMQR"].includes(String(payload.provider)) ||
    !payload.checkout
  )
    return null;
  return parseCardCheckout(payload.checkout);
}

export function sameCheckout(a: CardCheckout, b: CardCheckout): boolean {
  const normalized = (c: CardCheckout) =>
    JSON.stringify({
      clientSaleId: c.clientSaleId,
      branchId: c.branchId,
      shiftId: c.shiftId,
      lines: [...c.lines]
        .map((l) => ({
          productId: l.productId,
          qty: l.qty,
          unitPrice: l.unitPrice,
          priceType: l.priceType ?? "UNIT",
          discountAmount: l.discountAmount ?? 0,
        }))
        .sort((x, y) => x.productId.localeCompare(y.productId)),
    });
  return normalized(a) === normalized(b);
}

export async function reserveCardCheckout(
  tx: Prisma.TransactionClient,
  input: {
    checkout: CardCheckout;
    organizationId: string;
    registerId: string;
    amount: number;
    cashierId: string;
    reserveStock?: boolean;
  },
): Promise<void> {
  const { checkout, organizationId, registerId, amount } = input;
  await lockOrganizationInventory(tx, organizationId);
  const completedSale = await tx.posSaleIdempotency.findUnique({ where: {
    organizationId_clientSaleId: { organizationId, clientSaleId: checkout.clientSaleId },
  } });
  if (completedSale) fail("Энэ борлуулалт бүртгэгдсэн эсвэл боловсруулагдаж байна. Дахин төлбөр авахгүй.");
  const register = await tx.posRegister.findUnique({
    where: { id: registerId },
    select: { branchId: true, mode: true },
  });
  await tx.$queryRaw`SELECT "id" FROM "PosShift" WHERE "id" = ${checkout.shiftId} FOR UPDATE`;
  const shift = await tx.posShift.findFirst({
    where: {
      id: checkout.shiftId,
      organizationId,
      branchId: checkout.branchId,
      registerId,
      status: "OPEN",
      cashierId: input.cashierId,
      mode: "RETAIL",
    },
  });
  if (
    register?.mode !== "RETAIL" ||
    register.branchId !== checkout.branchId ||
    !shift
  )
    fail("Касс, салбар, нээлттэй ээлжээ шалгана уу");
  const previous = await tx.cardPaymentAttempt.findFirst({
    where: {
      organizationId,
      registerId,
      status: { in: ["PENDING", "APPROVED", "FAILED"] },
      providerPayload: {
        path: ["checkout", "clientSaleId"],
        equals: checkout.clientSaleId,
      },
    },
  });
  const unresolvedCard = await tx.cardPaymentAttempt.count({ where: {
    organizationId, consumedAt: null, status: { in: ["PENDING", "FAILED"] },
    providerPayload: { path: ["checkout", "clientSaleId"], equals: checkout.clientSaleId },
  } });
  if (unresolvedCard) fail("Энэ сагсны картын төлбөрийн төлөв тодорхойгүй байна. Эхлээд ижил гүйлгээний төлөвийг шалгана уу.");
  const previousQr = await tx.qPayInvoice.findFirst({ where: {
    organizationId, registerId, consumedAt: null,
    webhookPayload: { path: ["checkout", "clientSaleId"], equals: checkout.clientSaleId },
  } });
  const frozen = (previous ? checkoutFromPayload(previous.providerPayload) : null) ??
    (previousQr ? checkoutFromPayload(previousQr.webhookPayload) : null);
  const unresolvedQr = await tx.qPayInvoice.findMany({ where: {
    organizationId, consumedAt: null, status: { in: ["PENDING", "EXPIRED"] },
    webhookPayload: { path: ["checkout", "clientSaleId"], equals: checkout.clientSaleId },
  }, select: { webhookPayload: true } });
  if (unresolvedQr.some(invoice => {
    const payload = invoice.webhookPayload;
    return !payload || typeof payload !== "object" || Array.isArray(payload) ||
      !isQrCancellationConfirmed(payload);
  })) fail("Энэ сагсны QR төлбөрийн төлөв тодорхойгүй байна. Эхлээд ижил нэхэмжлэлээ шалгана уу.", "QPAY_CHECKOUT_RECONCILIATION_REQUIRED");
  if (frozen && !sameCheckout(frozen, checkout))
    fail("Төлбөртэй сагсны мэдээлэл өөрчлөгдсөн байна");
  const ids = checkout.lines.map((l) => l.productId).sort();
  const isEmployeeSale = checkout.clientSaleId.startsWith(RETAIL_EMPLOYEE_SALE_PREFIX);
  if (isEmployeeSale) {
    const quote = await loadRetailEmployeeQuote(tx, checkout.clientSaleId, organizationId, registerId, checkout.shiftId);
    const agreed = priceEmployeeSale(quote.lines, checkout.lines, Number(quote.discountPercent));
    if (!sameCheckout(checkout, { ...checkout, lines: agreed })) fail("Сагс баталгаажсан ажилтны үнэтэй зөрж байна.");
  }
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "Product" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`,
  );
  await assertProductInventoryOwnership(tx, ids);
  const products = await tx.product.findMany({
    where: { id: { in: ids }, organizationId, isActive: true, deletedAt: null },
    select: {
      id: true,
      name: true,
      unit: true,
      stock: true,
      isRestaurantMenuItem: true,
      price: true,
      wholesalePrice: true,
      orderPrice: true,
    },
  });
  const setting = await tx.siteSetting.findUnique({
    where: { key: `multi-price-sales-enabled-${organizationId}` },
  });
  const multiPrice = ["1", "true", "on", "yes"].includes(
    String(setting?.value ?? "")
      .trim()
      .toLowerCase(),
  );
  let total = 0;
  for (const line of checkout.lines) {
    const product = products.find((p) => p.id === line.productId);
    if (!product || product.isRestaurantMenuItem)
      fail("Сагсны бараа олдсонгүй эсвэл retail бараа биш байна");
    const price =
      line.priceType === "WHOLESALE"
        ? product.wholesalePrice
        : line.priceType === "ORDER"
          ? product.orderPrice
          : product.price;
    if (
      !frozen && !isEmployeeSale &&
      ((!multiPrice && line.priceType !== "UNIT") ||
        price == null ||
        Math.round(Number(price) * 100) !== Math.round(line.unitPrice * 100))
    )
      fail(
        `"${product.name}" барааны үнэ шинэчлэгдсэн байна. Төлбөр эхлээгүй.`,
      );
    if (
      normalizePosMeasureUnit(product.unit) === "pcs" &&
      !Number.isInteger(line.qty)
    )
      fail("Барааны тоо ширхэг бүхэл байна");
    const quantity = toPosStoredStockQuantity(line.qty, product.unit);
    if (
      !Number.isSafeInteger(quantity) ||
      quantity <= 0 ||
      quantity > 2_147_483_647
    )
      fail("Барааны тоо хэмжээ зөвшөөрөгдөх хязгаараас их байна");
    const reserved = await tx.posCardStockReservation.aggregate({
      where: {
        productId: product.id,
        NOT: { organizationId, clientSaleId: checkout.clientSaleId },
      },
      _sum: { quantity: true },
    });
    if (product.stock - (reserved._sum.quantity ?? 0) < quantity)
      fail(
        `"${product.name}" барааны боломжит нөөц хүрэлцэхгүй. Төлбөр эхлээгүй.`,
      );
    total += calculatePosLineAmounts(line).lineTotal;
    // Local bridge payments validate and freeze prices without adding a cloud
    // reservation that their terminal cancellation flow cannot release.
    if (input.reserveStock !== false) await tx.posCardStockReservation.upsert({
      where: {
        organizationId_clientSaleId_productId: {
          organizationId,
          clientSaleId: checkout.clientSaleId,
          productId: product.id,
        },
      },
      create: {
        organizationId,
        registerId,
        clientSaleId: checkout.clientSaleId,
        productId: product.id,
        quantity,
      },
      update: {},
    });
  }
  const approved = await tx.cardPaymentAttempt.aggregate({
    where: {
      organizationId,
      status: "APPROVED",
      consumedAt: null,
      providerPayload: {
        path: ["checkout", "clientSaleId"],
        equals: checkout.clientSaleId,
      },
    },
    _sum: { amount: true },
  });
  const paidQr = await tx.qPayInvoice.aggregate({ where: {
    organizationId, status: "PAID", consumedAt: null,
    webhookPayload: { path: ["checkout", "clientSaleId"], equals: checkout.clientSaleId },
  }, _sum: { amount: true } });
  if (
    Math.round((Number(approved._sum.amount ?? 0) + Number(paidQr._sum.amount ?? 0) + amount) * 100) >
    Math.round(total * 100)
  )
    fail("Картын төлбөр сагсны нийт дүнгээс их байна");
}

interface QrInventoryReleaseInvoice {
  id: string;
  organizationId: string | null;
  status: PosQPayStatus;
  paidAt: Date | null;
  expiresAt: Date;
  amount: Prisma.Decimal;
  webhookPayload: Prisma.JsonValue | null;
}

/** A JSON flag alone cannot waive stock protection; require server audit evidence. */
async function hasExpiredQrInventoryRelease(
  tx: Prisma.TransactionClient,
  invoice: QrInventoryReleaseInvoice,
  clientSaleId: string,
): Promise<boolean> {
  const payload = invoice.webhookPayload;
  if (!invoice.organizationId || invoice.status !== "EXPIRED" || invoice.paidAt || invoice.expiresAt > new Date() ||
      !payload || typeof payload !== "object" || Array.isArray(payload) ||
      typeof payload.inventoryReleaseAuditId !== "string" || payload.provider !== "SYSTEMQR" ||
      typeof payload.providerInvoiceId !== "string" || typeof payload.merchantCode !== "string") return false;
  const proof = await tx.auditLog.findFirst({ where: {
    id: payload.inventoryReleaseAuditId, action: AuditAction.POS_REGISTER_UPDATED,
    AND: [
      { meta: { path: ["event"], equals: "POS_EXPIRED_UNPAID_QR_INVENTORY_RELEASE" } },
      { meta: { path: ["invoiceId"], equals: invoice.id } },
      { meta: { path: ["organizationId"], equals: invoice.organizationId } },
      { meta: { path: ["clientSaleId"], equals: clientSaleId } },
      { meta: { path: ["providerInvoiceId"], equals: payload.providerInvoiceId } },
      { meta: { path: ["merchantCode"], equals: payload.merchantCode } },
      { meta: { path: ["amount"], equals: Number(invoice.amount) } },
      { meta: { path: ["expiresAt"], equals: invoice.expiresAt.toISOString() } },
      { meta: { path: ["providerState"], equals: "UNPAID" } },
    ],
  }, select: { id: true } });
  return Boolean(proof);
}

/** Approved/unknown payments retain inventory; verified expired unpaid QR holds can expire independently. */
export async function releaseResolvedCheckoutReservation(
  tx: Prisma.TransactionClient,
  organizationId: string,
  clientSaleId: string,
): Promise<number> {
  await lockOrganizationInventory(tx, organizationId);
  const cards = await tx.cardPaymentAttempt.count({ where: {
    organizationId, consumedAt: null, status: { in: ["PENDING", "APPROVED", "FAILED"] },
    providerPayload: { path: ["checkout", "clientSaleId"], equals: clientSaleId },
  } });
  // QR callbacks lock invoice rows without acquiring the inventory lock. Read
  // their final state under the same row locks before releasing a basket hold.
  await tx.$queryRaw`SELECT "id" FROM "QPayInvoice"
    WHERE "organizationId" = ${organizationId} AND "consumedAt" IS NULL
      AND "webhookPayload" #>> '{checkout,clientSaleId}' = ${clientSaleId}
    ORDER BY "id" FOR UPDATE`;
  const invoices = await tx.qPayInvoice.findMany({ where: {
    organizationId, consumedAt: null,
    webhookPayload: { path: ["checkout", "clientSaleId"], equals: clientSaleId },
  }, select: { id: true, organizationId: true, status: true, paidAt: true,
    expiresAt: true, amount: true, webhookPayload: true } });
  const unresolvedInvoices = await Promise.all(invoices.map(async invoice => {
    const payload = invoice.webhookPayload;
    if (invoice.status === "PAID" || invoice.paidAt || !payload || typeof payload !== "object" ||
        Array.isArray(payload)) return true;
    return !isQrCancellationConfirmed(payload) && !await hasExpiredQrInventoryRelease(tx, invoice, clientSaleId);
  }));
  const unresolvedQr = unresolvedInvoices.some(Boolean);
  if (cards || unresolvedQr) return 0;
  const released = await tx.posCardStockReservation.deleteMany({ where: { organizationId, clientSaleId } });
  return released.count;
}

export function isQrCancellationConfirmed(payload: Prisma.JsonValue): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  return payload.providerCancellationConfirmed === true || (!payload.checkout && payload.providerCancellationConfirmed !== false && Boolean(payload.cancelledAt));
}
