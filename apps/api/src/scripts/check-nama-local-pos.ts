import "../config/env";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { setupNamaLocalPos, NAMA_LOCAL_REGISTER } from "./setup-nama-local-pos";
const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {};
async function main() {
  const fixture = await setupNamaLocalPos();
  const actor = await prisma.user.findFirst({
    where: { role: "ADMIN", isActive: true, deletedAt: null },
    select: { id: true, role: true },
  });
  if (!actor) throw new Error("Local active admin needed");
  const token = jwt.sign(
    { userId: actor.id, role: actor.role },
    process.env.JWT_SECRET || "dev-secret-change-me",
    { expiresIn: "10m" },
  );
  async function api(
    path: string,
    body?: Record<string, unknown>,
    method = body ? "POST" : "GET",
    key = crypto.randomUUID(),
    expected = 200,
  ) {
    const response = await fetch(`http://localhost:4000/api${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data: unknown = await response.json();
    assert.equal(
      response.status,
      expected,
      `${method} ${path}: ${JSON.stringify(data)}`,
    );
    return record(data);
  }
  const base = `/admin/partners/${fixture.organizationId}/pos-setup`;
  const context = await api(`${base}/context`);
  assert.equal(record(context.organization).name, "nama");
  const sessions = await prisma.posSetupSession.findMany({
    where: {
      registerId: NAMA_LOCAL_REGISTER,
      status: { notIn: ["CANCELLED", "READY"] },
    },
    orderBy: { createdAt: "desc" },
  });
  let session: Record<string, unknown>;
  if (sessions[0])
    session = record((await api(`${base}/sessions/${sessions[0].id}`)).session);
  else
    session = record(
      (
        await api(
          `${base}/sessions`,
          { mode: "RETAIL", registerId: NAMA_LOCAL_REGISTER },
          "POST",
          crypto.randomUUID(),
          201,
        )
      ).session,
    );
  const sid = String(session.id);
  async function save(step: string, input: Record<string, unknown>) {
    const result = await api(
      `${base}/sessions/${sid}`,
      {
        expectedRevision: session.revision,
        operationId: crypto.randomUUID(),
        step,
        input,
      },
      "PATCH",
    );
    session = record(result.session);
    return result;
  }
  await save("BUSINESS", { mode: "RETAIL" });
  await save("SERVICES", {
    ebarimt: false,
    cardProvider: null,
    qr: true,
    printer: false,
    kitchen: false,
  });
  await save("SALES_PREPARATION", { takeawayOnly: false });
  const snapshot = await api(`${base}/sessions/${sid}`);
  assert.equal(record(snapshot.readiness).ready, false);
  // Simulated invoice only: no checkout, sale, tax issuance or provider credential changes.
  const key = crypto.randomUUID();
  const invoiceBody = {
    registerId: NAMA_LOCAL_REGISTER,
    organizationId: fixture.organizationId,
    amount: 1,
    requestId: key,
  };
  const before = await prisma.posSale.count({
    where: { registerId: NAMA_LOCAL_REGISTER },
  });
  const invoice = await api("/pos/payments/qpay/invoice", invoiceBody);
  assert.equal(
    invoice.simulated,
    true,
    `invoice not simulated: ${JSON.stringify(invoice)}`,
  );
  assert.equal(invoice.status, "PAID");
  const retry = await api("/pos/payments/qpay/invoice", invoiceBody);
  assert.equal(retry.invoiceId, invoice.invoiceId);
  assert.equal(
    retry.simulated,
    true,
    `retry not simulated: ${JSON.stringify(retry)}`,
  );
  const status = await api(`/pos/payments/qpay/status/${invoice.invoiceId}`);
  assert.equal(status.status, "PAID");
  assert.equal(
    await prisma.posSale.count({ where: { registerId: NAMA_LOCAL_REGISTER } }),
    before,
  );
  const conflict = await api(
    `${base}/sessions/${sid}`,
    {
      expectedRevision: 0,
      operationId: crypto.randomUUID(),
      step: "SALES_PREPARATION",
      input: { takeawayOnly: false },
    },
    "PATCH",
    crypto.randomUUID(),
    409,
  );
  assert.equal(conflict.code, "SESSION_REVISION_CONFLICT");
  await api(
    `${base}/sessions/${sid}/finalize`,
    { expectedRevision: session.revision, operationId: crypto.randomUUID() },
    "POST",
    crypto.randomUUID(),
    409,
  );
  const monitor = await api(
    `/admin/pos-monitor/registers?organizationId=${fixture.organizationId}`,
  );
  assert.ok(Array.isArray(monitor.rows));
  console.log(
    JSON.stringify(
      {
        organizationId: fixture.organizationId,
        registerId: NAMA_LOCAL_REGISTER,
        sessionId: sid,
        invoiceId: invoice.invoiceId,
        simulated: true,
        checks: [
          "context",
          "resumable session",
          "services",
          "server preparation",
          "QR simulated paid",
          "retry same invoice",
          "status paid",
          "no sale created",
          "stale revision rejected",
          "finalize blocked without device",
          "monitor",
        ],
      },
      null,
      2,
    ),
  );
}
main()
  .finally(() => prisma.$disconnect())
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Local test failed");
    process.exitCode = 1;
  });
