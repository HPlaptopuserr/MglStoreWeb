import { prisma, type Prisma } from "@mgl/database";
import QRCode from "qrcode";
import { isSmtpConfigured, sendSmtpMail } from "../lib/smtp";
import { emailLayout, safe } from "./email/email-layout";

const fail = (message: string, status: number): never => {
  throw Object.assign(new Error(message), { status });
};
const object = (value: Prisma.JsonValue | null): Prisma.JsonObject =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

export async function sendRestaurantQrReceiptEmail(input: {
  token: string;
  invoiceId: string;
  email: unknown;
}) {
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email)) {
    fail("Зөв имэйл хаяг оруулна уу.", 400);
  }
  if (!isSmtpConfigured()) fail("Баримт имэйлээр илгээх үйлчилгээ түр боломжгүй байна.", 503);

  // Lock only while reserving the delivery. Never keep a transaction open during SMTP.
  const delivery = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "QPayInvoice" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.qPayInvoice.findUnique({ where: { id: input.invoiceId } });
    const payload = object(invoice?.webhookPayload ?? null);
    if (!invoice || payload.source !== "RESTAURANT_QR_MENU" || payload.qrToken !== input.token ||
        !invoice.organizationId || payload.organizationId !== invoice.organizationId) {
      return fail("Баримт олдсонгүй.", 404);
    }
    if (invoice.status !== "PAID") return fail("Төлбөр баталгаажаагүй байна.", 409);
    const ticketId = typeof payload.finalizedRestaurantTicketId === "string" ? payload.finalizedRestaurantTicketId : "";
    const sale = await tx.posSale.findFirst({
      where: {
        organizationId: invoice.organizationId, receiptNo: invoice.saleReference ?? "",
        status: "COMPLETED", restaurantTicket: { is: { id: ticketId } },
      },
      include: { organization: { select: { name: true } }, branch: { select: { name: true } }, lines: true },
    });
    if (!sale || sale.ebarimtStatus !== "SUCCESS" || !sale.ebarimtQrData) {
      return fail("eBarimt бэлтгэгдэж байна. QR код гарсны дараа дахин илгээнэ үү.", 409);
    }
    const previous = object(payload.receiptEmail ?? null);
    if (previous.sentTo === email) return null;
    const attempts = typeof previous.attempts === "number" ? previous.attempts : 0;
    const attemptedAt = typeof previous.attemptedAt === "string" ? Date.parse(previous.attemptedAt) : 0;
    if (attempts >= 5 || Date.now() - attemptedAt < 60_000) {
      return fail("Түр хүлээгээд дахин оролдоно уу. Баримт илгээх тоо хязгаартай.", 429);
    }
    const reservation = { ...previous, attempts: attempts + 1, attemptedAt: new Date().toISOString() };
    await tx.qPayInvoice.update({
      where: { id: invoice.id }, data: { webhookPayload: { ...payload, receiptEmail: reservation } },
    });
    return { sale, reservation };
  });
  if (!delivery) return;
  const { sale } = delivery;
  const name = sale.organization.name.replace(/[\r\n]+/g, " ");
  const money = (value: Prisma.Decimal) => `${Number(value).toLocaleString("mn-MN")} ₮`;
  const rows = sale.lines.map(line => `${line.productName} × ${Number(line.qty)} — ${money(line.lineTotal)}`);
  const qr = await QRCode.toBuffer(sale.ebarimtQrData!, { width: 280, margin: 4, errorCorrectionLevel: "M" });
  await sendSmtpMail({
    to: email, fromName: `${name} · MGL`, requireDelivery: true,
    subject: `${name} · Баримт ${sale.receiptNo}`,
    text: [name, sale.branch.name, `Баримт № ${sale.receiptNo}`, ...rows,
      `Нийт: ${money(sale.grandTotal)}`, `Сугалаа: ${sale.ebarimtLottery ?? "—"}`,
      `eBarimt: ${sale.ebarimtQrData}`, "Хавсаргасан QR кодыг eBarimt апп-аар уншуулна уу."].join("\n"),
    html: emailLayout({
      eyebrow: name, title: "Таны төлбөрийн баримт", preview: `${name} · ${sale.receiptNo}`,
      content: `<p>${safe(sale.branch.name)} · Баримт № ${safe(sale.receiptNo)}</p>
        <table width="100%">${sale.lines.map(line => `<tr><td>${safe(line.productName)} × ${safe(Number(line.qty))}</td><td align="right">${safe(money(line.lineTotal))}</td></tr>`).join("")}</table>
        <p><strong>Нийт: ${safe(money(sale.grandTotal))}</strong></p>
        <p>eBarimt апп-аараа QR кодыг уншуулна уу.</p>
        <img src="cid:ebarimt-receipt" width="280" height="280" alt="eBarimt баримтын QR код" />
        <p>Сугалааны дугаар: ${safe(sale.ebarimtLottery ?? "—")}</p>`,
    }),
    inlineAttachments: [{ contentId: "ebarimt-receipt", content: qr }],
  });
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "QPayInvoice" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const current = await tx.qPayInvoice.findUniqueOrThrow({ where: { id: input.invoiceId } });
    const payload = object(current.webhookPayload);
    // Merge against the latest payload so payment reconciliation metadata is preserved.
    await tx.qPayInvoice.update({ where: { id: input.invoiceId }, data: { webhookPayload: {
      ...payload, receiptEmail: { ...object(payload.receiptEmail ?? null), sentTo: email, sentAt: new Date().toISOString() },
    } } });
  });
}
