import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { prisma } from "@mgl/database";
const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled =
  process.env.POS_SETUP_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_pos_setup_test_");
test(
  "neutral device generation, signed telemetry, recovery and payment fields are isolated",
  { skip: !enabled },
  async () => {
    process.env.POS_ONBOARDING_ENABLED = "true";
    process.env.POS_DEVICE_ROOT_KEY =
      "local-integration-only-device-root-key-32-plus";
    const load = createRequire(__filename);
    const device = load("./pos-device") as typeof import("./pos-device");
    const id = crypto.randomUUID();
    const org = await prisma.organization.create({
      data: {
        name: "Device test",
        slug: `device-${id}`,
        taxId: `device-${id}`,
      },
    });
    const actor = await prisma.user.create({
      data: { email: `device-${id}@test.invalid`, role: "ADMIN" },
    });
    const branch = await prisma.branch.create({
      data: { organizationId: org.id, name: "Test", address: "" },
    });
    for (const mode of ["RETAIL", "RESTAURANT"] as const) {
      const reg = await prisma.posRegister.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          name: mode,
          mode,
          isActive: true,
          activationStatus: "APPROVED",
          cardEnabled: true,
          cardProviderType: "MINU_AGENT",
          cardTerminalId: `terminal-${mode}-${id}`,
        },
      });
      const paymentBefore = {
        cardEnabled: reg.cardEnabled,
        cardProviderType: reg.cardProviderType,
        cardTerminalId: reg.cardTerminalId,
        terminalBridgeUrl: reg.terminalBridgeUrl,
      };
      const code = await device.issuePosDeviceCode(reg.id, actor.id);
      const enrolled = await device.enrollPosDevice({
        code: code.code,
        deviceId: `test-device-${crypto.randomUUID()}`,
        softwareVersion: "1.0.0-test",
      });
      await assert.rejects(() =>
        device.enrollPosDevice({
          code: code.code,
          deviceId: enrolled.deviceId,
          softwareVersion: "1.0.0-test",
        }),
      );
      const after = await prisma.posRegister.findUniqueOrThrow({
        where: { id: reg.id },
      });
      assert.deepEqual(
        {
          cardEnabled: after.cardEnabled,
          cardProviderType: after.cardProviderType,
          cardTerminalId: after.cardTerminalId,
          terminalBridgeUrl: after.terminalBridgeUrl,
        },
        paymentBefore,
      );
      const make = (
        sequence: number,
        observedAt = new Date().toISOString(),
      ) => ({
        schemaVersion: 1,
        reportId: crypto.randomUUID(),
        sequence,
        enrollmentId: enrolled.enrollmentId,
        enrollmentGeneration: enrolled.generation,
        deviceId: enrolled.deviceId,
        observedAt,
        softwareVersion: "1.0.0-test",
        configurationFingerprint:
          enrolled.desiredConfig.configurationFingerprint,
        checks: [{ kind: "DEVICE_HEALTH", result: "PASS" }],
      });
      const send = (
        report: ReturnType<typeof make>,
        secret = enrolled.secret,
      ) => {
        const body = JSON.stringify(report);
        return device.recordPosDeviceReport(
          body,
          crypto.createHmac("sha256", secret).update(body).digest("hex"),
        );
      };
      await assert.rejects(() => send(make(1), "wrong-key"));
      await send(make(1));
      await assert.rejects(
        () => send(make(1)),
        (e: unknown) =>
          e instanceof device.PosDeviceError && e.code === "REPORT_REPLAY",
      );
      await assert.rejects(
        () => send(make(2, new Date(Date.now() - 300_000).toISOString())),
        (e: unknown) =>
          e instanceof device.PosDeviceError && e.code === "CLOCK_SKEW",
      );
      await send(make(2));
      await send(make(3));
      const recovered = await prisma.posDeviceIssue.findMany({
        where: { enrollmentId: enrolled.enrollmentId },
      });
      assert.equal(
        recovered.find((i) => i.code === "CLOCK_SKEW")?.status,
        "RESOLVED",
      );
      const state = await device.getDeviceSetupState(reg.id);
      assert.equal(state.device?.status, "HEALTHY");
      assert.equal(
        state.evidence.some((e) => e.kind === "STARTUP_VERIFIED"),
        false,
      );
      await device.revokePosDevice(reg.id, actor.id);
      await assert.rejects(
        () => send(make(4)),
        (e: unknown) =>
          e instanceof device.PosDeviceError && e.code === "BAD_SIGNATURE",
      );
      const newCode = await device.issuePosDeviceCode(reg.id, actor.id);
      const replacement = await device.enrollPosDevice({
        code: newCode.code,
        deviceId: enrolled.deviceId,
        softwareVersion: "1.0.0-test",
      });
      assert.ok(replacement.generation > enrolled.generation);
      assert.equal(
        (await device.getDeviceSetupState(reg.id)).evidence.length,
        0,
      );
      await assert.rejects(
        () => send(make(5)),
        (e: unknown) =>
          e instanceof device.PosDeviceError && e.code === "BAD_SIGNATURE",
      );
    }
  },
);
