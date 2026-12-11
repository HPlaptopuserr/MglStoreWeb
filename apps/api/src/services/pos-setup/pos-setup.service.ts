import { prisma, Prisma } from "@mgl/database";
import {
  currentSetupPayments,
  prefillSetupServices,
} from "./pos-setup.current-payments";
import {
  canTransitionPosSetup,
  type PosSetupMode,
  type PosSetupServices,
  type PosSetupSession,
  type PosSetupStatus,
  type PosSetupStep,
  type PosSetupStepStatus,
} from "@mgl/types";
import {
  DEFAULT_SERVICES,
  PosSetupError,
  UNFINISHED_STATUSES,
  firstOpenStep,
  initialSteps,
  parseBusinessInput,
  parseMode,
  parseName,
  payloadFingerprint,
  readServices,
  readStatus,
  readSteps,
  requiredSteps,
  stepsAfterBusinessChange,
} from "./pos-setup.policy";

/**
 * API-01: server-side POS setup sessions.
 *
 * Guarantees:
 * - Organization binding: every session/branch/register is loaded and checked
 *   against the route organization on the server; mismatches are 404.
 * - CAS: every write requires expectedRevision; stale writers get 409.
 * - Idempotency: same key + same payload replays; different payload is 422.
 * - No payment/device side effects: this layer never writes card, QR, eBarimt
 *   or bridge fields, never approves a PENDING register, and cancel deletes nothing.
 */

type Tx = Prisma.TransactionClient;
type Row = Prisma.PosSetupSessionGetPayload<object>;

export type PosSetupSessionDto = PosSetupSession & {
  requiredSteps: PosSetupStep[];
  createdAt: string;
  readyAt: string | null;
  cancelledAt: string | null;
};

export type PosSetupResult = {
  session: PosSetupSessionDto;
  idempotentReplay: boolean;
  branchId?: string | null;
  registerId?: string | null;
};

export type Actor = { id: string; ip?: string | null };

export function toDto(row: Row): PosSetupSessionDto {
  const steps = readSteps(row.steps);
  const services = readServices(row.services);
  return {
    id: row.id,
    organizationId: row.organizationId,
    branchId: row.branchId,
    registerId: row.registerId,
    deviceId: row.deviceId,
    mode: row.mode === "RESTAURANT" ? "RESTAURANT" : "RETAIL",
    status: readStatus(row.status),
    revision: row.revision,
    currentStep: (row.currentStep as PosSetupStep) || "BUSINESS",
    steps,
    services,
    requiredSteps: requiredSteps(services),
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    readyAt: row.readyAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

export async function assertOrganization(
  db: Tx | typeof prisma,
  organizationId: string,
) {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, deletedAt: true },
  });
  if (!org || org.deletedAt)
    throw new PosSetupError(404, "NOT_FOUND", "Байгууллага олдсонгүй");
}

export async function loadSession(
  db: Tx | typeof prisma,
  organizationId: string,
  sessionId: string,
) {
  const row = await db.posSetupSession.findUnique({ where: { id: sessionId } });
  // 404 (not 403) so another organization's session id does not leak existence.
  if (!row || row.organizationId !== organizationId)
    throw new PosSetupError(404, "NOT_FOUND", "Тохируулгын session олдсонгүй");
  return row;
}

export async function loadOrgBranch(
  tx: Tx,
  organizationId: string,
  branchId: unknown,
) {
  if (typeof branchId !== "string" || !branchId)
    throw new PosSetupError(422, "VALIDATION", "Салбар сонгоно уу");
  const branch = await tx.branch.findUnique({ where: { id: branchId } });
  if (!branch || branch.organizationId !== organizationId || branch.deletedAt)
    throw new PosSetupError(404, "NOT_FOUND", "Салбар олдсонгүй");
  return branch;
}

export async function loadOrgRegister(
  tx: Tx,
  organizationId: string,
  registerId: unknown,
) {
  if (typeof registerId !== "string" || !registerId)
    throw new PosSetupError(422, "VALIDATION", "Касс сонгоно уу");
  const register = await tx.posRegister.findUnique({
    where: { id: registerId },
  });
  if (
    !register ||
    register.organizationId !== organizationId ||
    register.deletedAt
  )
    throw new PosSetupError(404, "NOT_FOUND", "Касс олдсонгүй");
  return register;
}

export function assertRegisterUsable(
  register: { mode: string; activationStatus: string; isActive: boolean },
  mode: PosSetupMode,
) {
  if (register.mode !== mode)
    throw new PosSetupError(
      422,
      "MODE_MISMATCH",
      "Кассын төрөл сонгосон үйл ажиллагааны төрөлтэй таарахгүй байна",
      { registerMode: register.mode },
    );
  if (register.activationStatus === "PENDING")
    // Never approve implicitly; the admin uses the existing explicit approve action.
    throw new PosSetupError(
      409,
      "REGISTER_PENDING_APPROVAL",
      "Касс баталгаажуулалт хүлээж байна. Эхлээд кассыг батална уу",
    );
  if (register.activationStatus !== "APPROVED" || !register.isActive)
    throw new PosSetupError(
      422,
      "REGISTER_NOT_ACTIVE",
      "Касс идэвхгүй эсвэл татгалзсан байна",
    );
}

export function nextStatus(current: PosSetupStatus): PosSetupStatus {
  if (current === "CANCELLED")
    throw new PosSetupError(
      409,
      "SESSION_CLOSED",
      "Цуцлагдсан session-ийг өөрчлөх боломжгүй",
    );
  // DRAFT/READY/WAITING_USER/BLOCKED all move to IN_PROGRESS on an explicit edit.
  if (current === "IN_PROGRESS") return current;
  if (!canTransitionPosSetup(current, "IN_PROGRESS"))
    throw new PosSetupError(
      409,
      "INVALID_TRANSITION",
      `${current} → IN_PROGRESS боломжгүй`,
    );
  return "IN_PROGRESS";
}

export function uniqueTarget(error: unknown): string | null {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  )
    return null;
  const target = (error.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) ? target.join(",") : String(target ?? "");
}

/** Session JSON columns hold plain enum/boolean maps only (never secrets). */
const json = (value: object) => ({ ...value }) as Prisma.InputJsonObject;

async function lock(tx: Tx, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-setup:${key}`}, 0))`;
}

export type MutationInput = {
  organizationId: string;
  sessionId: string | null; // null only for CREATE_SESSION
  operation: string;
  idempotencyKey: string | null; // null = CAS-only write (PATCH/cancel without key)
  expectedRevision: number | null; // null only for CREATE_SESSION
  body: unknown;
  actor: Actor;
};

export type Applied = {
  data: Partial<{
    branchId: string | null;
    registerId: string | null;
    activeRegisterId: string | null;
    mode: PosSetupMode;
    status: PosSetupStatus;
    steps: Record<PosSetupStep, PosSetupStepStatus>;
    services: PosSetupServices;
    readyAt: Date | null;
    cancelledAt: Date | null;
    cancelReason: string | null;
    deviceId: string | null;
    facts: Prisma.InputJsonObject;
  }>;
  resultRef: { branchId?: string | null; registerId?: string | null };
  audit: Record<string, unknown>;
};

async function replay(
  db: Tx | typeof prisma,
  input: MutationInput,
  fingerprint: string,
): Promise<PosSetupResult | null> {
  if (!input.idempotencyKey) return null;
  const existing = await db.posSetupOperation.findUnique({
    where: {
      organizationId_idempotencyKey: {
        organizationId: input.organizationId,
        idempotencyKey: input.idempotencyKey,
      },
    },
  });
  if (!existing) return null;
  if (existing.payloadHash !== fingerprint)
    throw new PosSetupError(
      422,
      "IDEMPOTENCY_KEY_REUSED",
      "Энэ Idempotency-Key өөр хүсэлтэд ашиглагдсан байна",
    );
  const session = await loadSession(
    db,
    input.organizationId,
    existing.sessionId,
  );
  const ref = (existing.resultRef ?? {}) as {
    branchId?: string;
    registerId?: string;
  };
  return { session: toDto(session), idempotentReplay: true, ...ref };
}

/**
 * Shared write path: replay check → per-session advisory lock → replay re-check
 * (catches a concurrent twin that committed while we waited) → CAS → apply →
 * revision+1 → ledger row → audit, all in one transaction.
 */
export async function runPosSetupMutation(
  input: MutationInput,
  apply: (tx: Tx, row: Row) => Promise<Applied>,
): Promise<PosSetupResult> {
  const scope = `${input.organizationId}:${input.sessionId ?? "new"}`;
  const intent =
    input.body && typeof input.body === "object" && !Array.isArray(input.body)
      ? Object.fromEntries(
          Object.entries(input.body as Record<string, unknown>).filter(
            ([key]) => key !== "expectedRevision",
          ),
        )
      : input.body;
  const fingerprint = payloadFingerprint(input.operation, scope, intent);
  const early = await replay(prisma, input, fingerprint);
  if (early) return early;
  if (!input.sessionId)
    throw new PosSetupError(500, "INTERNAL", "sessionId шаардлагатай");
  const sessionId = input.sessionId;
  try {
    return await prisma.$transaction(async (tx) => {
      await lock(tx, sessionId);
      const twin = await replay(tx, input, fingerprint);
      if (twin) return twin;
      const row = await loadSession(tx, input.organizationId, sessionId);
      if (input.expectedRevision !== row.revision)
        throw new PosSetupError(
          409,
          "SESSION_REVISION_CONFLICT",
          "Өөр хэрэглэгч энэ тохиргоог өөрчилсөн байна. Дахин ачаална уу",
          { currentRevision: row.revision, session: toDto(row) },
        );
      const applied = await apply(tx, row);
      const updated = await tx.posSetupSession.updateMany({
        where: { id: row.id, revision: row.revision },
        data: {
          ...applied.data,
          steps: applied.data.steps ? json(applied.data.steps) : undefined,
          services: applied.data.services
            ? json(applied.data.services)
            : undefined,
          currentStep: firstOpenStep(
            applied.data.steps ?? readSteps(row.steps),
            requiredSteps(applied.data.services ?? readServices(row.services)),
          ),
          revision: { increment: 1 },
          updatedById: input.actor.id,
        },
      });
      if (updated.count !== 1)
        throw new PosSetupError(
          409,
          "SESSION_REVISION_CONFLICT",
          "Дахин ачаална уу",
          {
            currentRevision: row.revision,
          },
        );
      if (input.idempotencyKey)
        await tx.posSetupOperation.create({
          data: {
            organizationId: input.organizationId,
            sessionId: row.id,
            operation: input.operation,
            idempotencyKey: input.idempotencyKey,
            payloadHash: fingerprint,
            resultRef: applied.resultRef,
            createdById: input.actor.id,
          },
        });
      await tx.auditLog.create({
        data: {
          userId: input.actor.id,
          action: "POS_REGISTER_UPDATED",
          ip: input.actor.ip ?? null,
          meta: {
            operation: `POS_SETUP_${input.operation}`,
            organizationId: input.organizationId,
            sessionId: row.id,
            revisionBefore: row.revision,
            revisionAfter: row.revision + 1,
            idempotencyKey: input.idempotencyKey,
            ...applied.audit,
          } as Prisma.InputJsonValue,
        },
      });
      const fresh = await loadSession(tx, input.organizationId, row.id);
      return {
        session: toDto(fresh),
        idempotentReplay: false,
        ...applied.resultRef,
      };
    });
  } catch (error) {
    const target = uniqueTarget(error);
    if (target?.includes("activeRegisterId"))
      throw new PosSetupError(
        409,
        "ACTIVE_SESSION_EXISTS",
        "Энэ касст дуусаагүй өөр тохируулга байна",
      );
    if (target?.includes("idempotencyKey")) {
      const late = await replay(prisma, input, fingerprint);
      if (late) return late;
    }
    throw error;
  }
}

export async function listSessions(
  organizationId: string,
  filter: { registerId?: string; status?: string },
) {
  await assertOrganization(prisma, organizationId);
  const rows = await prisma.posSetupSession.findMany({
    where: {
      organizationId,
      ...(filter.registerId ? { registerId: filter.registerId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  return rows.map(toDto);
}

export async function getSession(organizationId: string, sessionId: string) {
  return toDto(await loadSession(prisma, organizationId, sessionId));
}

export async function createSession(input: {
  organizationId: string;
  idempotencyKey: string;
  body: unknown;
  actor: Actor;
}): Promise<PosSetupResult> {
  const body = (input.body ?? {}) as { mode?: unknown; registerId?: unknown };
  const mode = parseMode(body.mode);
  const mutation: MutationInput = {
    organizationId: input.organizationId,
    sessionId: null,
    operation: "CREATE_SESSION",
    idempotencyKey: input.idempotencyKey,
    expectedRevision: null,
    body: { mode, registerId: body.registerId ?? null },
    actor: input.actor,
  };
  const fingerprint = payloadFingerprint(
    mutation.operation,
    `${input.organizationId}:new`,
    mutation.body,
  );
  const early = await replay(prisma, mutation, fingerprint);
  if (early) return early;
  try {
    return await prisma.$transaction(async (tx) => {
      await lock(tx, `new:${input.organizationId}:${input.idempotencyKey}`);
      const twin = await replay(tx, mutation, fingerprint);
      if (twin) return twin;
      await assertOrganization(tx, input.organizationId);
      const steps = initialSteps();
      let branchId: string | null = null;
      let registerId: string | null = null;
      if (body.registerId !== undefined && body.registerId !== null) {
        const register = await loadOrgRegister(
          tx,
          input.organizationId,
          body.registerId,
        );
        assertRegisterUsable(register, mode);
        branchId = register.branchId;
        registerId = register.id;
        steps.REGISTER = "COMPLETED";
      }
      const created = await tx.posSetupSession.create({
        data: {
          organizationId: input.organizationId,
          branchId,
          registerId,
          activeRegisterId: registerId,
          mode,
          status: "DRAFT",
          steps,
          services: json(
            prefillSetupServices(
              DEFAULT_SERVICES,
              (await currentSetupPayments(tx, input.organizationId, registerId))
                .services,
            ),
          ),
          currentStep: "BUSINESS",
          createdById: input.actor.id,
          updatedById: input.actor.id,
        },
      });
      await tx.posSetupOperation.create({
        data: {
          organizationId: input.organizationId,
          sessionId: created.id,
          operation: mutation.operation,
          idempotencyKey: input.idempotencyKey,
          payloadHash: fingerprint,
          resultRef: { registerId },
          createdById: input.actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: input.actor.id,
          action: "POS_REGISTER_UPDATED",
          ip: input.actor.ip ?? null,
          meta: {
            operation: "POS_SETUP_CREATE_SESSION",
            organizationId: input.organizationId,
            sessionId: created.id,
            registerId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      return { session: toDto(created), idempotentReplay: false, registerId };
    });
  } catch (error) {
    const target = uniqueTarget(error);
    if (target?.includes("activeRegisterId"))
      throw new PosSetupError(
        409,
        "ACTIVE_SESSION_EXISTS",
        "Энэ касст дуусаагүй өөр тохируулга байна",
      );
    if (target?.includes("idempotencyKey")) {
      const late = await replay(prisma, mutation, fingerprint);
      if (late) return late;
    }
    throw error;
  }
}

/** BUSINESS step: records mode + intended services only (no register writes). */
export function saveBusinessStep(input: {
  organizationId: string;
  sessionId: string;
  idempotencyKey: string | null;
  expectedRevision: number;
  stepInput: unknown;
  actor: Actor;
}) {
  const raw = (input.stepInput ?? {}) as { services?: unknown };
  const parsed = parseBusinessInput(input.stepInput);
  const keepServices = raw.services === undefined;
  return runPosSetupMutation(
    {
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      operation: "STEP_BUSINESS",
      idempotencyKey: input.idempotencyKey,
      expectedRevision: input.expectedRevision,
      body: { expectedRevision: input.expectedRevision, input: parsed },
      actor: input.actor,
    },
    async (tx, row) => {
      const status = nextStatus(readStatus(row.status));
      const before = readServices(row.services);
      if (keepServices) {
        if (
          parsed.mode === "RESTAURANT" &&
          before.cardProvider === "ANDROID_PGW"
        )
          throw new PosSetupError(
            422,
            "MODE_NOT_SUPPORTED",
            "Ресторан касст PAX A35 (ANDROID_PGW) одоогоор дэмжигдэхгүй. Эхлээд төлбөрийн сонголтоо өөрчилнө үү",
          );
        parsed.services = {
          ...before,
          kitchen: parsed.mode === "RESTAURANT" && before.kitchen,
        };
      }
      const changed =
        row.mode !== parsed.mode ||
        JSON.stringify(before) !== JSON.stringify(parsed.services);
      const steps = stepsAfterBusinessChange(readSteps(row.steps), changed);
      if (row.registerId && row.mode !== parsed.mode) {
        // The selected register no longer matches; the admin must re-pick or change its mode explicitly.
        const register = await tx.posRegister.findUnique({
          where: { id: row.registerId },
        });
        if (register?.mode !== parsed.mode) steps.REGISTER = "NEEDS_RECHECK";
      }
      return {
        data: {
          mode: parsed.mode,
          services: parsed.services,
          steps,
          status,
          readyAt: status === "READY" ? row.readyAt : null,
          activeRegisterId: row.registerId,
        },
        resultRef: {},
        audit: { step: "BUSINESS", mode: parsed.mode, changed },
      };
    },
  );
}

/** Branch: select an existing org branch, or create one exactly once. */
export function saveBranch(input: {
  organizationId: string;
  sessionId: string;
  idempotencyKey: string;
  expectedRevision: number;
  body: unknown;
  actor: Actor;
}) {
  const body = (input.body ?? {}) as {
    branchId?: unknown;
    name?: unknown;
    address?: unknown;
  };
  const selecting = body.branchId !== undefined && body.branchId !== null;
  const name = selecting ? null : parseName(body.name, "Салбарын нэр");
  const address = selecting
    ? null
    : typeof body.address === "string"
      ? body.address.trim().slice(0, 300)
      : "";
  return runPosSetupMutation(
    {
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      operation: selecting ? "SELECT_BRANCH" : "CREATE_BRANCH",
      idempotencyKey: input.idempotencyKey,
      expectedRevision: input.expectedRevision,
      body: {
        expectedRevision: input.expectedRevision,
        branchId: body.branchId ?? null,
        name,
        address,
      },
      actor: input.actor,
    },
    async (tx, row) => {
      const status = nextStatus(readStatus(row.status));
      if (row.registerId)
        throw new PosSetupError(
          409,
          "REGISTER_ALREADY_SELECTED",
          "Касс сонгогдсон тул салбарыг өөрчлөх боломжгүй",
        );
      let branchId: string;
      let created = false;
      if (selecting) {
        branchId = (
          await loadOrgBranch(tx, input.organizationId, body.branchId)
        ).id;
      } else if (row.branchId) {
        // Lost key after refresh: return this session's branch only if it is the same request.
        const current = await loadOrgBranch(
          tx,
          input.organizationId,
          row.branchId,
        );
        if (current.name !== name)
          throw new PosSetupError(
            409,
            "BRANCH_ALREADY_SELECTED",
            "Энэ session-д өөр салбар сонгогдсон байна",
            { branchId: current.id },
          );
        branchId = current.id;
      } else {
        const branch = await tx.branch.create({
          data: {
            organizationId: input.organizationId,
            name: name!,
            address: address ?? "",
          },
        });
        branchId = branch.id;
        created = true;
      }
      return {
        data: { branchId, status },
        resultRef: { branchId },
        audit: { step: "REGISTER", branchId, branchCreated: created },
      };
    },
  );
}

/** Register: select an approved org register, or create one exactly once (no payment fields). */
export function saveRegister(input: {
  organizationId: string;
  sessionId: string;
  idempotencyKey: string;
  expectedRevision: number;
  body: unknown;
  actor: Actor;
}) {
  const body = (input.body ?? {}) as {
    registerId?: unknown;
    branchId?: unknown;
    name?: unknown;
  };
  const selecting = body.registerId !== undefined && body.registerId !== null;
  const name = selecting ? null : parseName(body.name, "Кассын нэр");
  return runPosSetupMutation(
    {
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      operation: selecting ? "SELECT_REGISTER" : "CREATE_REGISTER",
      idempotencyKey: input.idempotencyKey,
      expectedRevision: input.expectedRevision,
      body: {
        expectedRevision: input.expectedRevision,
        registerId: body.registerId ?? null,
        branchId: body.branchId ?? null,
        name,
      },
      actor: input.actor,
    },
    async (tx, row) => {
      const status = nextStatus(readStatus(row.status));
      const steps = readSteps(row.steps);
      if (steps.BUSINESS !== "COMPLETED")
        throw new PosSetupError(
          409,
          "STEP_ORDER",
          "Эхлээд үйл ажиллагааны төрлөө сонгоно уу",
        );
      const mode = row.mode === "RESTAURANT" ? "RESTAURANT" : "RETAIL";
      let register;
      let created = false;
      if (selecting) {
        register = await loadOrgRegister(
          tx,
          input.organizationId,
          body.registerId,
        );
        assertRegisterUsable(register, mode);
      } else if (row.registerId) {
        const current = await loadOrgRegister(
          tx,
          input.organizationId,
          row.registerId,
        );
        if (current.name !== name)
          throw new PosSetupError(
            409,
            "REGISTER_ALREADY_SELECTED",
            "Энэ session-д өөр касс сонгогдсон байна",
            { registerId: current.id },
          );
        assertRegisterUsable(current, mode);
        register = current;
      } else {
        const branch = await loadOrgBranch(
          tx,
          input.organizationId,
          body.branchId ?? row.branchId,
        );
        try {
          register = await tx.posRegister.create({
            data: {
              organizationId: input.organizationId,
              branchId: branch.id,
              mode,
              name: name!,
              // Same as the existing admin-create path: admin-created registers are approved.
              // Payment, QR, eBarimt and bridge fields stay at their disabled defaults.
              isActive: true,
              activationStatus: "APPROVED",
            },
          });
        } catch (error) {
          if (uniqueTarget(error) !== null)
            throw new PosSetupError(
              409,
              "REGISTER_NAME_TAKEN",
              "Энэ салбарт ижил нэртэй касс байна. Түүнийг сонгох эсвэл өөр нэр өгнө үү",
            );
          throw error;
        }
        created = true;
        await tx.auditLog.create({
          data: {
            userId: input.actor.id,
            action: "POS_REGISTER_CREATED",
            ip: input.actor.ip ?? null,
            meta: {
              registerId: register.id,
              organizationId: input.organizationId,
              branchId: branch.id,
              createdVia: "pos-setup",
              sessionId: row.id,
            },
          },
        });
      }
      steps.REGISTER = "COMPLETED";
      return {
        data: {
          branchId: register.branchId,
          registerId: register.id,
          activeRegisterId: register.id,
          steps,
          status,
        },
        resultRef: { branchId: register.branchId, registerId: register.id },
        audit: {
          step: "REGISTER",
          registerId: register.id,
          registerCreated: created,
        },
      };
    },
  );
}

/** Cancel: closes the session only. Branches, registers, devices, journals are kept. */
export function cancelSession(input: {
  organizationId: string;
  sessionId: string;
  idempotencyKey: string | null;
  expectedRevision: number;
  reason: unknown;
  actor: Actor;
}) {
  const reason =
    typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
  return runPosSetupMutation(
    {
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      operation: "CANCEL",
      idempotencyKey: input.idempotencyKey,
      expectedRevision: input.expectedRevision,
      body: { expectedRevision: input.expectedRevision, reason },
      actor: input.actor,
    },
    async (_tx, row) => {
      const current = readStatus(row.status);
      if (!canTransitionPosSetup(current, "CANCELLED"))
        throw new PosSetupError(
          409,
          "INVALID_TRANSITION",
          `${current} төлөвөөс цуцлах боломжгүй`,
        );
      return {
        data: {
          status: "CANCELLED",
          activeRegisterId: null,
          cancelledAt: new Date(),
          cancelReason: reason || null,
        },
        resultRef: {},
        audit: { reason: reason || null },
      };
    },
  );
}

export const POS_SETUP_UNFINISHED = UNFINISHED_STATUSES;
