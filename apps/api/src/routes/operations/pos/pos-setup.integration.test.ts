import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express, { type Router as ExpressRouter } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";

// Runs only against a disposable local database named mgl_pos_setup_test_*.
const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled =
  process.env.POS_SETUP_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_pos_setup_test_");

type Session = {
  id: string;
  revision: number;
  status: string;
  registerId: string | null;
  branchId: string | null;
  steps: Record<string, string>;
  currentStep: string;
};
type Result = {
  session: Session;
  idempotentReplay: boolean;
  registerId?: string;
  branchId?: string;
};

test(
  "POS setup sessions: org binding, CAS, idempotency, no payment side effects",
  { skip: !enabled },
  async (t) => {
    const root = "pos-setup-test-root-authentication-key-only-xx";
    process.env.JWT_SECRET = root;
    process.env.POS_ONBOARDING_ENABLED = "true";
    const load = createRequire(__filename);
    const routes = (load("./pos-setup.routes") as { default: ExpressRouter })
      .default;
    const app = express();
    app.use(express.json());
    app.use(routes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const unique = crypto.randomUUID();
      const mkOrg = (name: string) =>
        prisma.organization.create({
          data: {
            name,
            slug: `${name}-${unique}`,
            taxId: `${name}-${unique}`,
            status: "ACTIVE",
          },
        });
      const orgA = await mkOrg("setup-a");
      const orgB = await mkOrg("setup-b");
      const admin = await prisma.user.create({
        data: { email: `admin-${unique}@setup.invalid`, role: "ADMIN" },
      });
      const plain = await prisma.user.create({
        data: { email: `user-${unique}@setup.invalid`, role: "USER" },
      });
      const branchB = await prisma.branch.create({
        data: { organizationId: orgB.id, name: "B", address: "x" },
      });
      const registerB = await prisma.posRegister.create({
        data: {
          organizationId: orgB.id,
          branchId: branchB.id,
          name: "B till",
          isActive: true,
          activationStatus: "APPROVED",
        },
      });
      const branchA = await prisma.branch.create({
        data: { organizationId: orgA.id, name: "Existing", address: "x" },
      });
      const pendingA = await prisma.posRegister.create({
        data: {
          organizationId: orgA.id,
          branchId: branchA.id,
          name: "Self claimed",
          isActive: false,
          activationStatus: "PENDING",
        },
      });
      const minuA = await prisma.posRegister.create({
        data: {
          organizationId: orgA.id,
          branchId: branchA.id,
          name: "Minu till",
          isActive: true,
          activationStatus: "APPROVED",
          cardEnabled: true,
          cardProviderType: "MINU_AGENT",
          cardTerminalId: `T-${unique}`,
        },
      });

      const token = (userId: string) => jwt.sign({ userId }, root);
      const call = async (
        method: string,
        path: string,
        body?: unknown,
        opts: { key?: string; user?: string } = {},
      ) => {
        const response = await fetch(`${base}/admin/partners/${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token(opts.user ?? admin.id)}`,
            "Content-Type": "application/json",
            ...(opts.key ? { "Idempotency-Key": opts.key } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return {
          status: response.status,
          body: (await response.json()) as Result & { code?: string },
        };
      };
      const A = `${orgA.id}/pos-setup/sessions`;
      let session!: Session;

      await t.test("non-admin is refused", async () => {
        const r = await call("GET", A, undefined, { user: plain.id });
        assert.equal(r.status, 403);
      });

      await t.test(
        "create requires an idempotency key; retry with the same key replays",
        async () => {
          assert.equal((await call("POST", A, { mode: "RETAIL" })).status, 400);
          const key = crypto.randomUUID();
          const first = await call("POST", A, { mode: "RETAIL" }, { key });
          assert.equal(first.status, 201);
          const again = await call("POST", A, { mode: "RETAIL" }, { key });
          assert.equal(again.status, 200);
          assert.equal(again.body.idempotentReplay, true);
          assert.equal(again.body.session.id, first.body.session.id);
          const reused = await call("POST", A, { mode: "RESTAURANT" }, { key });
          assert.equal(reused.status, 422);
          assert.equal(reused.body.code, "IDEMPOTENCY_KEY_REUSED");
          session = first.body.session;
          assert.equal(session.status, "DRAFT");
          assert.equal(session.revision, 0);
        },
      );

      await t.test(
        "cross-organization access is 404 and changes nothing",
        async () => {
          const read = await call(
            "GET",
            `${orgB.id}/pos-setup/sessions/${session.id}`,
          );
          assert.equal(read.status, 404);
          const sel = await call(
            "POST",
            `${A}/${session.id}/register`,
            { expectedRevision: session.revision, registerId: registerB.id },
            { key: crypto.randomUUID() },
          );
          assert.equal(sel.status, 409); // BUSINESS not done yet → STEP_ORDER first
          const created = await call(
            "POST",
            `${orgA.id}/pos-setup/sessions`,
            { mode: "RETAIL", registerId: registerB.id },
            { key: crypto.randomUUID() },
          );
          assert.equal(created.status, 404);
        },
      );

      await t.test(
        "BUSINESS step: CAS conflict for stale revision",
        async () => {
          const ok = await call("PATCH", `${A}/${session.id}/steps/BUSINESS`, {
            expectedRevision: 0,
            input: {
              mode: "RETAIL",
              services: { ebarimt: true, cardProvider: "MINU_AGENT" },
            },
          });
          assert.equal(ok.status, 200, JSON.stringify(ok.body));
          assert.equal(ok.body.session.revision, 1);
          assert.equal(ok.body.session.status, "IN_PROGRESS");
          assert.equal(ok.body.session.steps.BUSINESS, "COMPLETED");
          const stale = await call(
            "PATCH",
            `${A}/${session.id}/steps/BUSINESS`,
            {
              expectedRevision: 0,
              input: { mode: "RETAIL" },
            },
          );
          assert.equal(stale.status, 409);
          assert.equal(stale.body.code, "SESSION_REVISION_CONFLICT");
          session = ok.body.session;
        },
      );

      await t.test(
        "branch from another org is 404; create branch exactly once on retry",
        async () => {
          const foreign = await call(
            "POST",
            `${A}/${session.id}/branch`,
            { expectedRevision: session.revision, branchId: branchB.id },
            { key: crypto.randomUUID() },
          );
          assert.equal(foreign.status, 404);
          const key = crypto.randomUUID();
          const body = {
            expectedRevision: session.revision,
            name: "Wizard branch",
            address: "UB",
          };
          const [one, two] = await Promise.all([
            call("POST", `${A}/${session.id}/branch`, body, { key }),
            call("POST", `${A}/${session.id}/branch`, body, { key }),
          ]);
          assert.deepEqual([one.status, two.status], [200, 200]);
          assert.equal(one.body.branchId, two.body.branchId);
          assert.equal(
            [one, two].filter((r) => r.body.idempotentReplay).length,
            1,
          );
          const count = await prisma.branch.count({
            where: { organizationId: orgA.id, name: "Wizard branch" },
          });
          assert.equal(count, 1);
          session = (one.body.idempotentReplay ? two : one).body.session;
        },
      );

      await t.test(
        "PENDING register is never approved implicitly",
        async () => {
          const r = await call(
            "POST",
            `${A}/${session.id}/register`,
            { expectedRevision: session.revision, registerId: pendingA.id },
            { key: crypto.randomUUID() },
          );
          assert.equal(r.status, 409);
          assert.equal(r.body.code, "REGISTER_PENDING_APPROVAL");
          const after = await prisma.posRegister.findUniqueOrThrow({
            where: { id: pendingA.id },
          });
          assert.equal(after.activationStatus, "PENDING");
        },
      );

      await t.test(
        "create register once; payment fields stay disabled",
        async () => {
          const key = crypto.randomUUID();
          const body = {
            expectedRevision: session.revision,
            name: "Wizard till",
          };
          const first = await call(
            "POST",
            `${A}/${session.id}/register`,
            body,
            { key },
          );
          assert.equal(first.status, 200, JSON.stringify(first.body));
          const retry = await call(
            "POST",
            `${A}/${session.id}/register`,
            body,
            { key },
          );
          assert.equal(retry.body.idempotentReplay, true);
          assert.equal(retry.body.registerId, first.body.registerId);
          const register = await prisma.posRegister.findUniqueOrThrow({
            where: { id: first.body.registerId! },
          });
          assert.equal(register.cardEnabled, false);
          assert.equal(register.cardProviderType, null);
          assert.equal(register.terminalBridgeUrl, null);
          assert.equal(register.qpayEnabled, false);
          assert.equal(register.ebarimtEnabled, false);
          assert.equal(register.organizationId, orgA.id);
          assert.equal(first.body.session.steps.REGISTER, "COMPLETED");
          session = first.body.session;
        },
      );

      await t.test(
        "context lists only this org; installer has no dead link",
        async () => {
          const r = await fetch(
            `${base}/admin/partners/${orgA.id}/pos-setup/context`,
            {
              headers: { Authorization: `Bearer ${token(admin.id)}` },
            },
          );
          const body = (await r.json()) as {
            organization: { id: string };
            registers: { id: string }[];
            installer: { available: boolean; url: string | null };
          };
          assert.equal(r.status, 200);
          assert.equal(body.organization.id, orgA.id);
          assert.ok(!body.registers.some((reg) => reg.id === registerB.id));
          assert.equal(body.installer.available, false);
          assert.equal(body.installer.url, null);
        },
      );

      await t.test(
        "SERVICES via generic PATCH records intent only; register payment fields untouched",
        async () => {
          const r = await call("PATCH", `${A}/${session.id}`, {
            expectedRevision: session.revision,
            operationId: crypto.randomUUID(),
            step: "SERVICES",
            input: {
              ebarimt: false,
              cardProvider: "ANDROID_PGW",
              qr: true,
              printer: false,
              kitchen: false,
            },
          });
          assert.equal(r.status, 200, JSON.stringify(r.body));
          assert.equal(r.body.session.steps.SERVICES, "COMPLETED");
          const register = await prisma.posRegister.findUniqueOrThrow({
            where: { id: session.registerId! },
          });
          assert.equal(register.cardEnabled, false);
          assert.equal(register.cardProviderType, null);
          assert.equal(register.qpayEnabled, false);
          assert.equal(register.terminalBridgeUrl, null);
          session = r.body.session;
        },
      );

      await t.test(
        "payment flags change only after explicit matching diff confirmation",
        async () => {
          const previewResponse = await call("GET", `${A}/${session.id}`);
          const preview = (
            previewResponse.body as unknown as {
              paymentPreview: { diffHash: string; changes: unknown[] };
            }
          ).paymentPreview;
          assert.ok(preview.changes.length > 0);
          const bad = await call(
            "POST",
            `${A}/${session.id}/payment-config/confirm`,
            {
              expectedRevision: session.revision,
              operationId: crypto.randomUUID(),
              diffHash: "changed",
            },
          );
          assert.equal(bad.status, 409);
          assert.equal(bad.body.code, "DIFF_CHANGED");
          const key = crypto.randomUUID();
          const confirmed = await call(
            "POST",
            `${A}/${session.id}/payment-config/confirm`,
            {
              expectedRevision: session.revision,
              operationId: key,
              diffHash: preview.diffHash,
            },
          );
          assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
          session = confirmed.body.session;
          const register = await prisma.posRegister.findUniqueOrThrow({
            where: { id: session.registerId! },
          });
          assert.equal(register.cardEnabled, true);
          assert.equal(register.qpayEnabled, true);
          assert.equal(register.cardProviderType, "ANDROID_PGW");
          assert.equal(register.cardTerminalId, null);
          assert.equal(register.terminalBridgeUrl, null);
          const retry = await call(
            "POST",
            `${A}/${session.id}/payment-config/confirm`,
            {
              expectedRevision: session.revision,
              operationId: key,
              diffHash: preview.diffHash,
            },
          );
          assert.equal(retry.status, 200);
          assert.equal(retry.body.idempotentReplay, true);
          assert.equal(retry.body.session.revision, session.revision);
        },
      );

      await t.test(
        "finalize refuses without device evidence; step flags are not trusted",
        async () => {
          const r = await call("POST", `${A}/${session.id}/finalize`, {
            expectedRevision: session.revision,
            operationId: crypto.randomUUID(),
          });
          assert.equal(r.status, 409);
          assert.equal(r.body.code, "NOT_READY");
          const blockers = (r.body as unknown as { blockers: string[] })
            .blockers;
          assert.ok(blockers.includes("DEVICE_HEALTH"));
          assert.ok(blockers.includes("PAYMENT_CONFIGURATION"));
          const view = await call("GET", `${A}/${session.id}`);
          assert.equal(view.body.session.status, "IN_PROGRESS");
          assert.equal(view.body.session.revision, session.revision);
        },
      );

      await t.test("only one unfinished session per register", async () => {
        const dup = await call(
          "POST",
          A,
          { mode: "RETAIL", registerId: session.registerId },
          { key: crypto.randomUUID() },
        );
        assert.equal(dup.status, 409);
        assert.equal(dup.body.code, "ACTIVE_SESSION_EXISTS");
      });

      await t.test(
        "selecting an existing provider register changes none of its payment fields",
        async () => {
          const other = await call(
            "POST",
            A,
            { mode: "RETAIL", registerId: minuA.id },
            { key: crypto.randomUUID() },
          );
          assert.equal(other.status, 201, JSON.stringify(other.body));
          const after = await prisma.posRegister.findUniqueOrThrow({
            where: { id: minuA.id },
          });
          assert.equal(after.cardProviderType, "MINU_AGENT");
          assert.equal(after.cardTerminalId, `T-${unique}`);
          assert.equal(after.cardEnabled, true);
        },
      );

      await t.test(
        "cancel closes the session but deletes nothing and frees the register",
        async () => {
          const r = await call("POST", `${A}/${session.id}/cancel`, {
            expectedRevision: session.revision,
            reason: "test",
          });
          assert.equal(r.status, 200);
          assert.equal(r.body.session.status, "CANCELLED");
          assert.ok(
            await prisma.posRegister.findUnique({
              where: { id: session.registerId! },
            }),
          );
          assert.ok(
            await prisma.branch.findUnique({
              where: { id: session.branchId! },
            }),
          );
          const edit = await call(
            "PATCH",
            `${A}/${session.id}/steps/BUSINESS`,
            {
              expectedRevision: r.body.session.revision,
              input: { mode: "RETAIL" },
            },
          );
          assert.equal(edit.status, 409);
          assert.equal(edit.body.code, "SESSION_CLOSED");
          const reopen = await call(
            "POST",
            A,
            { mode: "RETAIL", registerId: session.registerId },
            { key: crypto.randomUUID() },
          );
          assert.equal(reopen.status, 201);
        },
      );

      await t.test(
        "existing QR connection seeds new setups and recovers untouched drafts without changing payment flags",
        async () => {
          const organization = await mkOrg("connected-qr");
          await prisma.organization.update({
            where: { id: organization.id },
            data: { qpayEnabled: true, qpayMerchantId: `qr-${unique}` },
          });
          const path = `${organization.id}/pos-setup/sessions`;
          const created = await call(
            "POST",
            path,
            { mode: "RETAIL" },
            { key: crypto.randomUUID() },
          );
          assert.equal(created.status, 201);
          const seeded = await prisma.posSetupSession.findUniqueOrThrow({
            where: { id: created.body.session.id },
          });
          assert.equal((seeded.services as { qr: boolean }).qr, true);
          // Model an untouched draft created by the previous release.
          await prisma.posSetupSession.update({
            where: { id: seeded.id },
            data: {
              services: {
                qr: false,
                ebarimt: false,
                cardProvider: null,
                printer: false,
                kitchen: false,
              },
            },
          });
          const response = await call("GET", `${path}/${seeded.id}`);
          assert.equal(response.status, 200);
          const view = response.body as unknown as {
            suggestedServices?: { qr: boolean };
            currentPayments: { qr: { connected: boolean; scope: string } };
          };
          assert.equal(view.currentPayments.qr.connected, true);
          assert.equal(view.currentPayments.qr.scope, "ORGANIZATION");
          assert.equal(view.suggestedServices?.qr, true);
          assert.equal(
            (
              await prisma.organization.findUniqueOrThrow({
                where: { id: organization.id },
              })
            ).qpayEnabled,
            true,
          );
          await prisma.posSetupSession.update({
            where: { id: seeded.id },
            data: {
              steps: {
                ...(seeded.steps as Record<string, string>),
                SERVICES: "COMPLETED",
              },
            },
          });
          const saved = await call("GET", `${path}/${seeded.id}`);
          assert.equal(
            (saved.body as unknown as { suggestedServices?: unknown })
              .suggestedServices,
            undefined,
            "explicitly saved off choices must be retained",
          );
        },
      );

      await t.test(
        "audit rows carry organization and session, never secrets",
        async () => {
          const rows = await prisma.auditLog.findMany({
            where: { userId: admin.id },
          });
          const setup = rows.filter((row) =>
            String((row.meta as { operation?: string })?.operation).startsWith(
              "POS_SETUP_",
            ),
          );
          assert.ok(setup.length >= 5);
          for (const row of setup) {
            const meta = row.meta as Record<string, unknown>;
            assert.equal(typeof meta.organizationId, "string");
            assert.equal(typeof meta.sessionId, "string");
            assert.ok(!/secret|password|code"/i.test(JSON.stringify(meta)));
          }
        },
      );
    } finally {
      server.close();
      await prisma.$disconnect();
    }
  },
);
