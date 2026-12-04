import test from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import router from "./index";
import { processSohSchedules } from "../../services/soh/reminders";
import { decryptCredentials } from "../../services/soh/policy";

const url = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled =
  process.env.SOH_INTEGRATION === "1" &&
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
  url.pathname.startsWith("/soh_test_");

test(
  "SOH isolates tenants, verifies email, bills once, settles exactly once and sends one reminder",
  { skip: !enabled },
  async (t) => {
    const key = randomUUID();
    const users = await Promise.all(
      ["owner", "resident", "outsider"].map((role) =>
        prisma.user.create({ data: { email: `${role}-${key}@example.test` } }),
      ),
    );
    const [owner, resident, outsider] = users;
    const capture = join(
      await mkdtemp(join(tmpdir(), "soh-mail-")),
      "messages.jsonl",
    );
    process.env.EMAIL_CAPTURE_FILE = capture;
    process.env.SOH_MINU_ENCRYPTION_KEY =
      "integration-test-key-32-characters-long";
    process.env.SYSTEMQR_USERNAME = "soh-test-master";
    process.env.SYSTEMQR_PASSWORD = "soh-test-master-password";
    process.env.SYSTEMQR_LOCAL_CATALOG = "false";
    process.env.SYSTEMQR_BASE_URL = "https://soh-minu.test/qrpay";
    process.env.SYSTEMQR_DEEPLINK_URL = "https://soh-minu.test/deeplink";
    process.env.VERIFY_MN_API_KEY = "synthetic-verify-key";
    const realFetch = globalThis.fetch;
    const verifySessions = new Set<string>();
    let smsVerified = false;
    let registrationCount = 0;
    let registrationPassword = "registered-soh-password";
    let registeredDetails: Record<string, unknown> | undefined;
    let createCount = 0,
      paid = false,
      wrongAmount = false,
      cancelFails = false;
    const providerInvoices = new Map<string, { amount: number; cancelled: boolean }>();
    const checkMerchants: string[] = [];
    globalThis.fetch = async (input, init) => {
      const uri = String(input);
      if (uri === "https://api.verify.mn/sessions") {
        const payload = JSON.parse(String(init?.body)) as { phone: string; text: string };
        const sessionId = randomUUID();
        verifySessions.add(sessionId);
        return Response.json({
          sessionId, phone: payload.phone, text: payload.text, shortcode: "1234",
          displayInstruction: "Synthetic SMS", expiresAt: new Date(Date.now() + 300_000),
        });
      }
      if (uri.startsWith("https://api.verify.mn/sessions/")) {
        const sessionId = uri.split("/").at(-1) ?? "";
        assert.ok(verifySessions.has(sessionId));
        return Response.json({
          sessionId, sessionStatus: smsVerified ? "VERIFIED" : "PENDING",
          verifiedAt: smsVerified ? new Date() : null, expiresAt: new Date(Date.now() + 300_000),
        });
      }
      if (!uri.startsWith("https://soh-minu.test/"))
        return realFetch(input, init);
      if (uri.endsWith("/login"))
        return Response.json({ status: "000", entity: "provider-test-token" });
      if (uri.endsWith("/qrMerchant/city")) return Response.json({
        status: "000", entity: [{ cityId: 20, cityName: "City", districtList: [{ districtId: 1, districtName: "District" }] }],
      });
      if (uri.endsWith("/qrMerchant/khoroo?districtId=1")) return Response.json({
        status: "000", entity: [{ khorooId: "soh-provider-khoroo", khorooName: "1-р хороо" }],
      });
      if (uri.endsWith("/qrMerchant/registerSubMerchant")) {
        registrationCount++;
        registeredDetails = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({
          status: "000",
          entity: { merchantCode: "new-soh-merchant", username: "new-soh-login", password: registrationPassword },
        });
      }
      if (uri.endsWith("/createInvoice")) {
        createCount++;
        const { amount } = JSON.parse(String(init?.body)) as { amount: number };
        const invoiceNumber = `invoice-${key}-${createCount}`;
        providerInvoices.set(invoiceNumber, { amount, cancelled: false });
        return Response.json({
          status: "000",
          entity: {
            invoiceNumber,
            mainQr: "qr-test-value",
            deeplinkList: [
              { deeplinkName: "Банк", deeplinkLink: "khanbank://pay?id=x" },
            ],
          },
        });
      }
      if (uri.endsWith("/checkInvoice")) {
        const body = JSON.parse(String(init?.body)) as { merchantCode: string; invoiceNumber: string };
        const invoice = providerInvoices.get(body.invoiceNumber);
        assert.ok(invoice);
        checkMerchants.push(body.merchantCode);
        return Response.json({
          status: "000",
          entity: {
            status: paid && !invoice.cancelled ? "000" : null,
            merchantCode: body.merchantCode,
            invoiceNumber: body.invoiceNumber,
            amount: wrongAmount ? 1 : invoice.amount,
          },
        });
      }
      if (uri.endsWith("/cancelQr")) {
        const { invoiceNumber } = JSON.parse(String(init?.body)) as { invoiceNumber: string };
        const invoice = providerInvoices.get(invoiceNumber);
        assert.ok(invoice);
        if (paid || cancelFails) return Response.json({ status: "001", message: "test cancellation refused" });
        invoice.cancelled = true;
        return Response.json({ status: "000" });
      }
      throw new Error("Unexpected provider call");
    };
    t.after(async () => {
      globalThis.fetch = realFetch;
      await prisma.$disconnect();
    });
    const app = express();
    app.use(express.json());
    app.use("/api/soh", router);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/soh`;
    const call = (
      userId: string,
      path: string,
      method = "GET",
      body?: object,
    ) =>
      realFetch(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${jwt.sign({ userId, role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const ok = async <T>(response: Response): Promise<T> => {
      assert.ok(response.ok, await response.clone().text());
      return response.json() as Promise<T>;
    };
    const association = await ok<{ id: string }>(
      await call(owner.id, "/associations", "POST", {
        name: "Test СӨХ",
        taxId: `TEST${Date.now()}`,
        phone: "99112233",
        address: "Test address",
      }),
    );
    assert.equal(
      (await call(outsider.id, `/associations/${association.id}/households`))
        .status,
      404,
    );
    const household = await ok<{ id: string; inviteCode: string }>(
      await call(
        owner.id,
        `/associations/${association.id}/households`,
        "POST",
        {
          building: "A",
          entrance: "1",
          unitNumber: "101",
          residentName: "Resident",
          monthlyFee: "35000.50",
        },
      ),
    );
    await ok(await call(resident.id, "/join", "POST", { code: household.inviteCode }));
    const beforeEmail = await ok<{ profile: { verified: boolean }; households: { id: string }[] }>(
      await call(resident.id, "/resident"),
    );
    assert.equal(beforeEmail.profile.verified, false);
    assert.deepEqual(beforeEmail.households.map(({ id }) => id), [household.id]);
    await ok(
      await call(resident.id, "/email/code", "POST", { email: resident.email }),
    );
    const residentMail = async () =>
      (await readFile(capture, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { to: string; text: string; html?: string })
        .filter((mail) => mail.to === resident.email);
    const code = (await residentMail())[0].text.match(/\b\d{6}\b/)?.[0];
    assert.ok(code);
    assert.equal(
      (await call(resident.id, "/email/verify", "POST", { code: "000000" }))
        .status,
      400,
    );
    await ok(await call(resident.id, "/email/verify", "POST", { code }));
    assert.equal(
      (await call(resident.id, "/join", "POST", { code: household.inviteCode }))
        .status,
      400,
    );
    const templatePath = `/associations/${association.id}/service-templates`;
    const services = [
      { name: "Цэвэрлэгээ", amount: "15000.25" },
      { name: "Лифт", amount: "20000.25" },
    ];
    const firstTemplate = { items: services };
    assert.equal(
      (await call(outsider.id, templatePath, "PUT", { templates: [firstTemplate] })).status,
      404,
    );
    assert.equal(
      (await call(owner.id, templatePath, "PUT", { templates: [firstTemplate, firstTemplate] })).status,
      400,
    );
    assert.equal(
      (await call(owner.id, templatePath, "PUT", {
        templates: [{ items: [{ name: "", amount: "15000.25" }] }],
      })).status,
      400,
    );
    await ok(await call(owner.id, templatePath, "PUT", {
      templates: [firstTemplate, { items: [{ name: "Өөр тариф", amount: "1000" }] }],
    }));
    assert.deepEqual(await ok(await call(owner.id, templatePath)), {
      templates: [
        { total: "35000.50", items: services },
        { total: "1000.00", items: [{ name: "Өөр тариф", amount: "1000.00" }] },
      ],
    });
    const month = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
    const bill = {
      period: month,
      dueDate: `${month}-28`,
      reminderDate: `${month}-01`,
    };
    const billed = await ok<{ created: number }>(
      await call(
        owner.id,
        `/associations/${association.id}/billing`,
        "POST",
        bill,
      ),
    );
    assert.equal(billed.created, 1);
    assert.equal(
      (
        await ok<{ created: number }>(
          await call(
            owner.id,
            `/associations/${association.id}/billing`,
            "POST",
            bill,
          ),
        )
      ).created,
      0,
    );
    const charges = await prisma.sohCharge.findMany({
      where: { householdId: household.id },
    });
    const charge = charges[0];
    assert.equal(charge.amount.toFixed(2), "35000.50");
    assert.deepEqual(charge.serviceItems, services);
    const portal = await ok<{ households: { charges: { serviceItems: unknown }[] }[] }>(
      await call(resident.id, "/resident"),
    );
    assert.deepEqual(portal.households[0].charges[0].serviceItems, services);
    const report = await ok<{ charges: { serviceItems: unknown }[] }>(
      await call(owner.id, `/associations/${association.id}/charges?period=${month}`),
    );
    assert.deepEqual(report.charges[0].serviceItems, services);

    const nextServices = [
      ...services,
      { name: "Нийтийн гэрэлтүүлэг", amount: "9999.50" },
    ];
    await ok(await call(owner.id, templatePath, "PUT", {
      templates: [{ items: nextServices }],
    }));
    await ok(
      await call(
        owner.id,
        `/associations/${association.id}/households/${household.id}`,
        "PATCH",
        {
          building: "A",
          entrance: "1",
          unitNumber: "101",
          residentName: "Resident",
          monthlyFee: "45000",
        },
      ),
    );
    assert.equal(
      (
        await prisma.sohCharge.findUniqueOrThrow({ where: { id: charge.id } })
      ).amount.toFixed(2),
      "35000.50",
    );
    await ok(
      await call(owner.id, `/associations/${association.id}/minu`, "PUT", {
        merchantCode: "SOH-MERCHANT",
        username: "SOH-MERCHANT",
        password: "test-provider-password",
      }),
    );
    assert.equal(
      (await call(outsider.id, `/charges/${charge.id}/pay`, "POST")).status,
      404,
    );
    const first = await ok<{ id: string }>(
      await call(resident.id, `/charges/${charge.id}/pay`, "POST"),
    );
    const retries = await Promise.all([
      call(resident.id, `/charges/${charge.id}/pay`, "POST"),
      call(resident.id, `/charges/${charge.id}/pay`, "POST"),
    ]);
    for (const response of retries)
      assert.equal((await ok<{ id: string }>(response)).id, first.id);
    assert.equal(createCount, 1);
    assert.equal(
      (await call(outsider.id, `/payments/${first.id}/check`, "POST")).status,
      404,
    );
    // Forged callback payload must not settle while provider says pending.
    assert.ok(
      (
        await realFetch(`${base}/minu/callback?paymentId=${first.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "PAID", amount: 35000.5 }),
        })
      ).ok,
    );
    assert.equal(
      (await prisma.sohCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .paidAt,
      null,
    );
    // Fifty earlier reminders with stale verification must not fill the
    // delivery batch. Leave them pending so a later verification can unblock them.
    await prisma.sohEmailVerification.create({
      data: {
        userId: outsider.id,
        email: `old-${key}@example.test`,
        codeHash: "",
        expiresAt: new Date(0),
        verifiedAt: new Date(),
      },
    });
    await prisma.sohBuilding.create({
      data: { associationId: association.id, name: "Reminder backlog" },
    });
    const waitingHouseholds = await prisma.sohHousehold.createManyAndReturn({
      data: Array.from({ length: 50 }, (_, index) => ({
        associationId: association.id,
        building: "Reminder backlog",
        unitNumber: String(index + 1),
        residentName: "Awaiting verified email",
        residentUserId: outsider.id,
        isActive: false,
        monthlyFee: 1000,
      })),
      select: { id: true },
    });
    await prisma.sohCharge.createMany({
      data: waitingHouseholds.map(({ id }) => ({
        householdId: id,
        period: month,
        amount: 1000,
        dueAt: charge.dueAt,
        remindAt: new Date(charge.remindAt.getTime() - 1000),
      })),
    });
    // Multiple workers/process retries cannot send the same reminder again.
    await processSohSchedules();
    await processSohSchedules();
    const sentInvoice = (await residentMail())[1];
    assert.match(sentInvoice.html ?? "", /Үйлчилгээний задаргаа/);
    assert.match(sentInvoice.text, /Цэвэрлэгээ/);
    assert.match(sentInvoice.html ?? "", /mglstore\.mn\/soh/);
    assert.equal((await residentMail()).length, 2);
    assert.equal(
      await prisma.sohCharge.count({
        where: {
          householdId: { in: waitingHouseholds.map(({ id }) => id) },
          reminderStatus: "PENDING",
        },
      }),
      50,
    );
    assert.equal(
      (await prisma.sohCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .reminderStatus,
      "SENT",
    );
    // Reconfiguration must not redirect an already issued invoice to a new merchant.
    await ok(
      await call(owner.id, `/associations/${association.id}/minu`, "PUT", {
        merchantCode: "NEW-MERCHANT",
        username: "NEW-MERCHANT",
        password: "new-test-password",
      }),
    );
    paid = true;
    wrongAmount = true;
    assert.equal(
      (await call(resident.id, `/payments/${first.id}/check`, "POST")).status,
      500,
    );
    assert.equal(
      (await prisma.sohCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .paidAt,
      null,
    );
    wrongAmount = false;
    const settlements = await Promise.all([
      call(resident.id, `/payments/${first.id}/check`, "POST"),
      realFetch(`${base}/minu/callback?paymentId=${first.id}`, {
        method: "POST",
      }),
    ]);
    for (const response of settlements)
      assert.ok(response.ok, await response.text());
    const settled = await prisma.sohCharge.findUniqueOrThrow({
      where: { id: charge.id },
    });
    assert.ok(settled.paidAt);
    assert.ok(checkMerchants.every((merchant) => merchant === "SOH-MERCHANT"));
    await processSohSchedules();
    assert.equal(
      (await residentMail()).length,
      2,
    );
    assert.equal(
      await prisma.sohPayment.count({ where: { chargeId: charge.id } }),
      1,
    );
    // Automatic monthly billing captures the new fee, observes 09:00 Mongolia time,
    // and stays idempotent through repeated worker runs.
    await ok(
      await call(owner.id, `/associations/${association.id}/schedule`, "PUT", {
        autoBilling: true,
        billingDay: 1,
        reminderDay: 1,
        dueDay: 28,
      }),
    );
    const next = new Date(`${month}-15T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const nextMonth = next.toISOString().slice(0, 7);
    await processSohSchedules(new Date(`${nextMonth}-01T00:30:00Z`));
    const nextCharge = await prisma.sohCharge.findFirstOrThrow({
      where: { householdId: household.id, period: nextMonth, kind: "monthly" },
    });
    assert.equal(nextCharge.amount.toFixed(2), "45000.00");
    assert.deepEqual(nextCharge.serviceItems, nextServices);
    const originalCharge = await prisma.sohCharge.findUniqueOrThrow({ where: { id: charge.id } });
    assert.deepEqual(originalCharge.serviceItems, services);
    assert.equal(nextCharge.reminderStatus, "PENDING");
    assert.equal(
      (await residentMail()).length,
      2,
    );
    await processSohSchedules(new Date(`${nextMonth}-01T02:00:00Z`));
    await processSohSchedules(new Date(`${nextMonth}-01T02:01:00Z`));
    assert.equal(
      await prisma.sohCharge.count({
        where: { householdId: household.id, period: nextMonth },
      }),
      1,
    );
    assert.equal(
      (await residentMail()).length,
      3,
    );
    const associationPath = `/associations/${association.id}`;
    const prior = new Date(`${month}-15T00:00:00Z`);
    prior.setUTCMonth(prior.getUTCMonth() - 1);
    const future = new Date(next);
    future.setUTCMonth(future.getUTCMonth() + 1);
    const priorMonth = prior.toISOString().slice(0, 7);
    const futureMonth = future.toISOString().slice(0, 7);
    await prisma.sohCharge.createMany({
      data: [
        { period: priorMonth, amount: "10000.25" },
        { period: futureMonth, amount: "5000.75" },
      ].map(({ period, amount }) => ({
        householdId: household.id,
        period,
        amount,
        dueAt: new Date(`${period}-20T15:59:59.999Z`),
        remindAt: new Date(`${period}-15T01:00:00.000Z`),
        reminderStatus: "SKIPPED",
      })),
    });
    const outstandingPath = `${associationPath}/outstanding`;
    const balancesUrl = `${outstandingPath}?period=${nextMonth}`;
    const householdBalanceUrl = `${outstandingPath}/${household.id}`;
    assert.equal((await call(outsider.id, balancesUrl)).status, 404);
    assert.equal((await call(outsider.id, householdBalanceUrl)).status, 404);
    const balances = await ok<{
      summary: { total: string; previous: string; future: string };
      households: {
        id: string; current: string; previous: string; future: string;
        total: string; invoiceCount: number; overdueCount: number;
      }[];
    }>(await call(owner.id, balancesUrl));
    assert.equal(balances.summary.total, "110001.00");
    assert.equal(balances.summary.previous, "60000.25");
    assert.equal(balances.summary.future, "5000.75");
    const balance = balances.households.find((entry) => entry.id === household.id);
    assert.ok(balance);
    assert.deepEqual(
      [balance.current, balance.previous, balance.future, balance.total, balance.invoiceCount, balance.overdueCount],
      ["45000.00", "10000.25", "5000.75", "60001.00", 3, 1],
    );
    const detail = await ok<{ charges: { period: string }[] }>(await call(owner.id, householdBalanceUrl));
    assert.deepEqual(detail.charges.map((invoice) => invoice.period), [futureMonth, nextMonth, priorMonth]);

    const chargeIds = (await prisma.sohCharge.findMany({
      where: { householdId: household.id, paidAt: null },
      select: { id: true },
    })).map(({ id }) => id);
    const groupPath = `/households/${household.id}/pay-balance`;
    const singlePath = `/charges/${nextCharge.id}/pay`;
    const pay = async (path: string, body?: object) => ok<{
      id: string; amount: string; invoiceCount: number; qrText: string | null; status: string;
    }>(await call(resident.id, path, "POST", body));
    paid = false;
    assert.equal((await call(resident.id, groupPath, "POST", { chargeIds: [nextCharge.id] })).status, 409);
    const singleNext = await pay(singlePath);
    assert.equal(singleNext.amount, "45000.00");
    assert.equal(singleNext.invoiceCount, 1);
    const beforeFailedCancellation = createCount;
    cancelFails = true;
    assert.equal((await call(resident.id, groupPath, "POST", { chargeIds })).status, 502);
    assert.equal(createCount, beforeFailedCancellation);
    assert.equal((await pay(singlePath)).status, "REVIEW");
    cancelFails = false;

    const group = await pay(groupPath, { chargeIds });
    assert.equal(group.amount, "60001.00");
    assert.equal(group.invoiceCount, 3);
    assert.ok(group.qrText);
    const providerCount = createCount;
    assert.equal((await pay(groupPath, { chargeIds: [...chargeIds].reverse() })).id, group.id);
    assert.equal(createCount, providerCount);
    const oldSingle = await pay(`/payments/${singleNext.id}/check`);
    assert.equal(oldSingle.status, "CANCELLED");
    assert.equal(oldSingle.qrText, null);

    const replacementSingle = await pay(singlePath);
    assert.notEqual(replacementSingle.id, singleNext.id);
    assert.equal((await pay(`/payments/${group.id}/check`)).status, "CANCELLED");
    const replacementGroup = await pay(groupPath, { chargeIds });
    assert.notEqual(replacementGroup.id, group.id);
    const active = await prisma.sohPaymentCharge.findMany({
      where: { chargeId: { in: chargeIds }, releasedAt: null },
      select: { paymentId: true },
    });
    assert.deepEqual(active.map(({ paymentId }) => paymentId), chargeIds.map(() => replacementGroup.id));

    paid = true;
    wrongAmount = true;
    assert.equal((await call(resident.id, `/payments/${replacementGroup.id}/check`, "POST")).status, 500);
    assert.equal(await prisma.sohCharge.count({ where: { id: { in: chargeIds }, paidAt: null } }), chargeIds.length);
    wrongAmount = false;
    const [confirmed, callback] = await Promise.all([
      pay(`/payments/${replacementGroup.id}/check`),
      realFetch(`${base}/minu/callback?paymentId=${replacementGroup.id}`, { method: "POST" }),
    ]);
    assert.equal(confirmed.status, "PAID");
    assert.equal(callback.status, 200);
    const settledGroup = await prisma.sohCharge.findMany({ where: { id: { in: chargeIds } } });
    assert.equal(settledGroup.filter(({ paidAt }) => paidAt).length, chargeIds.length);
    assert.equal(new Set(settledGroup.map(({ paidAt }) => paidAt?.getTime())).size, 1);
    assert.equal((await call(resident.id, groupPath, "POST", { chargeIds })).status, 409);

    const layout = {
      name: "13Б байр", numbering: "floor", startNumber: 1,
      entrances: [
        { label: "1", floors: 2, unitsPerFloor: 2, skip: ["102"] },
        { label: "2", floors: 2, unitsPerFloor: 1, floorOverrides: [{ fromFloor: 1, toFloor: 1, unitsPerFloor: 0 }] },
      ],
    };
    const preview = await ok<{ units: { entrance: string; floor: number; unitNumber: string }[]; total: number }>(
      await call(owner.id, `${associationPath}/buildings/preview`, "POST", layout),
    );
    assert.equal(preview.total, 4);
    assert.deepEqual(preview.units, [
      { entrance: "1", floor: 1, unitNumber: "101" },
      { entrance: "1", floor: 2, unitNumber: "201" },
      { entrance: "1", floor: 2, unitNumber: "202" },
      { entrance: "2", floor: 2, unitNumber: "201" },
    ]);
    const gridBuilding = await ok<{ id: string }>(await call(owner.id, `${associationPath}/buildings`, "POST", {
      ...layout, monthlyFee: "40000",
    }));
    const grid = await ok<{ units: { entrance: string; floor: number; unitNumber: string }[] }>(
      await call(owner.id, `${associationPath}/buildings/${gridBuilding.id}/units`),
    );
    assert.deepEqual(grid.units.map(({ entrance, floor, unitNumber }) => ({ entrance, floor, unitNumber })), [
      preview.units[1], preview.units[2], preview.units[0], preview.units[3],
    ]);
    const duplicatePreview = await ok<{ conflicts: string[] }>(
      await call(owner.id, `${associationPath}/buildings/preview`, "POST", layout),
    );
    assert.equal(duplicatePreview.conflicts.length, 1);

    const csvPath = `${associationPath}/households/import`;
    const csvHeader = "building,entrance,floor,unitNumber,residentName,phone,monthlyFee";
    const csv = `${csvHeader}\n"13Б байр",2,1,103,,,40000`;
    const invalidCsv = `${csv}\n"13Б байр",1,1,101,,,40000`;
    const dryRun = await ok<{ valid: number; imported: number; errors: { row: number }[] }>(
      await call(owner.id, `${csvPath}?dryRun=1`, "POST", { csv: invalidCsv }),
    );
    assert.equal(dryRun.valid, 1);
    assert.equal(dryRun.imported, 0);
    assert.equal(dryRun.errors[0].row, 3);
    assert.equal((await call(owner.id, `${csvPath}?dryRun=0`, "POST", { csv: invalidCsv })).status, 400);
    assert.equal(await prisma.sohHousehold.count({
      where: { associationId: association.id, building: "13Б байр", unitNumber: "103" },
    }), 0);
    const imported = await ok<{ imported: number }>(
      await call(owner.id, `${csvPath}?dryRun=0`, "POST", { csv }),
    );
    assert.equal(imported.imported, 1);
    assert.equal((await prisma.sohHousehold.findFirstOrThrow({
      where: { associationId: association.id, building: "13Б байр", unitNumber: "103" },
    })).isActive, true);

    const buildingInput = {
      name: "12А байр", address: "Туршилтын хотхон", floors: "12",
      entranceCount: "2", unitCount: "2", firstUnit: "501",
      entrance: "1", monthlyFee: "40000",
    };
    assert.equal((await call(outsider.id, `${associationPath}/buildings`, "POST", buildingInput)).status, 404);
    const createdBuilding = await ok<{ id: string }>(
      await call(owner.id, `${associationPath}/buildings`, "POST", buildingInput),
    );
    assert.equal((await call(owner.id, `${associationPath}/buildings`, "POST", buildingInput)).status, 409);
    const buildings = await ok<{ buildings: { id: string; name: string; unitCount: number | null }[] }>(
      await call(owner.id, `${associationPath}/buildings`),
    );
    assert.ok(buildings.buildings.some((building) => building.name === "A"));
    assert.equal(buildings.buildings.find((building) => building.id === createdBuilding.id)?.unitCount, 2);
    const generated = await prisma.sohHousehold.findMany({
      where: { associationId: association.id, building: buildingInput.name },
      orderBy: { unitNumber: "asc" },
    });
    assert.deepEqual(generated.map(({ unitNumber, isActive }) => ({ unitNumber, isActive })), [
      { unitNumber: "501", isActive: true },
      { unitNumber: "502", isActive: true },
    ]);
    const assignment = `${associationPath}/households/${generated[0].id}/resident`;
    const lookupPath = `${associationPath}/users/lookup`;
    const email = { identifier: resident.email.toUpperCase() };
    assert.equal((await call(outsider.id, lookupPath, "POST", email)).status, 404);
    const lookup = await ok<{ user: { id: string; maskedName: string; maskedPhone: string | null } }>(
      await call(owner.id, lookupPath, "POST", email),
    );
    assert.equal(lookup.user.id, resident.id);
    assert.equal("email" in lookup.user, false);

    const emailAssignment = { ...email, isActive: true, expectedUserId: lookup.user.id };
    assert.equal((await call(owner.id, assignment, "POST", { ...emailAssignment, expectedUserId: outsider.id })).status, 409);
    assert.equal((await call(outsider.id, assignment, "POST", emailAssignment)).status, 404);
    await ok(await call(owner.id, assignment, "POST", emailAssignment));
    assert.equal((await call(owner.id, assignment, "POST", emailAssignment)).status, 409);
    const assigned = await ok<{ households: { id: string }[] }>(await call(resident.id, "/resident"));
    assert.ok(assigned.households.some((unit) => unit.id === generated[0].id));

    const phone = String(randomInt(80000000, 90000000));
    await prisma.profile.create({ data: { userId: outsider.id, fullName: "Test resident", phoneNumber: phone } });
    await ok(await call(owner.id, `${associationPath}/households/${generated[1].id}/resident`, "POST", {
      identifier: `+976 ${phone}`,
      isActive: false,
    }));
    const secondUnit = await prisma.sohHousehold.findUniqueOrThrow({ where: { id: generated[1].id } });
    assert.equal(secondUnit.residentUserId, outsider.id);
    assert.equal(secondUnit.isActive, true);
    const firstUnlink = await call(owner.id, assignment, "DELETE", { expectedUserId: resident.id });
    assert.ok(firstUnlink.ok);
    await ok(await call(owner.id, assignment, "POST", { identifier: resident.email }));
    const relinked = await ok<{ households: { id: string; charges: { paidAt: string | null }[] }[] }>(
      await call(resident.id, "/resident"),
    );
    assert.ok(relinked.households.find(({ id }) => id === generated[0].id));
    assert.equal((await prisma.sohHousehold.findUniqueOrThrow({ where: { id: generated[0].id } })).isActive, true);
    const secondAssignment = `${associationPath}/households/${generated[1].id}/resident`;
    await ok(await call(owner.id, secondAssignment, "DELETE", { expectedUserId: outsider.id }));
    assert.equal((await prisma.sohHousehold.findUniqueOrThrow({
      where: { id: generated[1].id },
    })).residentUserId, null);
    // Joining preserves the billing setting of the registered unit.
    const invitation = await ok<{ inviteCode: string }>(
      await call(owner.id, `${associationPath}/households/${generated[1].id}/invite`, "POST"),
    );
    await ok(await call(resident.id, "/join", "POST", { code: invitation.inviteCode }));
    assert.equal((await call(resident.id, "/join", "POST", { code: invitation.inviteCode })).status, 400);
    const invitedUnit = await prisma.sohHousehold.findUniqueOrThrow({ where: { id: generated[1].id } });
    assert.equal(invitedUnit.residentUserId, resident.id);
    assert.equal(invitedUnit.isActive, true);
    assert.equal(invitedUnit.inviteHash, null);

    // Local mock validation and QR issue must never enter the provider workflow.
    const beforeMockPayments = createCount;
    const mockMerchant = {
      merchantCode: "MOCK-SOH-001",
      username: "MOCK-SOH-001",
      password: "local-test-only",
    };
    process.env.MGL_LOCAL_DEV = "true";
    process.env.SOH_LOCAL_MINU_PASSWORD = mockMerchant.password;
    const minuPath = `${associationPath}/minu`;
    assert.equal((await call(owner.id, minuPath, "PUT", mockMerchant)).status, 403);
    process.env.SOH_LOCAL_MINU_ASSOCIATION_ID = association.id;
    assert.equal((await call(owner.id, minuPath, "PUT", {
      ...mockMerchant,
      password: "incorrect",
    })).status, 400);
    await ok(await call(owner.id, minuPath, "PUT", mockMerchant));
    const mockCharge = await prisma.sohCharge.create({
      data: {
        householdId: generated[0].id,
        period: month,
        amount: 40000,
        dueAt: charge.dueAt,
        remindAt: charge.remindAt,
      },
    });
    const mockPayment = await ok<{ id: string; qrText: string; status: string; bankLinks: unknown[] }>(
      await call(resident.id, `/charges/${mockCharge.id}/pay`, "POST"),
    );
    assert.match(mockPayment.qrText, /^MOCK-SOH:/);
    assert.deepEqual(mockPayment.bankLinks, []);
    const mockStatus = await ok<{ status: string }>(
      await call(resident.id, `/payments/${mockPayment.id}/check`, "POST"),
    );
    assert.equal(mockStatus.status, "PENDING");
    assert.equal(createCount, beforeMockPayments);
    assert.equal((await prisma.sohCharge.findUniqueOrThrow({
      where: { id: mockCharge.id },
    })).paidAt, null);

    assert.equal((await call(owner.id, assignment, "DELETE", { expectedUserId: resident.id })).status, 409);
    const unitPath = `${associationPath}/households/${generated[1].id}`;
    const unpaidHistorical = await prisma.sohCharge.create({
      data: { householdId: generated[1].id, period: priorMonth, amount: 1250, dueAt: charge.dueAt, remindAt: charge.remindAt },
    });
    const paidHistorical = await prisma.sohCharge.create({
      data: { householdId: generated[1].id, period: futureMonth, amount: 1250, dueAt: charge.dueAt, remindAt: charge.remindAt, paidAt: new Date(0) },
    });
    await ok(await call(owner.id, `${unitPath}/archive`, "POST"));
    assert.equal((await call(owner.id, unitPath, "DELETE")).status, 409);
    const archived = await ok<{ households: { id: string }[] }>(
      await call(owner.id, `${associationPath}/households?archived=1`),
    );
    assert.deepEqual(archived.households.map(({ id }) => id), [generated[1].id]);
    const archivedPreview = await ok<{ excluded: { householdId: string; reason: string }[] }>(
      await call(owner.id, `${associationPath}/billing/preview?period=${futureMonth}`),
    );
    assert.deepEqual(archivedPreview.excluded.find(({ householdId }) => householdId === generated[1].id),
      { householdId: generated[1].id, reason: "archived" });
    const inherited = await ok<{ households: { id: string; charges: { id: string }[] }[] }>(
      await call(resident.id, "/resident"),
    );
    const visible = inherited.households.find(({ id }) => id === generated[1].id)?.charges.map(({ id }) => id);
    assert.ok(visible?.includes(unpaidHistorical.id));
    assert.equal(visible?.includes(paidHistorical.id), false);
    await ok(await call(owner.id, `${unitPath}/restore`, "POST"));

    const bulk = await ok<{ updated: number }>(await call(owner.id, `${associationPath}/households/bulk`, "PATCH", {
      ids: [generated[1].id], set: { monthlyFee: "55000", isActive: true },
    }));
    assert.equal(bulk.updated, 1);
    const makeOneOff = async () => ok<{ created: number; ids: string[] }>(await call(owner.id, `${associationPath}/charges`, "POST", {
      householdIds: [generated[1].id], amount: "500.75", title: "Орцны түлхүүр", dueDate: `${month}-28`,
    }));
    const oneOff = await makeOneOff();
    assert.equal(oneOff.created, 1);
    assert.deepEqual(await makeOneOff(), { created: 0, ids: oneOff.ids });
    const oneOffPath = `${associationPath}/charges/${oneOff.ids[0]}`;
    await ok(await call(owner.id, `${oneOffPath}/manual-payment`, "POST", {
      method: "cash", paidAt: new Date().toISOString(), note: "Test cash receipt",
    }));
    assert.equal((await call(owner.id, `${oneOffPath}/void`, "POST", { reason: "Already paid" })).status, 409);
    const paidOff = await prisma.sohCharge.findUniqueOrThrow({ where: { id: oneOff.ids[0] } });
    assert.equal(paidOff.manualPaidById, owner.id);
    assert.equal(paidOff.manualPaymentMethod, "cash");
    await ok(await call(owner.id, `${associationPath}/charges/${unpaidHistorical.id}/void`, "POST", { reason: "Duplicate" }));
    const voided = await prisma.sohCharge.findUniqueOrThrow({ where: { id: unpaidHistorical.id } });
    assert.equal(voided.voidedById, owner.id);
    assert.equal(voided.voidReason, "Duplicate");
    assert.equal((await call(resident.id, `/charges/${unpaidHistorical.id}/pay`, "POST")).status, 404);
    assert.equal((await call(owner.id, `${associationPath}/charges/${mockCharge.id}/manual-payment`, "POST", {
      method: "transfer", paidAt: new Date().toISOString(), note: "Active QR",
    })).status, 409);

    const historicalPath = `${associationPath}/billing/historical`;
    const historical = {
      period: "2025-02",
      dueDate: "2025-02-20",
      entries: [
        { householdId: generated[0].id, amount: "1750.25" },
        { householdId: generated[1].id, amount: "4200" },
      ],
    };
    assert.equal((await call(outsider.id, historicalPath, "POST", historical)).status, 404);
    assert.equal((await call(owner.id, historicalPath, "POST", {
      ...historical, entries: [historical.entries[0], historical.entries[0]],
    })).status, 400);
    const createdHistorical = await call(owner.id, historicalPath, "POST", historical);
    assert.equal(createdHistorical.status, 201);
    assert.deepEqual(await createdHistorical.json(), { created: 2, alreadyRecorded: 0 });
    const savedHistorical = await prisma.sohCharge.findMany({
      where: { period: historical.period, householdId: { in: generated.map(({ id }) => id) } },
    });
    assert.deepEqual(Object.fromEntries(savedHistorical.map((item) => [item.householdId, item.amount.toFixed(2)])), {
      [generated[0].id]: "1750.25",
      [generated[1].id]: "4200.00",
    });
    assert.ok(savedHistorical.every((item) => item.reminderStatus === "SKIPPED" && !item.paidAt));
    assert.deepEqual(await ok(await call(owner.id, historicalPath, "POST", historical)), {
      created: 0, alreadyRecorded: 2,
    });
    assert.equal((await call(owner.id, historicalPath, "POST", {
      ...historical, entries: [{ householdId: household.id, amount: "1000" }, { ...historical.entries[0], amount: "3000" }],
    })).status, 409);
    assert.equal(await prisma.sohCharge.count({ where: { period: historical.period, householdId: household.id } }), 0);

    // Verified email no longer matches after an unrelated profile email update.
    await prisma.user.update({
      where: { id: resident.id },
      data: { email: `changed-${key}@example.test` },
    });
    const residentView = await ok<{
      profile: { verified: boolean };
      households: unknown[];
    }>(await call(resident.id, "/resident"));
    assert.equal(residentView.profile.verified, false);
    assert.ok(residentView.households.length > 0);

    const householdPath = `${associationPath}/households`;
    const home = {
      building: "Find my home", entrance: "1", unitNumber: "4", phone: `+976${phone}`,
      residentName: "Selected resident", monthlyFee: "0",
    };
    const assignedHome = await ok<{ id: string; inviteCode?: string }>(
      await call(owner.id, householdPath, "POST", {
        ...home, residentAccount: { identifier: phone, id: outsider.id },
      }),
    );
    assert.equal(assignedHome.inviteCode, undefined);
    assert.equal(
      (await prisma.sohHousehold.findUniqueOrThrow({ where: { id: assignedHome.id } })).residentUserId,
      outsider.id,
    );
    assert.equal((await call(owner.id, `${householdPath}/${assignedHome.id}`, "PATCH", {
      ...home, residentAccount: { identifier: phone, id: outsider.id },
    })).status, 409);
    const ownHome = await ok<{ id: string }>(
      await call(owner.id, householdPath, "POST", { ...home, unitNumber: "5" }),
    );
    const edited = await ok<{ id: string }>(
      await call(owner.id, householdPath, "POST", { ...home, unitNumber: "6", phone: null }),
    );
    await ok(await call(owner.id, `${householdPath}/${edited.id}`, "PATCH", {
      ...home, unitNumber: "6", residentAccount: { identifier: phone, id: outsider.id },
    }));
    assert.equal(
      (await prisma.sohHousehold.findUniqueOrThrow({ where: { id: edited.id } })).residentUserId,
      outsider.id,
    );
    const search = await ok<{ associations: { id: string; name: string }[] }>(
      await call(outsider.id, `/resident/homes/search?q=${encodeURIComponent("Test СӨХ")}`),
    );
    assert.ok(search.associations.some(({ id }) => id === association.id));
    const challenge = await ok<{ proof: string }>(
      await call(outsider.id, "/resident/homes/start", "POST", { associationId: association.id }),
    );
    assert.equal((await call(resident.id, "/resident/homes/verify", "POST", challenge)).status, 410);
    assert.equal((await call(outsider.id, "/resident/homes/verify", "POST", challenge)).status, 409);
    assert.equal((await call(outsider.id, "/resident/homes/link", "POST", {
      householdId: ownHome.id, claim: challenge.proof,
    })).status, 403);
    smsVerified = true;
    const verified = await ok<{ homes: { id: string }[]; claim: string }>(
      await call(outsider.id, "/resident/homes/verify", "POST", challenge),
    );
    assert.deepEqual(verified.homes.map(({ id }) => id), [ownHome.id]);
    const claim = { householdId: ownHome.id, claim: verified.claim };
    assert.equal((await call(outsider.id, "/resident/homes/link", "POST", {
      ...claim, householdId: household.id,
    })).status, 404);
    await ok(await call(outsider.id, "/resident/homes/link", "POST", claim));
    await ok(await call(outsider.id, "/resident/homes/link", "POST", claim));
    const linked = await ok<{ profile: { verified: boolean }; households: { id: string }[] }>(
      await call(outsider.id, "/resident"),
    );
    assert.equal(linked.profile.verified, false);
    assert.ok(linked.households.some(({ id }) => id === assignedHome.id));
    assert.ok(linked.households.some(({ id }) => id === ownHome.id));
    assert.equal((await call(outsider.id, `/charges/${charge.id}/pay`, "POST")).status, 404);
    await ok(await call(owner.id, `${householdPath}/${ownHome.id}/resident`, "DELETE", {
      expectedUserId: outsider.id,
    }));
    assert.equal((await call(outsider.id, "/resident/homes/link", "POST", claim)).status, 404);

    const extra = await prisma.user.create({
      data: { email: `household-member-${key}@example.test`, emailVerified: true },
    });
    const assignedPath = `${householdPath}/${assignedHome.id}`;
    const extraAccount = { id: extra.id, identifier: extra.email };
    const extraCharge = await prisma.sohCharge.create({
      data: { householdId: assignedHome.id, period: month, amount: 31000, dueAt: charge.dueAt, remindAt: charge.remindAt },
    });
    const oldPaid = await prisma.sohCharge.create({
      data: { householdId: assignedHome.id, period: priorMonth, amount: 31000, dueAt: charge.dueAt, remindAt: charge.remindAt, paidAt: new Date(0) },
    });
    assert.equal((await call(extra.id, `/charges/${extraCharge.id}/pay`, "POST")).status, 404);
    await ok(await call(owner.id, assignedPath, "PATCH", { ...home, residentAccount: extraAccount }));
    assert.equal((await call(owner.id, assignedPath, "PATCH", { ...home, residentAccount: extraAccount })).status, 409);
    const members = await ok<{ accounts: { id: string; primary: boolean }[] }>(await call(owner.id, `${assignedPath}/residents`));
    assert.deepEqual(members.accounts.map(({ id, primary }) => ({ id, primary })), [
      { id: outsider.id, primary: true }, { id: extra.id, primary: false },
    ]);
    assert.equal((await call(extra.id, `${assignedPath}/residents`)).status, 404);
    const shared = await ok<{ profile: { verified: boolean }; households: { id: string; charges: { id: string }[] }[] }>(
      await call(extra.id, "/resident"),
    );
    assert.equal(shared.profile.verified, false);
    assert.deepEqual(shared.households.map(({ id }) => id), [assignedHome.id]);
    assert.deepEqual(shared.households[0].charges.map(({ id }) => id), [extraCharge.id]);
    const primaryView = await ok<{ households: { id: string; charges: { id: string }[] }[] }>(await call(outsider.id, "/resident"));
    assert.ok(primaryView.households.find(({ id }) => id === assignedHome.id)?.charges.some(({ id }) => id === extraCharge.id));
    assert.ok(!primaryView.households.find(({ id }) => id === assignedHome.id)?.charges.some(({ id }) => id === oldPaid.id));

    const secondaryPath = `${householdPath}/${edited.id}`;
    await ok(await call(owner.id, `${secondaryPath}/resident`, "POST", { identifier: extra.email, expectedUserId: extra.id }));
    await ok(await call(owner.id, `${secondaryPath}/resident`, "DELETE", { expectedUserId: outsider.id }));
    const promoted = await ok<{ accounts: { id: string; primary: boolean }[] }>(await call(owner.id, `${secondaryPath}/residents`));
    assert.deepEqual(promoted.accounts.map(({ id, primary }) => ({ id, primary })), [{ id: extra.id, primary: true }]);
    const afterPromotion = await ok<{ households: { id: string }[] }>(await call(outsider.id, "/resident"));
    assert.ok(!afterPromotion.households.some(({ id }) => id === edited.id));

    const sharedQr = await ok<{ id: string }>(
      await call(extra.id, `/households/${assignedHome.id}/pay-balance`, "POST", { chargeIds: [extraCharge.id] }),
    );
    const sharedQrAgain = await ok<{ id: string }>(await call(outsider.id, `/charges/${extraCharge.id}/pay`, "POST"));
    assert.equal(sharedQrAgain.id, sharedQr.id);
    assert.equal((await call(extra.id, `/payments/${sharedQr.id}/check`, "POST")).status, 200);
    assert.equal((await call(owner.id, `${assignedPath}/resident`, "DELETE", { expectedUserId: extra.id })).status, 409);

    const removablePath = `${householdPath}/${ownHome.id}`;
    await ok(await call(owner.id, `${removablePath}/resident`, "POST", { identifier: phone, expectedUserId: outsider.id }));
    await ok(await call(owner.id, `${removablePath}/resident`, "POST", { identifier: extra.email, expectedUserId: extra.id }));
    await ok(await call(owner.id, `${removablePath}/resident`, "DELETE", { expectedUserId: extra.id }));
    const remaining = await ok<{ accounts: { id: string }[] }>(await call(owner.id, `${removablePath}/residents`));
    assert.deepEqual(remaining.accounts.map(({ id }) => id), [outsider.id]);

    const registrationOrg = {
      name: "QR test СӨХ", taxId: `24${key.replaceAll("-", "").slice(0, 9)}`, phone: "99112233", address: "QR тест",
    };
    const qrAssociation = await ok<{ id: string }>(await call(owner.id, "/associations", "POST", registrationOrg));
    const registrationRoute = `/associations/${qrAssociation.id}/minu/register`;
    const registration = {
      merchantName: registrationOrg.name, accountNumber: "1234567890", bankCode: "050000",
      cityId: "20", districtId: "1", khorooId: "soh-provider-khoroo",
      building: "1", doorNo: "1", phone: "99112233", firstName: "Test", lastName: "Owner",
      corporateName: "Unrelated company", registerNumber: "1234567", gender: "M", subCategoryId: "36",
      bank_accounts: [{ account_bank_code: "050000", account_number: "1234567890", account_name: registrationOrg.name, is_default: true }],
    };
    assert.equal((await call(outsider.id, registrationRoute, "POST", registration)).status, 404);
    assert.equal((await call(owner.id, registrationRoute, "POST", { ...registration, bankCode: "invalid" })).status, 400);
    assert.equal((await call(owner.id, registrationRoute, "POST", { ...registration, khorooId: "wrong" })).status, 400);
    assert.equal(registrationCount, 0);
    registrationPassword = "";
    const incomplete = await call(owner.id, registrationRoute, "POST", registration);
    assert.equal(incomplete.status, 409);
    assert.deepEqual(await incomplete.json(), {
      success: false, code: "CREDENTIALS_REQUIRED", merchantCode: "new-soh-merchant",
      message: "Minu мерчант үүссэн байна. Холболтоо дуусгахын тулд Minu-ийн нууц үгээ оруулна уу.",
    });
    assert.equal((await prisma.sohAssociation.findUniqueOrThrow({ where: { id: qrAssociation.id } })).merchantCode, null);

    registrationPassword = "registered-soh-password";
    const attempts = await Promise.all([
      call(owner.id, registrationRoute, "POST", registration),
      call(owner.id, registrationRoute, "POST", registration),
    ]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 409]);
    assert.equal(registrationCount, 2);
    const registeredResponse = attempts.find(({ status }) => status === 201);
    assert.ok(registeredResponse);
    assert.deepEqual(await registeredResponse.json(), { success: true, merchantCode: "new-soh-merchant" });
    assert.equal(registeredDetails?.corporateName, registrationOrg.name);
    assert.equal(registeredDetails?.registerNumber, registrationOrg.taxId.toUpperCase());
    assert.equal(registeredDetails?.corporateFlag, "1");
    const registered = await prisma.sohAssociation.findUniqueOrThrow({ where: { id: qrAssociation.id } });
    assert.equal(registered.merchantCode, "new-soh-merchant");
    assert.ok(registered.merchantCredentials);
    assert.ok(!registered.merchantCredentials.includes(registrationPassword));
    assert.deepEqual(decryptCredentials(registered.merchantCredentials), {
      username: "new-soh-login", password: registrationPassword,
    });

    await t.test("one association fee applies to future invoices without repricing existing charges", async () => {
      const tariffPath = `/associations/${qrAssociation.id}`;
      const feePath = `${tariffPath}/monthly-fee`;
      const createUnit = async (unitNumber: string, monthlyFee?: string) =>
        ok<{ id: string }>(await call(owner.id, `${tariffPath}/households`, "POST", {
          building: "Тарифын тест", unitNumber, monthlyFee,
        }));
      const [existing, inactive, archivedUnit] = await Promise.all([
        createUnit("1", "34000"), createUnit("2", "0"), createUnit("3", "32000"),
      ]);
      await ok(await call(owner.id, `${tariffPath}/households/${archivedUnit.id}/archive`, "POST"));
      const bill = async (period: string) => ok<{ created: number }>(await call(
        owner.id, `${tariffPath}/billing`, "POST",
        { period, dueDate: `${period}-20`, reminderDate: `${period}-15` },
      ));
      assert.equal((await bill(month)).created, 1);
      const proposed = { monthlyFee: "31000.50" };
      assert.equal((await call(outsider.id, feePath, "PUT", proposed)).status, 404);
      assert.equal((await call(owner.id, feePath, "PUT", { ...proposed, monthlyFee: "0" })).status, 400);
      assert.deepEqual(await ok(await call(owner.id, feePath, "PUT", proposed)), {
        defaultMonthlyFee: "31000.5",
      });
      const associations = await ok<{ associations: { id: string; defaultMonthlyFee: string | null }[] }>(
        await call(owner.id, "/associations"),
      );
      assert.equal(associations.associations.find(({ id }) => id === qrAssociation.id)?.defaultMonthlyFee, "31000.5");

      const newUnit = await createUnit("4");
      const building = await ok<{ id: string }>(await call(owner.id, `${tariffPath}/buildings`, "POST", {
        ...layout, name: "Үндсэн тарифтай байр",
      }));
      const units = await ok<{ units: { monthlyFee: string }[] }>(
        await call(owner.id, `${tariffPath}/buildings/${building.id}/units`),
      );
      assert.deepEqual(units.units.map(({ monthlyFee }) => monthlyFee), Array(4).fill("31000.5"));
      const unitFee = async (id: string) => (await prisma.sohHousehold.findUniqueOrThrow({
        where: { id },
      })).monthlyFee.toFixed(2);
      assert.equal(await unitFee(existing.id), "34000.00");
      assert.equal(await unitFee(newUnit.id), "31000.50");
      assert.equal((await bill(nextMonth)).created, 6);

      assert.deepEqual(await ok(await call(owner.id, feePath, "PUT", { monthlyFee: "35000" })), {
        defaultMonthlyFee: "35000",
      });
      const households = await ok<{ households: { id: string; monthlyFee: string }[] }>(
        await call(owner.id, `${tariffPath}/households`),
      );
      assert.equal(households.households.find(({ id }) => id === existing.id)?.monthlyFee, "35000");
      assert.equal((await call(owner.id, `${tariffPath}/households/bulk`, "PATCH", {
        ids: [existing.id], set: { monthlyFee: "25000" },
      })).status, 400);
      assert.equal(await unitFee(inactive.id), "0.00");
      assert.equal(await unitFee(archivedUnit.id), "32000.00");
      const preview = await ok<{ count: number; total: string }>(
        await call(owner.id, `${tariffPath}/billing/preview?period=${futureMonth}`),
      );
      assert.equal(preview.count, 6);
      assert.equal(preview.total, "210000.00");
      await ok(await call(owner.id, `${tariffPath}/schedule`, "PUT", {
        autoBilling: true, billingDay: 1, reminderDay: 15, dueDay: 20,
      }));
      await processSohSchedules(new Date(`${futureMonth}-01T00:30:00Z`));
      const charges = await prisma.sohCharge.findMany({
        where: { householdId: existing.id, kind: "monthly" }, orderBy: { period: "asc" },
      });
      assert.deepEqual(charges.map(({ amount }) => amount.toFixed(2)), ["34000.00", "31000.50", "35000.00"]);
    });
  },
);
