import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma, Prisma } from "@mgl/database";
import { sendRestaurantQrReceiptEmail } from "./restaurant-qr-receipt-email";

test("QR receipt mail requires the customer's paid fiscal sale, preserves metadata and prevents duplicate deliveries", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "qr-receipt-"));
  const env = { capture: process.env.EMAIL_CAPTURE_FILE, mode: process.env.NODE_ENV };
  process.env.EMAIL_CAPTURE_FILE = path.join(directory, "mail.jsonl");
  process.env.NODE_ENV = "test";
  t.after(async () => {
    if (env.capture === undefined) delete process.env.EMAIL_CAPTURE_FILE; else process.env.EMAIL_CAPTURE_FILE = env.capture;
    if (env.mode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env.mode;
    await rm(directory, { recursive: true, force: true });
  });
  function stub(target: object, key: string, replacement: unknown) {
    const previous: unknown = Reflect.get(target, key);
    Reflect.set(target, key, replacement);
    t.after(() => { Reflect.set(target, key, previous); });
  }
  const invoice = {
    id: "invoice-a", status: "PAID", organizationId: "restaurant-a", saleReference: "receipt-a",
    webhookPayload: {
      source: "RESTAURANT_QR_MENU", qrToken: "table-token", organizationId: "restaurant-a",
      finalizedRestaurantTicketId: "ticket-a", paymentEvidence: "keep-me",
    } as Prisma.JsonObject,
  };
  const sale = {
    receiptNo: "receipt-a", ebarimtStatus: "SUCCESS", ebarimtQrData: "fiscal-qr-a", ebarimtLottery: "AB12345678",
    organization: { name: '<Restaurant>\r\nName' }, branch: { name: "Branch" }, grandTotal: new Prisma.Decimal(2000),
    lines: [{ productName: "Tea <script>", qty: new Prisma.Decimal(2), lineTotal: new Prisma.Decimal(2000) }],
  };
  let saleAvailable = true;
  let saleLookups = 0;
  stub(prisma, "$transaction", async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => run(prisma));
  stub(prisma, "$queryRaw", async () => []);
  stub(prisma.qPayInvoice, "findUnique", async () => invoice);
  stub(prisma.qPayInvoice, "findUniqueOrThrow", async () => invoice);
  stub(prisma.qPayInvoice, "update", async (args: Prisma.QPayInvoiceUpdateArgs) => {
    invoice.webhookPayload = args.data.webhookPayload as Prisma.JsonObject;
    return invoice;
  });
  stub(prisma.posSale, "findFirst", async (args: Prisma.PosSaleFindFirstArgs) => {
    saleLookups += 1;
    assert.deepEqual(args.where, {
      organizationId: "restaurant-a", receiptNo: "receipt-a", status: "COMPLETED",
      restaurantTicket: { is: { id: "ticket-a" } },
    });
    return saleAvailable ? sale : null;
  });
  const send = (email: unknown = "customer@example.com", token = "table-token") =>
    sendRestaurantQrReceiptEmail({ email, token, invoiceId: "invoice-a" });
  for (const email of ["a@example.com\r\nBcc: x@example.com", "a@example.com,b@example.com", "bad", null]) {
    await assert.rejects(send(email), { status: 400 });
  }
  await assert.rejects(send(undefined, "wrong-table"), { status: 404 });
  invoice.status = "PENDING";
  await assert.rejects(send(), { status: 409 });
  assert.equal(saleLookups, 0);
  invoice.status = "PAID";
  saleAvailable = false;
  await assert.rejects(send(), { status: 409 });
  saleAvailable = true;
  sale.ebarimtStatus = "PENDING";
  await assert.rejects(send(), { status: 409 });
  sale.ebarimtStatus = "SUCCESS";
  await send(" Customer@Example.com ");
  await send();
  const lines = (await readFile(process.env.EMAIL_CAPTURE_FILE!, "utf8")).trim().split("\n");
  assert.equal(lines.length, 1, "repeated clicks do not send another mail");
  const mail: { to: string; fromName: string; html: string; text: string; inlineAttachments: Array<{ content: { data: number[] } }> } = JSON.parse(lines[0]);
  assert.equal(mail.to, "customer@example.com");
  assert.equal(mail.fromName, "<Restaurant> Name · MGL");
  assert.match(mail.html, /&lt;script&gt;/);
  assert.doesNotMatch(mail.html, /<script>/);
  assert.match(mail.html, /cid:ebarimt-receipt/);
  assert.match(mail.text, /AB12345678/);
  assert.deepEqual(mail.inlineAttachments[0].content.data.slice(0, 8), [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(invoice.webhookPayload.paymentEvidence, "keep-me");
  await assert.rejects(send("another@example.com"), { status: 429 });
});
