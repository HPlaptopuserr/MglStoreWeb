import { randomUUID } from "node:crypto";
import { Prisma, prisma } from "@mgl/database";
import { cancelSystemQrInvoice, checkSystemQrPayment, createSystemQrInvoice } from "../systemqr";
import { bankLinks, decryptCredentials, SohError } from "./policy";
import { isLocalMinuMerchant, requireLocalMinu } from "./local-minu";
import { residentAccess } from "./residents";

const paymentCount = { _count: { select: { charges: true } } } as const;
type Payment = Prisma.SohPaymentGetPayload<{ include: typeof paymentCount }>;
type Selection = { chargeId: string } | { householdId: string; chargeIds: string[] };
type Intent =
  | { kind: "existing" | "created"; payment: Payment }
  | { kind: "cancel"; payment: Payment };

export function paymentView(payment: Payment) {
  const payable = payment.status === "PENDING";
  return {
    id: payment.id,
    amount: payment.amount.toFixed(2),
    invoiceCount: payment._count.charges,
    status: payment.status,
    qrText: payable ? payment.qrText : null,
    bankLinks: payable ? bankLinks(payment.bankLinks) : [],
    paidAt: payment.paidAt,
  };
}

function residentScope(userId: string) {
  return {
    ...residentAccess(userId),
    association: { organization: { deletedAt: null, status: "ACTIVE" } },
  } satisfies Prisma.SohHouseholdWhereInput;
}

async function lockHousehold(tx: Prisma.TransactionClient, householdId: string) {
  await tx.$queryRaw`SELECT "id" FROM "SohHousehold" WHERE "id" = ${householdId} FOR UPDATE`;
}

export function createPayment(chargeId: string, userId: string) {
  return paySelection({ chargeId }, userId);
}

export function createBalancePayment(householdId: string, userId: string, chargeIds: string[]) {
  return paySelection({ householdId, chargeIds }, userId);
}

async function paySelection(selection: Selection, userId: string) {
  const scope = residentScope(userId);
  const household = await prisma.sohHousehold.findFirst({
    where: {
      ...scope,
      ...("chargeId" in selection
        ? { charges: { some: { id: selection.chargeId } } }
        : { id: selection.householdId }),
    },
    select: { id: true },
  });
  if (!household) throw new SohError(404, "Нэхэмжлэл олдсонгүй.");

  const maximumConflicts = "chargeIds" in selection ? selection.chargeIds.length : 1;
  for (let attempt = 0; attempt <= maximumConflicts; attempt++) {
    const intent = await reservePayment(household.id, userId, selection);
    if (intent.kind === "existing") return paymentView(intent.payment);
    if (intent.kind === "created") return issueInvoice(intent.payment);
    await cancelInvoice(intent.payment, household.id);
  }
  throw new SohError(409, "Үлдэгдэл өөрчлөгдсөн байна. Нэхэмжлэлээ шинэчилж дахин оролдоно уу.");
}

async function reservePayment(householdId: string, userId: string, selection: Selection): Promise<Intent> {
  return prisma.$transaction(async (tx) => {
    await lockHousehold(tx, householdId);
    const household = await tx.sohHousehold.findFirst({
      where: { id: householdId, ...residentScope(userId) },
      select: {
        association: { select: { id: true, merchantCode: true, merchantCredentials: true } },
        charges: {
          where: { voidedAt: null, ...("chargeId" in selection ? { id: selection.chargeId } : { paidAt: null }) },
          select: {
            id: true,
            paidAt: true,
            amount: true,
            paymentLinks: {
              where: { releasedAt: null },
              select: { payment: { include: paymentCount } },
            },
          },
          orderBy: { period: "asc" },
        },
      },
    });
    if (!household) throw new SohError(404, "Нэхэмжлэл олдсонгүй.");
    const { association, charges } = household;
    if ("chargeId" in selection) {
      if (!charges.length) throw new SohError(404, "Нэхэмжлэл олдсонгүй.");
      if (charges[0].paidAt) throw new SohError(409, "Энэ төлбөр төлөгдсөн байна.");
    } else {
      const expected = new Set(selection.chargeIds);
      if (!charges.length || expected.size !== charges.length || charges.some(({ id }) => !expected.has(id)))
        throw new SohError(409, "Үлдэгдэл өөрчлөгдсөн байна. Нэхэмжлэлээ шинэчилж дахин оролдоно уу.");
    }

    const first = charges[0].paymentLinks[0]?.payment;
    if (first && first._count.charges === charges.length &&
        charges.every((charge) => charge.paymentLinks[0]?.payment.id === first.id)) {
      if (isLocalMinuMerchant(first.merchantCode)) requireLocalMinu(association.id);
      if (first.status === "CANCELLING")
        throw new SohError(409, "Өмнөх QR цуцлагдаж байна. Түр хүлээгээд дахин оролдоно уу.");
      return { kind: "existing", payment: first };
    }

    if (!association.merchantCode || !association.merchantCredentials)
      throw new SohError(503, "СӨХ Minu Dynamic QR дансаа хараахан холбоогүй байна.");
    const mock = isLocalMinuMerchant(association.merchantCode);
    if (mock) requireLocalMinu(association.id);
    decryptCredentials(association.merchantCredentials);

    const amount = charges.reduce((total, charge) => total.plus(charge.amount), new Prisma.Decimal(0));
    if (amount.greaterThan("999999999999.99"))
      throw new SohError(400, "Нийт дүн нэг QR-аар төлөх хэмжээнээс хэтэрсэн байна.");

    const conflict = charges.find((charge) => charge.paymentLinks.length)?.paymentLinks[0].payment;
    if (conflict) {
      const localConflict = isLocalMinuMerchant(conflict.merchantCode);
      if (localConflict) requireLocalMinu(association.id);
      if (conflict.status === "CANCELLING")
        throw new SohError(409, "Өмнөх QR цуцлагдаж байна. Түр хүлээгээд дахин оролдоно уу.");
      if (!["PENDING", "REVIEW"].includes(conflict.status) || (!localConflict && !conflict.providerInvoiceId))
        throw new SohError(409, "Өмнөх QR-ийн төлөв баталгаажаагүй байна. Түр хүлээгээд дахин оролдоно уу.");
      const updated = await tx.sohPayment.updateMany({
        where: { id: conflict.id, status: conflict.status },
        data: { status: "CANCELLING" },
      });
      if (!updated.count)
        throw new SohError(409, "Төлбөрийн төлөв өөрчлөгдсөн байна. Нэхэмжлэлээ шинэчилнэ үү.");
      return { kind: "cancel", payment: conflict };
    }

    const id = randomUUID();
    const payment = await tx.sohPayment.create({
      data: {
        id,
        chargeId: charges[0].id,
        initiatedById: userId,
        amount,
        merchantCode: association.merchantCode,
        merchantCredentials: association.merchantCredentials,
        charges: { create: charges.map((charge) => ({ chargeId: charge.id })) },
        ...(mock && { status: "PENDING", qrText: `MOCK-SOH:${id}` }),
      },
      include: paymentCount,
    });
    return { kind: mock ? "existing" : "created", payment };
  });
}

async function issueInvoice(payment: Payment) {
  const auth = decryptCredentials(payment.merchantCredentials);
  try {
    const publicUrl = process.env.API_PUBLIC_URL?.replace(/\/+$/, "");
    const invoice = await createSystemQrInvoice(
      {
        merchantCode: payment.merchantCode,
        amount: payment.amount.toNumber(),
        referenceNumber: payment.id,
        webhook: publicUrl?.startsWith("https://")
          ? `${publicUrl}/api/soh/minu/callback?paymentId=${payment.id}`
          : undefined,
      },
      auth.username,
      auth.password,
    );
    const invoiceId: unknown = invoice.invoiceId;
    const qrText: unknown = invoice.qrText;
    if (typeof invoiceId !== "string" || !invoiceId || typeof qrText !== "string" || !qrText)
      throw new Error("Incomplete invoice");
    const stored = await prisma.sohPayment.update({
      where: { id: payment.id, status: { in: ["CREATING", "REVIEW"] }, AND: [{ providerInvoiceId: null }] },
      data: {
        providerInvoiceId: invoiceId,
        qrText,
        bankLinks: bankLinks(invoice.urls as unknown),
        status: "PENDING",
      },
      include: paymentCount,
    });
    return paymentView(stored);
  } catch {
    await prisma.sohPayment.updateMany({
      where: { id: payment.id, status: "CREATING" },
      data: { status: "REVIEW" },
    });
    throw new SohError(
      502,
      "Minu нэхэмжлэлийн хариу баталгаажаагүй байна. Төлбөрийн төлөвөө шалгах эсвэл СӨХ-тэй холбогдоно уу.",
    );
  }
}

async function cancelInvoice(payment: Payment, householdId: string) {
  try {
    if (payment.providerInvoiceId) {
      const existing = await checkPayment(payment.id);
      if (existing.status === "PAID")
        throw new SohError(409, "Өмнөх QR-аар төлбөр хийгдсэн байна. Нэхэмжлэлээ шинэчилнэ үү.");
      const auth = decryptCredentials(payment.merchantCredentials);
      await cancelSystemQrInvoice({
        merchantCode: payment.merchantCode,
        invoiceNumber: payment.providerInvoiceId,
      }, auth.username, auth.password);
    }
  } catch (error) {
    await prisma.sohPayment.updateMany({
      where: { id: payment.id, status: "CANCELLING" },
      data: { status: "REVIEW" },
    });
    if (error instanceof SohError) throw error;
    throw new SohError(502, "Өмнөх QR цуцлагдсан эсэх баталгаажаагүй байна. Төлбөрийн төлөвөө шалгаад дахин оролдоно уу.");
  }

  await prisma.$transaction(async (tx) => {
    await lockHousehold(tx, householdId);
    const cancelled = await tx.sohPayment.updateMany({
      where: { id: payment.id, status: "CANCELLING" },
      data: { status: "CANCELLED" },
    });
    if (cancelled.count !== 1)
      throw new SohError(409, "Төлбөрийн төлөв өөрчлөгдсөн байна. Нэхэмжлэлээ шинэчилнэ үү.");
    await tx.sohPaymentCharge.updateMany({
      where: { paymentId: payment.id, releasedAt: null },
      data: { releasedAt: new Date() },
    });
  });
}

export async function checkPayment(id: string) {
  const payment = await prisma.sohPayment.findUnique({
    where: { id },
    include: { ...paymentCount, charge: { select: { householdId: true } } },
  });
  if (!payment) throw new SohError(404, "Төлбөр олдсонгүй.");
  if (payment.status === "PAID" || payment.status === "CANCELLED" || !payment.providerInvoiceId)
    return paymentView(payment);

  // Use the recipient and invoice saved when the QR was issued.
  const auth = decryptCredentials(payment.merchantCredentials);
  const result = await checkSystemQrPayment(
    {
      merchantCode: payment.merchantCode,
      invoiceNumber: payment.providerInvoiceId,
      expectedAmount: payment.amount.toNumber(),
    },
    auth.username,
    auth.password,
  );
  if (!result.paid) {
    return paymentView(await prisma.sohPayment.findUniqueOrThrow({ where: { id }, include: paymentCount }));
  }

  const paid = await prisma.$transaction(async (tx) => {
    await lockHousehold(tx, payment.charge.householdId);
    const current = await tx.sohPayment.findUniqueOrThrow({
      where: { id },
      include: {
        ...paymentCount,
        charges: {
          select: { releasedAt: true, charge: { select: { id: true, amount: true, paidAt: true, voidedAt: true, householdId: true } } },
        },
      },
    });
    if (current.status === "PAID") return current;
    const amount = current.charges.reduce((total, { charge }) => total.plus(charge.amount), new Prisma.Decimal(0));
    if (
      current.status === "CANCELLED" || !current.charges.length || !amount.equals(current.amount) ||
      current.charges.some(({ charge, releasedAt }) => releasedAt || charge.paidAt || charge.voidedAt || charge.householdId !== payment.charge.householdId)
    ) throw new SohError(409, "Нэхэмжлэлийн төлөв эсвэл дүн зөрүүтэй байна.");

    const paidAt = new Date();
    await tx.sohCharge.updateMany({
      where: { id: { in: current.charges.map(({ charge }) => charge.id) } },
      data: { paidAt },
    });
    return tx.sohPayment.update({
      where: { id },
      data: { status: "PAID", paidAt },
      include: paymentCount,
    });
  });
  return paymentView(paid);
}
