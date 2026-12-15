import crypto from "node:crypto";
import { prisma, type Prisma } from "@mgl/database";
import type { PosRegister } from "@prisma/client";
import type {
  PosDeviceEnrollment as Enrollment,
  PosSetupEvidence,
} from "@mgl/types";
import { assertPosConfigurationCanChange, lockBridgeRegister } from "./pos-bridge-keys";

export class PosDeviceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message = code,
  ) {
    super(message);
  }
}
export function assertPosOnboardingEnabled() {
  if (
    process.env.POS_ONBOARDING_ENABLED !== "true" &&
    process.env.MGL_LOCAL_DEV !== "true"
  )
    throw new PosDeviceError(503, "POS_ONBOARDING_DISABLED");
}
function rootKey() {
  const value = process.env.POS_DEVICE_ROOT_KEY;
  if (!value || value.length < 32)
    throw new PosDeviceError(503, "DEVICE_KEY_NOT_CONFIGURED");
  return value;
}
const hash = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");
const secretFor = (id: string, generation: number, salt: string) =>
  crypto
    .createHmac("sha256", rootKey())
    .update(`${id}:${generation}:${salt}`)
    .digest("hex");
const codeHash = (value: string) =>
  hash(value.replace(/-/g, "").trim().toUpperCase());
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const steps = (value: Prisma.JsonValue) => object(value);
export async function getPosDeviceDesiredConfig(register: PosRegister) {
  const session = await prisma.posSetupSession.findFirst({
    where: { registerId: register.id, status: { not: "CANCELLED" } },
    orderBy: { updatedAt: "desc" },
  });
  const printerRequired = steps(session?.services ?? null).printer === true;
  const config = {
    ebarimtEnabled: register.ebarimtEnabled,
    posApiUrl: register.ebarimtPosApiUrl || "http://localhost:7080",
    expectedPosNo: register.ebarimtPosNo,
    expectedMerchantTin: register.ebarimtMerchantTin,
    printerRequired,
  };
  return {
    ...config,
    configurationFingerprint: hash(
      JSON.stringify({
        registerId: register.id,
        mode: register.mode,
        cardProvider: register.cardProviderType,
        qr: register.qpayEnabled,
        ...config,
      }),
    ),
  };
}
export async function lockPosDeviceRegister(
  tx: Prisma.TransactionClient,
  registerId: string,
) {
  await lockBridgeRegister(tx, registerId);
  // Existing settings routes also update this row. Row locking keeps finalization
  // and enrollment consistent even when a caller does not take the advisory lock.
  await tx.$queryRaw`SELECT "id" FROM "PosRegister" WHERE "id" = ${registerId} FOR UPDATE`;
}
async function registerFor(tx: Prisma.TransactionClient, registerId: string) {
  const register = await tx.posRegister.findUnique({
    where: { id: registerId },
  });
  if (!register || register.deletedAt)
    throw new PosDeviceError(404, "REGISTER_NOT_FOUND");
  if (!register.isActive || register.activationStatus !== "APPROVED")
    throw new PosDeviceError(409, "REGISTER_PENDING_APPROVAL");
  return register;
}
export async function issuePosDeviceCode(
  registerId: string,
  actorId: string,
  transaction?: Prisma.TransactionClient,
) {
  assertPosOnboardingEnabled();
  rootKey();
  const code = crypto
    .randomBytes(10)
    .toString("hex")
    .toUpperCase()
    .match(/.{5}/g)!
    .join("-");
  const expiresAt = new Date(Date.now() + 600_000);
  const apply = async (tx: Prisma.TransactionClient) => {
    await lockPosDeviceRegister(tx, registerId);
    const register = await registerFor(tx, registerId);
    await assertPosConfigurationCanChange(tx, register);
    const existing = await tx.posDeviceEnrollment.findUnique({
      where: { registerId },
    });
    if (existing?.status === "ACTIVE")
      throw new PosDeviceError(
        409,
        "DEVICE_ALREADY_ENROLLED",
        "Холбогдсон төхөөрөмжийг эхлээд салгана уу",
      );
    if (existing)
      await tx.posDeviceIssue.updateMany({
        where: { enrollmentId: existing.id, status: "OPEN" },
        data: { status: "RESOLVED", resolvedAt: new Date(), healthyCount: 0 },
      });
    await tx.posDeviceEnrollment.upsert({
      where: { registerId },
      create: {
        organizationId: register.organizationId,
        registerId,
        codeHash: codeHash(code),
        codeExpiresAt: expiresAt,
      },
      update: {
        status: "PENDING",
        generation: { increment: 1 },
        codeHash: codeHash(code),
        codeExpiresAt: expiresAt,
        credentialSalt: null,
        deviceId: null,
        lastSeenAt: null,
        lastSequence: 0,
        revokedAt: null,
      },
    });
    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "POS_REGISTER_UPDATED",
        meta: {
          organizationId: register.organizationId,
          registerId,
          operation: "DEVICE_CODE_ISSUED",
        },
      },
    });
  };
  if (transaction) await apply(transaction);
  else await prisma.$transaction(apply);
  return { code, expiresAt: expiresAt.toISOString() };
}
export async function revokePosDevice(registerId: string, actorId: string) {
  assertPosOnboardingEnabled();
  await prisma.$transaction(async (tx) => {
    await lockPosDeviceRegister(tx, registerId);
    const register = await registerFor(tx, registerId);
    await assertPosConfigurationCanChange(tx, register);
    await tx.posDeviceEnrollment.updateMany({
      where: { registerId },
      data: {
        status: "REVOKED",
        generation: { increment: 1 },
        revokedAt: new Date(),
        credentialSalt: null,
        codeHash: null,
        codeExpiresAt: null,
      },
    });
    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "POS_REGISTER_UPDATED",
        meta: {
          organizationId: register.organizationId,
          registerId,
          operation: "DEVICE_REVOKED",
        },
      },
    });
  });
}
export async function enrollPosDevice(input: unknown) {
  assertPosOnboardingEnabled();
  const body = object(input);
  if (
    typeof body.code !== "string" ||
    !/^[A-F0-9]{20}$/.test(body.code.replace(/-/g, "").trim().toUpperCase()) ||
    typeof body.deviceId !== "string" ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(body.deviceId) ||
    typeof body.softwareVersion !== "string" ||
    !/^[0-9A-Za-z._-]{1,64}$/.test(body.softwareVersion)
  )
    throw new PosDeviceError(400, "INVALID_ENROLLMENT");
  const deviceId = body.deviceId,
    softwareVersion = body.softwareVersion;
  const candidate = await prisma.posDeviceEnrollment.findUnique({
    where: { codeHash: codeHash(body.code) },
  });
  if (!candidate) throw new PosDeviceError(410, "CODE_EXPIRED_OR_USED");
  const enrolled = await prisma.$transaction(async (tx) => {
    await lockPosDeviceRegister(tx, candidate.registerId);
    const register = await registerFor(tx, candidate.registerId);
    await assertPosConfigurationCanChange(tx, register);
    const salt = crypto.randomBytes(32).toString("hex");
    const now = new Date();
    const claimed = await tx.posDeviceEnrollment.updateMany({
      where: {
        id: candidate.id,
        status: "PENDING",
        codeHash: candidate.codeHash,
        codeExpiresAt: { gt: now },
      },
      data: {
        status: "ACTIVE",
        deviceId,
        softwareVersion,
        credentialSalt: salt,
        codeHash: null,
        codeExpiresAt: null,
        enrolledAt: now,
        lastSequence: 0,
        lastSeenAt: null,
      },
    });
    if (claimed.count !== 1)
      throw new PosDeviceError(410, "CODE_EXPIRED_OR_USED");
    return { register, salt };
  });
  return {
    enrollmentId: candidate.id,
    registerId: candidate.registerId,
    organizationId: candidate.organizationId,
    deviceId,
    generation: candidate.generation,
    secret: secretFor(candidate.id, candidate.generation, enrolled.salt),
    reportIntervalSec: 60,
    desiredConfig: await getPosDeviceDesiredConfig(enrolled.register),
  };
}
export interface DeviceCheck {
  kind: PosSetupEvidence["kind"];
  result: PosSetupEvidence["result"];
  code: string | null;
  facts: Record<string, unknown>;
}
export interface DeviceReportInput {
  schemaVersion: 1;
  reportId: string;
  sequence: number;
  enrollmentId: string;
  enrollmentGeneration: number;
  deviceId: string;
  observedAt: string;
  softwareVersion: string;
  configurationFingerprint: string;
  checks: DeviceCheck[];
}
export function parseDeviceReport(raw: string): DeviceReportInput {
  if (Buffer.byteLength(raw) > 16_384)
    throw new PosDeviceError(400, "REPORT_TOO_LARGE");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new PosDeviceError(400, "INVALID_REPORT");
  }
  const b = object(value);
  for (const key of [
    "reportId",
    "enrollmentId",
    "deviceId",
    "observedAt",
    "softwareVersion",
    "configurationFingerprint",
  ])
    if (
      typeof b[key] !== "string" ||
      (b[key] as string).length > 128 ||
      !(b[key] as string).length
    )
      throw new PosDeviceError(400, "INVALID_REPORT");
  if (
    b.schemaVersion !== 1 ||
    !Number.isSafeInteger(b.sequence) ||
    Number(b.sequence) < 1 ||
    Number(b.sequence) > 2_147_483_647 ||
    !Number.isSafeInteger(b.enrollmentGeneration) ||
    Number(b.enrollmentGeneration) < 1 ||
    !Number.isFinite(Date.parse(String(b.observedAt))) ||
    !Array.isArray(b.checks) ||
    b.checks.length > 8
  )
    throw new PosDeviceError(400, "INVALID_REPORT");
  const kinds = new Set([
    "DEVICE_HEALTH",
    "STARTUP_VERIFIED",
    "POSAPI_MERCHANT",
    "PRINTER_READY",
  ]);
  const seen = new Set<string>();
  const checks: DeviceCheck[] = b.checks.map((v: unknown) => {
    const c = object(v);
    if (
      typeof c.kind !== "string" ||
      !kinds.has(c.kind) ||
      seen.has(c.kind) ||
      !["PASS", "FAIL", "WAITING", "UNKNOWN"].includes(String(c.result))
    )
      throw new PosDeviceError(400, "INVALID_CHECK");
    seen.add(c.kind);
    const f = object(c.facts);
    const facts: Record<string, unknown> = {};
    if (typeof f.posNo === "string" && /^\d{1,32}$/.test(f.posNo))
      facts.posNo = f.posNo;
    if (
      Array.isArray(f.merchantTins) &&
      f.merchantTins.length <= 50 &&
      f.merchantTins.every(
        (x: unknown) => typeof x === "string" && /^\d{1,32}$/.test(x),
      )
    )
      facts.merchantTins = f.merchantTins;
    if (
      typeof f.version === "string" &&
      /^[A-Za-z0-9._-]{1,64}$/.test(f.version)
    )
      facts.version = f.version;
    return {
      kind: c.kind as DeviceCheck["kind"],
      result: c.result as DeviceCheck["result"],
      code:
        typeof c.code === "string" && /^[A-Z0-9_]{1,64}$/.test(c.code)
          ? c.code
          : null,
      facts,
    };
  });
  if (!seen.has("DEVICE_HEALTH"))
    throw new PosDeviceError(400, "DEVICE_CHECK_REQUIRED");
  return {
    schemaVersion: 1,
    reportId: String(b.reportId),
    enrollmentId: String(b.enrollmentId),
    deviceId: String(b.deviceId),
    observedAt: String(b.observedAt),
    softwareVersion: String(b.softwareVersion),
    configurationFingerprint: String(b.configurationFingerprint),
    sequence: Number(b.sequence),
    enrollmentGeneration: Number(b.enrollmentGeneration),
    checks,
  };
}
export function verifyDeviceSignature(
  body: string,
  signature: string,
  secret: string,
) {
  if (!/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  return crypto.timingSafeEqual(
    Buffer.from(signature, "hex"),
    crypto.createHmac("sha256", secret).update(body).digest(),
  );
}
export async function recordPosDeviceReport(raw: string, signature: string) {
  assertPosOnboardingEnabled();
  const report = parseDeviceReport(raw);
  const enrollment = await prisma.posDeviceEnrollment.findUnique({
    where: { id: report.enrollmentId },
  });
  if (
    !enrollment ||
    enrollment.status !== "ACTIVE" ||
    !enrollment.credentialSalt ||
    enrollment.deviceId !== report.deviceId ||
    enrollment.generation !== report.enrollmentGeneration ||
    !verifyDeviceSignature(
      raw,
      signature,
      secretFor(
        enrollment.id,
        enrollment.generation,
        enrollment.credentialSalt,
      ),
    )
  )
    throw new PosDeviceError(401, "BAD_SIGNATURE");
  const register = await prisma.posRegister.findUnique({
    where: { id: enrollment.registerId },
  });
  if (
    !register ||
    register.deletedAt ||
    !register.isActive ||
    register.activationStatus !== "APPROVED"
  )
    throw new PosDeviceError(409, "REGISTER_INACTIVE");
  const desiredConfig = await getPosDeviceDesiredConfig(register);
  const now = new Date();
  const observed = new Date(report.observedAt);
  if (Math.abs(now.getTime() - observed.getTime()) > 120_000) {
    await prisma.posDeviceIssue.upsert({
      where: {
        enrollmentId_service_code: {
          enrollmentId: enrollment.id,
          service: "DEVICE",
          code: "CLOCK_SKEW",
        },
      },
      create: {
        enrollmentId: enrollment.id,
        service: "DEVICE",
        code: "CLOCK_SKEW",
        severity: "ERROR",
        correlationId: report.reportId,
      },
      update: {
        status: "OPEN",
        healthyCount: 0,
        lastSeenAt: now,
        occurrences: { increment: 1 },
        resolvedAt: null,
      },
    });
    throw new PosDeviceError(422, "CLOCK_SKEW");
  }
  const evidence: PosSetupEvidence[] = report.checks.map((check) => {
    let result = check.result;
    if (check.kind === "POSAPI_MERCHANT" && result === "PASS") {
      const tins = check.facts.merchantTins;
      if (
        !desiredConfig.expectedPosNo ||
        !desiredConfig.expectedMerchantTin ||
        check.facts.posNo !== desiredConfig.expectedPosNo ||
        !Array.isArray(tins) ||
        !tins.includes(desiredConfig.expectedMerchantTin)
      )
        result = "FAIL";
    }
    if (
      check.kind === "DEVICE_HEALTH" &&
      process.env.POS_DEVICE_EXPECTED_VERSION &&
      report.softwareVersion !== process.env.POS_DEVICE_EXPECTED_VERSION
    )
      result = "FAIL";
    return {
      id: `${report.reportId}:${check.kind}`,
      organizationId: enrollment.organizationId,
      registerId: enrollment.registerId,
      deviceId: report.deviceId,
      enrollmentId: enrollment.id,
      enrollmentGeneration: enrollment.generation,
      kind: check.kind,
      source: "SIGNED_DEVICE",
      configurationFingerprint: report.configurationFingerprint,
      observedAt: observed.toISOString(),
      receivedAt: now.toISOString(),
      result,
    };
  });
  await prisma.$transaction(async (tx) => {
    await lockPosDeviceRegister(tx, enrollment.registerId);
    const updated = await tx.posDeviceEnrollment.updateMany({
      where: {
        id: enrollment.id,
        status: "ACTIVE",
        generation: report.enrollmentGeneration,
        lastSequence: { lt: report.sequence },
      },
      data: {
        lastSequence: report.sequence,
        lastSeenAt: now,
        softwareVersion: report.softwareVersion,
      },
    });
    if (updated.count !== 1) throw new PosDeviceError(409, "REPORT_REPLAY");
    await tx.posDeviceReport.create({
      data: {
        id: report.reportId,
        enrollmentId: enrollment.id,
        generation: enrollment.generation,
        sequence: report.sequence,
        observedAt: observed,
        receivedAt: now,
        evidence: JSON.parse(JSON.stringify(evidence)) as Prisma.InputJsonValue,
      },
    });
    if (
      report.configurationFingerprint === desiredConfig.configurationFingerprint
    ) {
      for (const item of evidence) {
        const service =
          item.kind === "POSAPI_MERCHANT"
            ? "EBARIMT"
            : item.kind === "PRINTER_READY"
              ? "PRINTER"
              : "DEVICE";
        const check = report.checks.find((c) => c.kind === item.kind)!;
        if (item.result === "FAIL") {
          const code = `${item.kind}_${check.code || "FAILED"}`;
          await tx.posDeviceIssue.upsert({
            where: {
              enrollmentId_service_code: {
                enrollmentId: enrollment.id,
                service,
                code,
              },
            },
            create: {
              enrollmentId: enrollment.id,
              service,
              code,
              severity: "ERROR",
              correlationId: report.reportId,
            },
            update: {
              status: "OPEN",
              healthyCount: 0,
              lastSeenAt: now,
              occurrences: { increment: 1 },
              resolvedAt: null,
              correlationId: report.reportId,
            },
          });
        } else if (item.result === "PASS") {
          await tx.posDeviceIssue.updateMany({
            where: {
              enrollmentId: enrollment.id,
              service,
              status: "OPEN",
              code: { startsWith: item.kind },
            },
            data: { healthyCount: { increment: 1 } },
          });
        }
      }
      if (
        evidence.some(
          (item) => item.kind === "DEVICE_HEALTH" && item.result === "PASS",
        )
      ) {
        await tx.posDeviceIssue.updateMany({
          where: {
            enrollmentId: enrollment.id,
            status: "OPEN",
            code: "CLOCK_SKEW",
          },
          data: { healthyCount: { increment: 1 } },
        });
      }
      await tx.posDeviceIssue.updateMany({
        where: {
          enrollmentId: enrollment.id,
          status: "OPEN",
          healthyCount: { gte: 2 },
        },
        data: { status: "RESOLVED", resolvedAt: now },
      });
    }
    await tx.posDeviceReport.deleteMany({
      where: {
        enrollmentId: enrollment.id,
        receivedAt: { lt: new Date(now.getTime() - 14 * 86400_000) },
      },
    });
  });
  return {
    accepted: true,
    nextSequenceMin: report.sequence + 1,
    desiredConfig,
  };
}
export async function getDeviceSetupState(registerId: string) {
  const register = await prisma.posRegister.findUnique({
    where: { id: registerId },
  });
  if (!register) throw new PosDeviceError(404, "REGISTER_NOT_FOUND");
  const row = await prisma.posDeviceEnrollment.findUnique({
    where: { registerId },
  });
  const desiredConfig = await getPosDeviceDesiredConfig(register);
  if (!row || !row.deviceId)
    return {
      device: null,
      enrollment: null,
      evidence: [] as PosSetupEvidence[],
      configurationFingerprint: desiredConfig.configurationFingerprint,
      issues: [],
    };
  const reports = await prisma.posDeviceReport.findMany({
    where: { enrollmentId: row.id, generation: row.generation },
    orderBy: { receivedAt: "desc" },
    take: 100,
  });
  const enrollment: Enrollment = {
    organizationId: row.organizationId,
    registerId,
    deviceId: row.deviceId,
    enrollmentId: row.id,
    generation: row.generation,
    status: row.status === "ACTIVE" ? "ACTIVE" : "REVOKED",
    capabilities: ["DEVICE", "EBARIMT"],
  };
  const evidence = reports.flatMap((r) =>
    Array.isArray(r.evidence)
      ? (r.evidence as unknown as PosSetupEvidence[])
      : [],
  );
  const issues = await prisma.posDeviceIssue.findMany({
    where: { enrollmentId: row.id },
    orderBy: { lastSeenAt: "desc" },
    take: 50,
  });
  const fresh = Boolean(
    row.lastSeenAt && Date.now() - row.lastSeenAt.getTime() <= 150_000,
  );
  const device = {
    id: row.deviceId,
    enrollmentId: row.id,
    generation: row.generation,
    status:
      row.status === "ACTIVE" ? (fresh ? "HEALTHY" : "OFFLINE") : row.status,
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    softwareVersion: row.softwareVersion,
    enrolledAt: row.enrolledAt?.toISOString() ?? null,
  };
  return {
    device,
    enrollment,
    evidence,
    configurationFingerprint: desiredConfig.configurationFingerprint,
    issues,
  };
}
