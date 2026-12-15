import { registerQrOverrideKey } from "../pos-qr-availability";
import crypto from "node:crypto";
import {
  currentSetupPayments,
  prefillSetupServices,
} from "./pos-setup.current-payments";
import { prisma, type Prisma } from "@mgl/database";
import type { PosRegister } from "@prisma/client";
import {
  evaluatePosSetupReadiness,
  canFinalizePosSetup,
  type PosSetupEvidence,
  type PosSetupRequirement,
  type PosDeviceEnrollment,
  type PosSetupStep,
  type PosSetupServices,
} from "@mgl/types";
import { assertPosConfigurationCanChange } from "../pos-bridge-keys";
import { publicBridgeStatus } from "../pos-bridge-pairing";
import {
  getPosDeviceDesiredConfig,
  issuePosDeviceCode,
  lockPosDeviceRegister,
} from "../pos-device";
import {
  PosSetupError,
  parseBusinessInput,
  parseName,
  readServices,
  readSteps,
  readStatus,
  requiredSteps,
} from "./pos-setup.policy";
import {
  assertOrganization,
  assertRegisterUsable,
  loadOrgRegister,
  loadOrgBranch,
  uniqueTarget,
  loadSession,
  nextStatus,
  runPosSetupMutation,
  toDto,
  type Actor,
} from "./pos-setup.service";

type Tx = Prisma.TransactionClient;
type Row = Prisma.PosSetupSessionGetPayload<object>;
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export function parseIntegrationInput(value: unknown, ebarimtEnabled: boolean) {
  const body = object(value);
  const rawUrl =
    typeof body.posApiUrl === "string"
      ? body.posApiUrl.trim()
      : "http://localhost:7080";
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new PosSetupError(422, "VALIDATION", "PosAPI хаяг буруу байна");
  }
  if (
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new PosSetupError(
      422,
      "VALIDATION",
      "PosAPI нь кассын localhost HTTP хаяг байна",
    );
  const tin =
    typeof body.merchantTin === "string" ? body.merchantTin.trim() : "";
  const posNo = typeof body.posNo === "string" ? body.posNo.trim() : "";
  if (
    (ebarimtEnabled &&
      (!/^\d{11,14}$/.test(tin) || !/^\d{1,16}$/.test(posNo))) ||
    (tin && !/^\d{11,14}$/.test(tin)) ||
    (posNo && !/^\d{1,16}$/.test(posNo))
  )
    throw new PosSetupError(
      422,
      "VALIDATION",
      "Merchant TIN 11–14 оронтой, POS дугаар зөвхөн цифр байна",
    );
  return {
    posApiUrl: url.origin,
    merchantTin: tin || null,
    posNo: posNo || null,
    merchantName:
      typeof body.merchantName === "string"
        ? body.merchantName.trim().slice(0, 200) || null
        : null,
  };
}

export function localFixturePaymentAllowed(
  registerId: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (
    !registerId.startsWith("local-") ||
    env.MGL_LOCAL_DEV !== "true" ||
    env.POS_ALLOW_SIMULATION !== "true" ||
    String(env.APP_ENV || env.NODE_ENV || "development").toLowerCase() !==
      "development"
  )
    return false;
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(
      new URL(env.DATABASE_URL || "").hostname,
    );
  } catch {
    return false;
  }
}

export function preparationSatisfied(
  mode: string,
  counts: {
    productCount: number;
    menuItemCount: number;
    tableCount: number;
    cashierCount: number;
    kitchenItemCount: number;
    chefCount: number;
  },
  services: PosSetupServices,
  takeawayOnly: boolean,
) {
  if (mode === "RETAIL") return counts.productCount > 0;
  return (
    counts.menuItemCount > 0 &&
    (counts.tableCount > 0 || takeawayOnly) &&
    counts.cashierCount > 0 &&
    (!services.kitchen || (counts.kitchenItemCount > 0 && counts.chefCount > 0))
  );
}

async function preparation(tx: Tx, row: Row) {
  const products = {
    organizationId: row.organizationId,
    isActive: true,
    deletedAt: null,
    reviewStatus: "APPROVED" as const,
    price: { gt: 0 },
  };
  const [
    productCount,
    menuItemCount,
    tableCount,
    cashierCount,
    kitchenItemCount,
    chefCount,
  ] = await Promise.all([
    tx.product.count({ where: { ...products, isRestaurantMenuItem: false } }),
    tx.product.count({
      where: {
        ...products,
        isRestaurantMenuItem: true,
        menuCategory: { not: null },
      },
    }),
    row.branchId
      ? tx.restaurantTable.count({
          where: {
            organizationId: row.organizationId,
            branchId: row.branchId,
            isActive: true,
          },
        })
      : Promise.resolve(0),
    tx.organizationMember.count({
      where: {
        organizationId: row.organizationId,
        isActive: true,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        OR: [
          { role: { in: ["OWNER", "ADMIN"] } },
          { capabilities: { hasSome: ["POS_CASHIER", "GROCERY_STORE"] } },
        ],
      },
    }),
    tx.product.count({
      where: {
        ...products,
        isRestaurantMenuItem: true,
        kitchenStation: { not: null },
      },
    }),
    tx.organizationMember.count({
      where: {
        organizationId: row.organizationId,
        isActive: true,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        capabilities: { has: "KITCHEN_CHEF" },
      },
    }),
  ]);
  return {
    productCount,
    menuItemCount,
    tableCount,
    cashierCount,
    kitchenItemCount,
    chefCount,
  };
}

export function paymentPreview(
  register: PosRegister,
  services: PosSetupServices,
) {
  const desired = {
    ebarimtEnabled: services.ebarimt,
    qpayEnabled: services.qr,
    cardEnabled: services.cardProvider !== null,
    cardProviderType: services.cardProvider,
  };
  const current = {
    ebarimtEnabled: register.ebarimtEnabled,
    qpayEnabled: register.qpayEnabled,
    cardEnabled: register.cardEnabled,
    cardProviderType: register.cardProviderType,
  };
  const changes = Object.keys(desired).flatMap((field) => {
    const key = field as keyof typeof desired;
    return current[key] === desired[key]
      ? []
      : [
          {
            field,
            before: String(current[key] ?? "none"),
            after: String(desired[key] ?? "none"),
          },
        ];
  });
  return {
    desired,
    changes,
    diffHash: crypto
      .createHash("sha256")
      .update(JSON.stringify({ registerId: register.id, current, desired }))
      .digest("hex"),
  };
}

async function viewInTransaction(tx: Tx, row: Row) {
  const dto = toDto(row);
  const facts = object(row.facts);
  const counts = {
    ...(await preparation(tx, row)),
    takeawayOnly: facts.takeawayOnly === true,
  };
  const currentPayments = await currentSetupPayments(
    tx,
    row.organizationId,
    row.registerId,
  );
  const services = readServices(row.services);
  const steps = readSteps(row.steps);
  const suggestedServices =
    steps.SERVICES === "NOT_STARTED"
      ? prefillSetupServices(services, currentPayments.services)
      : undefined;
  if (!row.registerId)
    return {
      session: dto,
      suggestedServices,
      currentPayments: { qr: currentPayments.qr },
      readiness: { ready: false, blockers: ["REGISTER"], invalidPolicy: false },
      device: null,
      issues: [],
      preparation: counts,
    };
  const register = await loadOrgRegister(
    tx,
    row.organizationId,
    row.registerId,
  );
  const preview = paymentPreview(register, services);
  if (
    preview.changes.length &&
    row.status !== "READY" &&
    row.status !== "CANCELLED"
  )
    steps.SERVICES = "WAITING_USER";
  const desired = await getPosDeviceDesiredConfig(register);
  const enrolled = await tx.posDeviceEnrollment.findUnique({
    where: { registerId: register.id },
  });
  const nowMs = Date.now();
  const reports = enrolled
    ? await tx.posDeviceReport.findMany({
        where: { enrollmentId: enrolled.id, generation: enrolled.generation },
        orderBy: { receivedAt: "desc" },
        take: 100,
      })
    : [];
  const evidence: PosSetupEvidence[] = reports.flatMap((item) =>
    Array.isArray(item.evidence)
      ? (item.evidence as unknown as PosSetupEvidence[])
      : [],
  );
  const enrollment: PosDeviceEnrollment | null = enrolled?.deviceId
    ? {
        enrollmentId: enrolled.id,
        generation: enrolled.generation,
        status: enrolled.status === "ACTIVE" ? "ACTIVE" : "REVOKED",
        organizationId: row.organizationId,
        registerId: register.id,
        deviceId: enrolled.deviceId,
        capabilities: ["DEVICE", "EBARIMT"],
      }
    : null;
  const target = {
    organizationId: row.organizationId,
    registerId: register.id,
    deviceId: enrolled?.deviceId ?? "",
  };
  function serverEvidence(
    kind: PosSetupEvidence["kind"],
    result: PosSetupEvidence["result"],
    source: PosSetupEvidence["source"] = "SERVER",
    observedAt = new Date(nowMs).toISOString(),
  ): PosSetupEvidence {
    return {
      ...target,
      id: `server:${row.id}:${kind}`,
      enrollmentId: enrollment?.enrollmentId ?? "",
      enrollmentGeneration: enrollment?.generation ?? 0,
      kind,
      source,
      result,
      configurationFingerprint: desired.configurationFingerprint,
      observedAt,
      receivedAt: observedAt,
    };
  }
  const prepReady =
    facts.preparationConfirmed === true &&
    preparationSatisfied(
      row.mode,
      counts,
      services,
      facts.takeawayOnly === true,
    );
  evidence.push(
    serverEvidence("SALES_PREPARATION", prepReady ? "PASS" : "WAITING"),
  );
  let paymentReady = !services.cardProvider && !services.qr;
  if (services.cardProvider === "MANUAL" && !services.qr)
    paymentReady =
      !register.cardEnabled || register.cardProviderType === "MANUAL";
  if (services.cardProvider === "ANDROID_PGW" && !services.qr) {
    const binding = await tx.posBridgeBinding.findUnique({
      where: { registerId: register.id },
    });
    const pending = await tx.cardPaymentAttempt.count({
      where: {
        registerId: register.id,
        consumedAt: null,
        status: { in: ["PENDING", "FAILED"] },
      },
    });
    paymentReady =
      register.cardProviderType === "ANDROID_PGW" &&
      register.cardEnabled &&
      publicBridgeStatus(binding).state === "CONNECTED" &&
      !binding?.hasUnresolvedOperation &&
      !binding?.activeCommandId &&
      pending === 0;
  }
  if (
    services.qr &&
    !services.cardProvider &&
    localFixturePaymentAllowed(register.id)
  ) {
    const simulated = await tx.qPayInvoice.findFirst({
      where: {
        registerId: register.id,
        organizationId: row.organizationId,
        status: "PAID",
        paidAt: { gte: new Date(nowMs - 900_000) },
        AND: [
          {
            webhookPayload: { path: ["provider"], equals: "LOCAL_SIMULATION" },
          },
          { webhookPayload: { path: ["simulated"], equals: true } },
        ],
      },
      select: { id: true },
    });
    paymentReady = simulated !== null;
  }
  // Other bank/QR providers need their own read-only validation. Configuration is not connectivity.
  if (services.cardProvider || services.qr)
    evidence.push(
      serverEvidence(
        "PAYMENT_CONFIGURATION",
        paymentReady ? "PASS" : "UNKNOWN",
      ),
    );
  const attestation = object(facts.printAttestation);
  if (
    attestation.printed === true &&
    attestation.configurationFingerprint === desired.configurationFingerprint &&
    attestation.enrollmentId === enrollment?.enrollmentId &&
    attestation.generation === enrollment?.generation &&
    typeof attestation.observedAt === "string"
  )
    evidence.push(
      serverEvidence(
        "PRINT_CONFIRMED",
        "PASS",
        "HUMAN_CONFIRMATION",
        attestation.observedAt,
      ),
    );
  const requirements: PosSetupRequirement[] = [
    {
      kind: "DEVICE_HEALTH",
      allowedSources: ["SIGNED_DEVICE"],
      maxAgeMs: 150_000,
    },
    {
      kind: "STARTUP_VERIFIED",
      allowedSources: ["SIGNED_DEVICE"],
      maxAgeMs: 150_000,
    },
    { kind: "SALES_PREPARATION", allowedSources: ["SERVER"], maxAgeMs: 60_000 },
  ];
  if (services.ebarimt)
    requirements.push({
      kind: "POSAPI_MERCHANT",
      allowedSources: ["SIGNED_DEVICE"],
      maxAgeMs: 600_000,
    });
  if (services.cardProvider || services.qr)
    requirements.push({
      kind: "PAYMENT_CONFIGURATION",
      allowedSources: ["SERVER"],
      maxAgeMs: 60_000,
    });
  if (services.printer)
    requirements.push(
      {
        kind: "PRINTER_READY",
        allowedSources: ["SIGNED_DEVICE"],
        maxAgeMs: 600_000,
      },
      {
        kind: "PRINT_CONFIRMED",
        allowedSources: ["HUMAN_CONFIRMATION"],
        maxAgeMs: 86_400_000,
      },
    );
  const readiness = enrollment
    ? evaluatePosSetupReadiness({
        target,
        enrollment,
        configurationFingerprint: desired.configurationFingerprint,
        requirements,
        evidence,
        nowMs,
      })
    : {
        ready: false,
        invalidPolicy: false,
        blockers: requirements.map((item) => item.kind),
      };
  function passed(kind: PosSetupEvidence["kind"]) {
    return !readiness.blockers.includes(kind);
  }
  if (row.status !== "READY" && row.status !== "CANCELLED") {
    steps.DEVICE = passed("DEVICE_HEALTH") ? "COMPLETED" : "WAITING_USER";
    steps.INTEGRATIONS =
      !services.ebarimt && !services.cardProvider && !services.qr
        ? "SKIPPED"
        : (!services.ebarimt || passed("POSAPI_MERCHANT")) &&
            ((!services.cardProvider && !services.qr) ||
              passed("PAYMENT_CONFIGURATION"))
          ? "COMPLETED"
          : "WAITING_USER";
    steps.SALES_PREPARATION = prepReady ? "COMPLETED" : "WAITING_USER";
    steps.VERIFICATION =
      passed("STARTUP_VERIFIED") &&
      (!services.printer ||
        (passed("PRINTER_READY") && passed("PRINT_CONFIRMED")))
        ? "COMPLETED"
        : "WAITING_USER";
  }
  const stepBlockers = requiredSteps(services).filter(
    (step) => steps[step] !== "COMPLETED",
  );
  const validRegister =
    register.mode === row.mode &&
    register.isActive &&
    register.activationStatus === "APPROVED";
  const blockers: string[] = [
    ...new Set([
      ...readiness.blockers,
      ...stepBlockers,
      ...(!validRegister ? ["REGISTER_PENDING_APPROVAL"] : []),
    ]),
  ];
  const fullReady =
    readiness.ready && validRegister && stepBlockers.length === 0;
  const issues = enrolled
    ? await tx.posDeviceIssue.findMany({
        where: { enrollmentId: enrolled.id },
        orderBy: { lastSeenAt: "desc" },
        take: 50,
      })
    : [];
  return {
    session: { ...dto, steps, deviceId: enrolled?.deviceId ?? null },
    suggestedServices,
    currentPayments: { qr: currentPayments.qr },
    paymentPreview: { changes: preview.changes, diffHash: preview.diffHash },
    readiness: { ...readiness, ready: fullReady, blockers },
    device: enrolled?.deviceId
      ? {
          id: enrolled.deviceId,
          status:
            enrolled.status === "ACTIVE"
              ? enrolled.lastSeenAt &&
                nowMs - enrolled.lastSeenAt.getTime() <= 150_000
                ? "HEALTHY"
                : "OFFLINE"
              : enrolled.status,
          lastSeenAt: enrolled.lastSeenAt?.toISOString() ?? null,
          softwareVersion: enrolled.softwareVersion,
        }
      : null,
    issues,
    preparation: counts,
  };
}

export async function getSetupIntegrationView(
  organizationId: string,
  sessionId: string,
) {
  return prisma.$transaction(async (tx) =>
    viewInTransaction(tx, await loadSession(tx, organizationId, sessionId)),
  );
}
export async function getSetupContext(organizationId: string) {
  await assertOrganization(prisma, organizationId);
  const [organization, branches, registers, sessions] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, name: true },
    }),
    prisma.branch.findMany({
      where: { organizationId, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.posRegister.findMany({
      where: { organizationId, deletedAt: null },
      select: {
        id: true,
        name: true,
        branchId: true,
        mode: true,
        activationStatus: true,
        isActive: true,
        ebarimtPosNo: true,
        ebarimtMerchantTin: true,
        ebarimtMerchantName: true,
        ebarimtPosApiUrl: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.posSetupSession.findMany({
      where: { organizationId },
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
  ]);
  const url = process.env.POS_DEVICE_INSTALLER_URL;
  const sha256 = process.env.POS_DEVICE_INSTALLER_SHA256;
  const version = process.env.POS_DEVICE_EXPECTED_VERSION;
  let available = false;
  try {
    available = Boolean(
      url &&
      new URL(url).protocol === "https:" &&
      sha256 &&
      /^[a-f0-9]{64}$/i.test(sha256) &&
      version,
    );
  } catch {
    /* No public artifact configured. */
  }
  return {
    organization,
    branches,
    registers: registers.map((item) => ({
      ...item,
      posApiUrl: item.ebarimtPosApiUrl,
    })),
    sessions: sessions.map(toDto),
    installer: {
      available,
      url: available ? url : null,
      sha256: available ? sha256 : null,
      version: available ? version : null,
    },
  };
}
export interface IntegrationMutation {
  organizationId: string;
  sessionId: string;
  expectedRevision: number;
  idempotencyKey: string;
  actor: Actor;
}
/** One REGISTER step is one transaction; branch creation cannot commit without its register. */
export async function saveSetupRegister(
  input: IntegrationMutation & { input: unknown },
) {
  const value = object(input.input);
  return runPosSetupMutation(
    { ...input, operation: "STEP_REGISTER", body: { input: value } },
    async (tx, row) => {
      const status = nextStatus(readStatus(row.status));
      const steps = readSteps(row.steps);
      if (steps.BUSINESS !== "COMPLETED")
        throw new PosSetupError(
          409,
          "STEP_ORDER",
          "Эхлээд үйл ажиллагааны төрлөө хадгална уу",
        );
      const mode = row.mode === "RESTAURANT" ? "RESTAURANT" : "RETAIL";
      let register: PosRegister;
      if (typeof value.registerId === "string" && value.registerId) {
        register = await loadOrgRegister(
          tx,
          row.organizationId,
          value.registerId,
        );
        assertRegisterUsable(register, mode);
      } else if (row.registerId) {
        register = await loadOrgRegister(
          tx,
          row.organizationId,
          row.registerId,
        );
        if (register.name !== parseName(value.registerName, "Кассын нэр"))
          throw new PosSetupError(
            409,
            "REGISTER_ALREADY_SELECTED",
            "Энэ session-д касс сонгогдсон байна",
          );
        assertRegisterUsable(register, mode);
      } else {
        const branchId =
          typeof value.branchId === "string" && value.branchId
            ? value.branchId
            : row.branchId;
        const branch = branchId
          ? await loadOrgBranch(tx, row.organizationId, branchId)
          : await tx.branch.create({
              data: {
                organizationId: row.organizationId,
                name: parseName(value.branchName, "Салбарын нэр"),
                address: "",
              },
            });
        try {
          register = await tx.posRegister.create({
            data: {
              organizationId: row.organizationId,
              branchId: branch.id,
              mode,
              name: parseName(value.registerName, "Кассын нэр"),
              isActive: true,
              activationStatus: "APPROVED",
            },
          });
        } catch (error: unknown) {
          if (uniqueTarget(error) !== null)
            throw new PosSetupError(
              409,
              "REGISTER_NAME_TAKEN",
              "Энэ салбарт ижил нэртэй касс байна",
            );
          throw error;
        }
      }
      steps.REGISTER = "COMPLETED";
      return {
        data: {
          status,
          steps,
          branchId: register.branchId,
          registerId: register.id,
          activeRegisterId: register.id,
        },
        resultRef: { branchId: register.branchId, registerId: register.id },
        audit: {
          step: "REGISTER",
          registerId: register.id,
          branchId: register.branchId,
        },
      };
    },
  );
}

export async function saveSetupIntegration(
  input: IntegrationMutation & { step: string; input: unknown },
) {
  const value = object(input.input);
  return runPosSetupMutation(
    {
      ...input,
      operation: `STEP_${input.step}`,
      body: { input: value },
      actor: input.actor,
    },
    async (tx, row) => {
      const status = nextStatus(readStatus(row.status));
      const register = await loadOrgRegister(
        tx,
        row.organizationId,
        row.registerId,
      );
      assertRegisterUsable(
        register,
        row.mode === "RESTAURANT" ? "RESTAURANT" : "RETAIL",
      );
      await lockPosDeviceRegister(tx, register.id);
      const steps = readSteps(row.steps);
      if (steps.BUSINESS !== "COMPLETED" || steps.REGISTER !== "COMPLETED")
        throw new PosSetupError(
          409,
          "STEP_ORDER",
          "Эхлээд үйл ажиллагаа, салбар/кассаа сонгоно уу",
        );
      const facts = object(row.facts);
      if (input.step === "SERVICES") {
        const services = parseBusinessInput({
          mode: row.mode,
          services: value,
        }).services;
        steps.SERVICES = "COMPLETED";
        for (const key of [
          "DEVICE",
          "INTEGRATIONS",
          "SALES_PREPARATION",
          "VERIFICATION",
        ] as const)
          if (steps[key] === "COMPLETED") steps[key] = "NEEDS_RECHECK";
        return {
          data: {
            status,
            services,
            steps,
            readyAt: null,
            activeRegisterId: row.registerId,
          },
          resultRef: {},
          audit: { step: input.step, services },
        };
      }
      if (steps.SERVICES !== "COMPLETED")
        throw new PosSetupError(
          409,
          "STEP_ORDER",
          "Эхлээд үйлчилгээний сонголтоо хадгална уу",
        );
      if (input.step === "INTEGRATIONS") {
        const parsed = parseIntegrationInput(
          value,
          readServices(row.services).ebarimt,
        );
        await assertPosConfigurationCanChange(tx, register);
        await tx.posRegister.update({
          where: { id: register.id },
          data: {
            ebarimtPosApiUrl: parsed.posApiUrl,
            ebarimtMerchantTin: parsed.merchantTin,
            ebarimtPosNo: parsed.posNo,
            ebarimtMerchantName: parsed.merchantName,
          },
        });
        steps.INTEGRATIONS = "WAITING_USER";
        steps.VERIFICATION = "NEEDS_RECHECK";
      } else if (input.step === "SALES_PREPARATION") {
        if (typeof value.takeawayOnly !== "boolean")
          throw new PosSetupError(
            422,
            "VALIDATION",
            "takeawayOnly true/false байна",
          );
        facts.takeawayOnly = value.takeawayOnly;
        facts.preparationConfirmed = true;
        const counts = await preparation(tx, row);
        steps.SALES_PREPARATION = preparationSatisfied(
          row.mode,
          counts,
          readServices(row.services),
          value.takeawayOnly,
        )
          ? "COMPLETED"
          : "WAITING_USER";
      } else if (input.step === "VERIFICATION") {
        const services = readServices(row.services);
        if (services.printer && value.printed !== true)
          throw new PosSetupError(
            422,
            "PHYSICAL_PRINT_REQUIRED",
            "Бодит цаасан хэвлэлтийг батална уу",
          );
        const enrolled = await tx.posDeviceEnrollment.findUnique({
          where: { registerId: register.id },
        });
        if (
          services.printer &&
          (!enrolled?.deviceId || enrolled.status !== "ACTIVE")
        )
          throw new PosSetupError(
            409,
            "DEVICE_REQUIRED",
            "Эхлээд кассын төхөөрөмжөө холбоно уу",
          );
        const desired = await getPosDeviceDesiredConfig(register);
        if (services.printer)
          facts.printAttestation = {
            printed: true,
            actorId: input.actor.id,
            observedAt: new Date().toISOString(),
            enrollmentId: enrolled!.id,
            generation: enrolled!.generation,
            configurationFingerprint: desired.configurationFingerprint,
          };
        steps.VERIFICATION = "WAITING_USER";
      } else
        throw new PosSetupError(422, "STEP_NOT_EDITABLE", "Алхам буруу байна");
      await tx.posSetupSession.update({
        where: { id: row.id },
        data: { facts: json(facts) },
      });
      return {
        data: {
          status,
          steps,
          readyAt: null,
          activeRegisterId: row.registerId,
        },
        resultRef: {},
        audit: { step: input.step },
      };
    },
  );
}
export async function issueSetupEnrollment(input: IntegrationMutation) {
  const issued: { value: { code: string; expiresAt: string } | null } = {
    value: null,
  };
  const result = await runPosSetupMutation(
    { ...input, operation: "ISSUE_DEVICE_CODE", body: {}, actor: input.actor },
    async (tx, row) => {
      const status = nextStatus(readStatus(row.status));
      const register = await loadOrgRegister(
        tx,
        row.organizationId,
        row.registerId,
      );
      assertRegisterUsable(
        register,
        row.mode === "RESTAURANT" ? "RESTAURANT" : "RETAIL",
      );
      if (readSteps(row.steps).SERVICES !== "COMPLETED")
        throw new PosSetupError(
          409,
          "STEP_ORDER",
          "Эхлээд үйлчилгээний сонголтоо хадгална уу",
        );
      issued.value = await issuePosDeviceCode(register.id, input.actor.id, tx);
      return {
        data: {
          status,
          steps: { ...readSteps(row.steps), DEVICE: "WAITING_USER" },
        },
        resultRef: {},
        audit: { step: "DEVICE" },
      };
    },
  );
  return issued.value
    ? { ...result, ...issued.value }
    : {
        ...result,
        code: null,
        expiresAt: null,
        codeAvailable: false,
        message: "Кодыг дахин харуулахгүй. Шинэ код үүсгэнэ үү",
      };
}
export async function finalizeSetup(input: IntegrationMutation) {
  return runPosSetupMutation(
    { ...input, operation: "FINALIZE", body: {}, actor: input.actor },
    async (tx, row) => {
      const register = await loadOrgRegister(
        tx,
        row.organizationId,
        row.registerId,
      );
      await lockPosDeviceRegister(tx, register.id);
      assertRegisterUsable(
        register,
        row.mode === "RESTAURANT" ? "RESTAURANT" : "RETAIL",
      );
      await assertPosConfigurationCanChange(tx, register);
      const view = await viewInTransaction(tx, row);
      if (
        !canFinalizePosSetup({
          status: readStatus(row.status),
          steps: view.session.steps,
          requiredSteps: requiredSteps(readServices(row.services)),
          readiness: {
            ready: view.readiness.ready,
            blockers: [],
            invalidPolicy: view.readiness.invalidPolicy,
          },
        })
      )
        throw new PosSetupError(
          409,
          "NOT_READY",
          "Шаардлагатай алхам, шинэ шалгалтууд дутуу байна",
          { blockers: view.readiness.blockers },
        );
      return {
        data: {
          status: "READY",
          steps: view.session.steps,
          deviceId: view.session.deviceId,
          activeRegisterId: null,
          readyAt: new Date(),
        },
        resultRef: {},
        audit: {
          finalized: true,
          requiredSteps: requiredSteps(readServices(row.services)),
        },
      };
    },
  );
}

export async function confirmSetupPayment(
  input: IntegrationMutation & { diffHash: unknown },
) {
  return runPosSetupMutation(
    {
      ...input,
      operation: "CONFIRM_PAYMENT",
      body: { diffHash: input.diffHash },
    },
    async (tx, row) => {
      const status = nextStatus(readStatus(row.status));
      const register = await loadOrgRegister(
        tx,
        row.organizationId,
        row.registerId,
      );
      assertRegisterUsable(
        register,
        row.mode === "RESTAURANT" ? "RESTAURANT" : "RETAIL",
      );
      await lockPosDeviceRegister(tx, register.id);
      await assertPosConfigurationCanChange(tx, register);
      const services = readServices(row.services),
        preview = paymentPreview(register, services);
      if (input.diffHash !== preview.diffHash)
        throw new PosSetupError(
          409,
          "DIFF_CHANGED",
          "Тохиргоо өөрчлөгдсөн байна. Дахин ачаална уу",
        );
      if (
        register.cardProviderType &&
        register.cardProviderType !== "MANUAL" &&
        register.cardProviderType !== preview.desired.cardProviderType
      )
        throw new PosSetupError(
          409,
          "PROVIDER_CHANGE_REQUIRES_EXISTING_SETTINGS",
          "Одоо холбогдсон provider-ийг эхлээд POS тохиргооноос аюулгүй салгана уу",
        );
      if (
        services.ebarimt &&
        (!/^\d{11,14}$/.test(register.ebarimtMerchantTin ?? "") ||
          !/^\d{1,16}$/.test(register.ebarimtPosNo ?? ""))
      )
        throw new PosSetupError(
          422,
          "EBARIMT_CONFIGURATION_REQUIRED",
          "Эхлээд eBarimt алхамд POS/TIN тохируулна уу",
        );
      await tx.posRegister.update({
        where: { id: register.id },
        data: preview.desired,
      });
      const qrKey = registerQrOverrideKey(register.id);
      await tx.siteSetting.upsert({ where: { key: qrKey }, create: { key: qrKey, value: String(services.qr) }, update: { value: String(services.qr) } });
      const steps = readSteps(row.steps);
      steps.SERVICES = "COMPLETED";
      for (const key of ["DEVICE", "INTEGRATIONS", "VERIFICATION"] as const)
        if (steps[key] === "COMPLETED") steps[key] = "NEEDS_RECHECK";
      return {
        data: {
          status,
          steps,
          readyAt: null,
          activeRegisterId: row.registerId,
        },
        resultRef: {},
        audit: {
          operation: "PAYMENT_CONFIGURATION_CONFIRMED",
          changes: preview.changes,
        },
      };
    },
  );
}
