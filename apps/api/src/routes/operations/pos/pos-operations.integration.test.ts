import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express, { type Router } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { operationsFeatures } from "../../../services/pos-operations.policy";
import { registerQrOverrideKey } from "../../../services/pos-qr-availability";
import { paymentPreview } from "../../../services/pos-setup/pos-setup.steps";
const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled =
  process.env.POS_SETUP_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_pos_setup_test_");
test(
  "operations scope, authorization, revision conflicts, audit health and shutdown guards",
  { skip: !enabled },
  async () => {
    process.env.JWT_SECRET = "operations-integration-auth-only-secret";
    process.env.POS_ONBOARDING_ENABLED = "true";
    const load = createRequire(__filename);
    const routes = (load("./pos-operations.routes") as { default: Router })
      .default;
    const app = express();
    app.use(express.json());
    app.use(routes);
    app.use((load("./qpay.routes") as { default: Router }).default);
    app.use((load("./card-payments.routes") as { default: Router }).default);
    app.use((load("./registers.routes") as { default: Router }).default);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const unique = crypto.randomUUID();
      const org = await prisma.organization.create({
        data: { name: "Operations test", slug: unique, taxId: unique },
      });
      const other = await prisma.organization.create({
        data: {
          name: "Other",
          slug: `other-${unique}`,
          taxId: `other-${unique}`,
        },
      });
      const admin = await prisma.user.create({
        data: { email: `ops-${unique}@test.invalid`, role: "ADMIN" },
      });
      const plain = await prisma.user.create({
        data: { email: `plain-${unique}@test.invalid`, role: "USER" },
      });
      const branch = await prisma.branch.create({
        data: { organizationId: org.id, name: "Test", address: "" },
      });
      const register = await prisma.posRegister.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          name: "Till",
          isActive: true,
          activationStatus: "APPROVED",
        },
      });
      const call = (
        method: string,
        path: string,
        body?: unknown,
        user = admin.id,
      ) =>
        fetch(
          `${base}/admin/pos-monitor/organizations/${org.id}/operations${path}`,
          {
            method,
            headers: {
              Authorization: `Bearer ${jwt.sign({ userId: user }, process.env.JWT_SECRET!)}`,
              "Content-Type": "application/json",
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          },
        );
      assert.equal((await call("GET", "", undefined, plain.id)).status, 403);
      const initial = await call("GET", "");
      assert.equal(initial.status, 200);
      assert.equal(initial.headers.get("cache-control"), "no-store");
      const state = await initial.json();
      assert.ok(
        state.features.some(
          (f: { key: string; health: string }) =>
            f.key === "QR_MENU" && f.health === "UNKNOWN",
        ),
      );
      const changed = await call("PATCH", "/features/QR_MENU", {
        enabled: false,
        expectedRevision: state.revision,
      });
      assert.equal(changed.status, 200);
      const disabled = await changed.json();
      assert.equal(
        (
          await call("PATCH", "/features/QR_MENU", {
            enabled: true,
            expectedRevision: state.revision,
          })
        ).status,
        409,
      );
      const reopened = await call("PATCH", "/features/QR_MENU", {
        enabled: true,
        expectedRevision: disabled.revision,
      });
      assert.equal(reopened.status, 200);
      const opened = await reopened.json();
      assert.equal(
        opened.features.find((f: { key: string }) => f.key === "QR_MENU")
          .health,
        "UNKNOWN",
        "audit is not runtime evidence",
      );
      assert.ok(
        opened.logs.some((log: { source: string }) => log.source === "AUDIT"),
      );
      assert.equal(
        await prisma.siteSetting.count({
          where: { key: `qr-menu-enabled-${other.id}` },
        }),
        0,
      );
      assert.equal(
        (
          await call("PATCH", "/features/CARD", {
            enabled: true,
            expectedRevision: opened.revision,
            registerId: "outside-org",
          })
        ).status,
        404,
      );
      const manualCard = await call("PATCH", "/features/CARD", {
        enabled: true,
        expectedRevision: opened.revision,
        registerId: register.id,
      });
      assert.equal(manualCard.status, 200, "card can open without a bank integration");
      const manualRegister = await prisma.posRegister.findUniqueOrThrow({ where: { id: register.id } });
      assert.equal(manualRegister.cardEnabled, true);
      assert.equal(manualRegister.cardProviderType, "MANUAL");
      assert.deepEqual(paymentPreview(manualRegister, {
        ebarimt: false, qr: false, printer: false, kitchen: false, cardProvider: "MANUAL",
      }).desired, { ebarimtEnabled: false, qpayEnabled: false, cardEnabled: true, cardProviderType: "MANUAL" });
      const neighboringTerminal = await prisma.posRegister.create({ data: {
        organizationId: org.id, branchId: branch.id, name: "Other automatic till",
        isActive: true, activationStatus: "APPROVED", cardEnabled: true,
        cardProviderType: "PUSH_ECR", cardTerminalId: `other-terminal-${unique}`,
      } });
      const authHeaders = {
        Authorization: `Bearer ${jwt.sign({ userId: admin.id }, process.env.JWT_SECRET!)}`,
        "Content-Type": "application/json",
      };
      const manualConfig = await fetch(`${base}/pos/register-config?registerId=${register.id}`, { headers: authHeaders });
      assert.equal(manualConfig.status, 200);
      const config = await manualConfig.json();
      assert.equal(config.cardPaymentMode, "MANUAL");
      assert.equal(config.hasOwnCardTerminal, false);
      for (const endpoint of ["authorize", "authorize-v2"]) {
        const response = await fetch(`${base}/pos/payments/card/${endpoint}`, {
          method: "POST", headers: authHeaders,
          body: JSON.stringify({ registerId: register.id, amount: 1500, bridgeUrl: "http://127.0.0.1:1/stale-terminal" }),
        });
        assert.equal(response.status, 201, await response.clone().text());
        const payment = await response.json();
        assert.equal(payment.status, "APPROVED");
        const stored = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id: payment.attemptId } });
        assert.equal((stored.providerPayload as { mode?: string }).mode, "manual-card");
        await prisma.cardPaymentAttempt.delete({ where: { id: stored.id } });
      }
      // Historical manual tills have no provider and cardEnabled=false.
      await prisma.posRegister.update({ where: { id: register.id }, data: {
        cardEnabled: false, cardProviderType: null, cardTerminalId: null, terminalBridgeUrl: null,
      } });
      const legacyConfig = await fetch(`${base}/pos/register-config?registerId=${register.id}`, { headers: authHeaders });
      const legacy = await legacyConfig.json();
      assert.equal(legacy.cardPaymentMode, "MANUAL");
      assert.equal(legacy.hasOwnCardTerminal, false);
      assert.equal(legacy.cardProviderType, null, "manual till must not inherit the neighboring bank terminal");
      for (const endpoint of ["authorize", "authorize-v2"]) {
        const response = await fetch(`${base}/pos/payments/card/${endpoint}`, {
          method: "POST", headers: authHeaders,
          body: JSON.stringify({ registerId: register.id, amount: 1500, bridgeUrl: "http://127.0.0.1:1/stale-terminal" }),
        });
        assert.equal(response.status, 201, await response.clone().text());
        const payment = await response.json();
        assert.equal(payment.status, "APPROVED");
        const saved = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id: payment.attemptId } });
        assert.equal((saved.providerPayload as { mode?: string }).mode, "manual-card");
        await prisma.cardPaymentAttempt.delete({ where: { id: saved.id } });
      }
      const legacyOperations = await (await call("GET", "")).json();
      const legacyFeature = legacyOperations.features.find((feature: { key: string; registerId?: string }) => feature.key === "CARD" && feature.registerId === register.id);
      assert.equal(legacyFeature.enabled, true);
      assert.equal(legacyFeature.health, "MANUAL");
      const closedManual = await call("PATCH", "/features/CARD", { enabled: false, registerId: register.id, expectedRevision: legacyOperations.revision });
      assert.equal(closedManual.status, 200);
      const closedConfig = await prisma.posRegister.findUniqueOrThrow({ where: { id: register.id } });
      assert.equal(closedConfig.cardEnabled, false);
      assert.equal(closedConfig.cardProviderType, "MANUAL");
      const closedPayment = await fetch(`${base}/pos/payments/card/authorize-v2`, { method: "POST", headers: authHeaders, body: JSON.stringify({ registerId: register.id, amount: 1500 }) });
      assert.equal(closedPayment.status, 403);
      await prisma.posRegister.update({ where: { id: register.id }, data: { cardEnabled: true, cardProviderType: "MANUAL" } });
      await prisma.posRegister.delete({ where: { id: neighboringTerminal.id } });
      // Exercise every editable service against persisted configuration, without providers.
      await prisma.posRegister.update({
        where: { id: register.id },
        data: {
          qpayMerchantId: `test-merchant-${unique}`,
          cardProviderType: "PUSH_ECR",
          ebarimtMerchantTin: "12345678901",
          ebarimtPosNo: String(Number.parseInt(unique.slice(0, 8), 16)),
        },
      });
      const incompleteTerminal = await fetch(`${base}/pos/payments/card/authorize-v2`, {
        method: "POST", headers: authHeaders,
        body: JSON.stringify({ registerId: register.id, amount: 1500 }),
      });
      assert.equal(incompleteTerminal.status, 422);
      assert.equal((await incompleteTerminal.json()).code, "CARD_CONFIG_INCOMPLETE");
      const changeFeature = async (key: string, value: boolean) => {
        const current = await (await call("GET", "")).json();
        return call("PATCH", `/features/${key}`, {
          enabled: value,
          expectedRevision: current.revision,
          ...(["CARD", "QR_PAYMENT", "EBARIMT"].includes(key)
            ? { registerId: register.id }
            : {}),
        });
      };
      assert.equal(
        (await changeFeature("EBARIMT", true)).status,
        422,
        "incomplete fiscal settings must not appear enabled",
      );
      await prisma.posRegister.update({
        where: { id: register.id },
        data: {
          ebarimtPosApiUrl: "http://127.0.0.1:7080",
          ebarimtMerchantName: "Fixture only",
        },
      });
      for (const key of operationsFeatures) {
        for (const value of [false, true]) {
          const response = await changeFeature(key, value);
          assert.equal(response.status, 200, `${key} -> ${value}`);
          const persisted = await (await call("GET", "")).json();
          const feature = persisted.features.find(
            (f: { key: string; registerId?: string }) =>
              f.key === key && (!f.registerId || f.registerId === register.id),
          );
          assert.equal(feature?.enabled, value, `${key} persisted -> ${value}`);
        }
      }
      const attendanceControls = await prisma.organization.findUniqueOrThrow({
        where: { id: org.id },
        select: { businessAttendanceManualEnabled: true },
      });
      assert.equal(attendanceControls.businessAttendanceManualEnabled, false);
      const pendingQr = await prisma.qPayInvoice.create({
        data: {
          organizationId: org.id,
          registerId: register.id,
          initiatedById: admin.id,
          amount: 1,
          status: "PENDING",
          qrText: "fixture-only",
          expiresAt: new Date(Date.now() + 60000),
        },
      });
      await prisma.posRegister.update({ where: { id: register.id }, data: { qpayEnabled: false } });
      assert.equal((await changeFeature("QR_PAYMENT", true)).status, 200,
        "pending QR must not prevent reopening the configured payment method");
      assert.equal((await changeFeature("QR_PAYMENT", false)).status, 200, "pending QR does not block switching off new requests");
      assert.equal(
        (await changeFeature("CARD", false)).status,
        200,
        "QR must not lock card settings",
      );
      assert.equal(
        (await changeFeature("EBARIMT", false)).status,
        200,
        "QR must not lock fiscal settings",
      );
      await prisma.qPayInvoice.delete({ where: { id: pendingQr.id } });
      const pendingCard = await prisma.cardPaymentAttempt.create({
        data: {
          organizationId: org.id,
          registerId: register.id,
          initiatedById: admin.id,
          terminalId: "fixture-only",
          amount: 1,
          status: "PENDING",
        },
      });
      assert.equal((await changeFeature("CARD", false)).status, 200, "pending card does not block switching off new requests");
      assert.equal(
        (await changeFeature("QR_PAYMENT", false)).status,
        200,
        "card must not lock QR settings",
      );
      assert.equal((await changeFeature("EBARIMT", false)).status, 200);
      assert.equal(
        (
          await prisma.cardPaymentAttempt.findUniqueOrThrow({
            where: { id: pendingCard.id },
          })
        ).status,
        "PENDING",
      );
      await prisma.cardPaymentAttempt.delete({ where: { id: pendingCard.id } });
      for (const endpoint of ["authorize", "authorize-v2"]) {
        const blocked: Awaited<ReturnType<typeof fetch>> = await fetch(`${base}/pos/payments/card/${endpoint}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${jwt.sign({ userId: admin.id }, process.env.JWT_SECRET!)}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ registerId: register.id, amount: 1 }),
        });
        assert.equal(blocked.status, 403);
        assert.equal((await blocked.json()).code, "CARD_DISABLED");
      }
      assert.equal(
        await prisma.cardPaymentAttempt.count({
          where: { organizationId: org.id },
        }),
        0,
      );
      await prisma.posShift.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          registerId: register.id,
          cashierId: admin.id,
          openingCash: 0,
        },
      });
      assert.equal(
        (
          await call("PATCH", "/features/POS", {
            enabled: false,
            expectedRevision: (await (await call("GET", "")).json()).revision,
          })
        ).status,
        409,
      );
      // Closing retail must not be blocked by an unrelated restaurant shift/payment.
      await prisma.posShift.updateMany({
        where: { organizationId: org.id, mode: "RETAIL", status: "OPEN" },
        data: { status: "CLOSED", closedAt: new Date() },
      });
      const restaurantRegister = await prisma.posRegister.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          name: "Restaurant till",
          mode: "RESTAURANT",
          isActive: true,
          activationStatus: "APPROVED",
        },
      });
      const restaurantShift = await prisma.posShift.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          registerId: restaurantRegister.id,
          mode: "RESTAURANT",
          cashierId: admin.id,
          openingCash: 0,
        },
      });
      await prisma.qPayInvoice.create({
        data: {
          organizationId: org.id,
          registerId: restaurantRegister.id,
          initiatedById: admin.id,
          amount: 1,
          status: "PENDING",
          qrText: "fixture-only",
          expiresAt: new Date(Date.now() + 60000),
        },
      });
      const beforeRetailClose = await (await call("GET", "")).json();
      const retailClosed = await call("PATCH", "/features/POS", {
        enabled: false,
        expectedRevision: beforeRetailClose.revision,
      });
      assert.equal(
        retailClosed.status,
        200,
        "restaurant work must not block retail-only control",
      );
      const scopedState = await retailClosed.json();
      assert.equal(scopedState.shifts[0].mode, "RESTAURANT");
      const restaurantBlocked = await call("PATCH", "/features/RESTAURANT", {
        enabled: false,
        expectedRevision: scopedState.revision,
      });
      assert.equal(restaurantBlocked.status, 409);
      assert.equal(
        (await restaurantBlocked.json()).code,
        "OPEN_SHIFT_BLOCKS_DISABLE",
      );
      await prisma.qPayInvoice.deleteMany({
        where: { registerId: restaurantRegister.id },
      });
      const order = await prisma.restaurantTicket.create({
        data: {
          ticketNo: `order-${unique}`,
          organizationId: org.id,
          branchId: branch.id,
          shiftId: restaurantShift.id,
          openedById: admin.id,
        },
      });
      const kitchenTicket = await prisma.kitchenTicket.create({
        data: {
          kitchenTicketNo: `kitchen-${unique}`,
          organizationId: org.id,
          branchId: branch.id,
          restaurantTicketId: order.id,
          sentById: admin.id,
          status: "NEW",
        },
      });
      const beforeKitchenClose = await (await call("GET", "")).json();
      const kitchenClosed = await call("PATCH", "/features/KITCHEN_DISPLAY", {
        enabled: false,
        expectedRevision: beforeKitchenClose.revision,
      });
      assert.equal(
        kitchenClosed.status,
        200,
        "display can close without cancelling unfinished orders",
      );
      const kitchenClosedState = await kitchenClosed.json();
      assert.equal(
        kitchenClosedState.features.find(
          (feature: { key: string }) => feature.key === "KITCHEN_DISPLAY",
        ).enabled,
        false,
      );
      const kitchenReopened = await call("PATCH", "/features/KITCHEN_DISPLAY", {
        enabled: true,
        expectedRevision: kitchenClosedState.revision,
      });
      assert.equal(kitchenReopened.status, 200);
      assert.equal(
        (
          await prisma.kitchenTicket.findUniqueOrThrow({
            where: { id: kitchenTicket.id },
          })
        ).status,
        "NEW",
      );
      assert.equal(
        (
          await prisma.restaurantTicket.findUniqueOrThrow({
            where: { id: order.id },
          })
        ).status,
        "OPEN",
      );
      await prisma.organization.update({
        where: { id: org.id },
        data: { qpayEnabled: true, qpayMerchantId: `must-not-call-${unique}` },
      });
      for (const registerId of [register.id, `local-ops-${unique}`]) {
        if (registerId !== register.id)
          await prisma.posRegister.create({
            data: {
              id: registerId,
              organizationId: org.id,
              branchId: branch.id,
              name: "Disabled local",
              activationStatus: "APPROVED",
              isActive: true,
              qpayEnabled: false,
            },
          });
        const overrideKey = registerQrOverrideKey(registerId);
        await prisma.siteSetting.upsert({ where: { key: overrideKey }, create: { key: overrideKey, value: "false" }, update: { value: "false" } });
        const blocked: Awaited<ReturnType<typeof fetch>> = await fetch(
          `${base}/pos/payments/qpay/invoice`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${jwt.sign({ userId: admin.id }, process.env.JWT_SECRET!)}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              organizationId: org.id,
              registerId,
              amount: 1,
            }),
          },
        );
        assert.equal(blocked.status, 403);
        assert.equal((await blocked.json()).code, "QR_PAYMENT_DISABLED");
      }
      assert.equal(
        await prisma.qPayInvoice.count({ where: { organizationId: org.id } }),
        0,
      );
      const oldPaid = await prisma.cardPaymentAttempt.create({
        data: {
          organizationId: org.id,
          registerId: register.id,
          initiatedById: admin.id,
          terminalId: "test-only",
          amount: 1,
          status: "APPROVED",
          createdAt: new Date(Date.now() - 30 * 86400000),
        },
      });
      const reviewState = await (await call("GET", "")).json();
      assert.ok(
        reviewState.logs.some(
          (log: { correlationId?: string; code: string }) =>
            log.correlationId === oldPaid.id &&
            log.code === "CARD_APPROVED_SALE_MISSING",
        ),
      );
      const cardFeature = reviewState.features.find(
        (feature: { key: string; registerId?: string }) =>
          feature.key === "CARD" && feature.registerId === register.id,
      );
      assert.equal(cardFeature.health, "ATTENTION");
      assert.equal(cardFeature.source, "TRANSACTION");
      await prisma.posServiceEvent.create({
        data: {
          organizationId: org.id,
          service: "QR_MENU",
          severity: "ERROR",
          code: "HTTP_500",
          message: "Үйлчилгээний хүсэлт амжилтгүй",
          correlationId: unique,
          windowKey: unique,
        },
      });
      const errorState = await (await call("GET", "")).json();
      assert.equal(
        errorState.features.find((f: { key: string }) => f.key === "QR_MENU")
          .health,
        "ERROR",
      );
      assert.ok(
        errorState.logs.some(
          (l: { code: string; correlationId: string }) =>
            l.code === "HTTP_500" && l.correlationId === unique,
        ),
      );
      assert.equal(
        await prisma.posSale.count({ where: { organizationId: org.id } }),
        0,
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await prisma.$disconnect();
    }
  },
);
