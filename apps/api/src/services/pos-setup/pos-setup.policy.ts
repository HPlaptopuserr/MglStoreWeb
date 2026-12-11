import crypto from "node:crypto";
import type {
  PosSetupMode,
  PosSetupServices,
  PosSetupStatus,
  PosSetupStep,
  PosSetupStepStatus,
  PosSetupCardProvider,
} from "@mgl/types";

/** Pure helpers for the POS setup wizard (API-01). No I/O here. */

export class PosSetupError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const POS_SETUP_STEPS: readonly PosSetupStep[] = [
  "BUSINESS",
  "REGISTER",
  "SERVICES",
  "DEVICE",
  "INTEGRATIONS",
  "SALES_PREPARATION",
  "VERIFICATION",
];

const STEP_STATUSES: readonly PosSetupStepStatus[] = [
  "NOT_STARTED",
  "IN_PROGRESS",
  "WAITING_USER",
  "FAILED",
  "COMPLETED",
  "SKIPPED",
  "NEEDS_RECHECK",
];

const SESSION_STATUSES: readonly PosSetupStatus[] = [
  "DRAFT",
  "IN_PROGRESS",
  "WAITING_USER",
  "BLOCKED",
  "READY",
  "CANCELLED",
];

const CARD_PROVIDERS: readonly PosSetupCardProvider[] = [
  "MANUAL",
  "MINU_AGENT",
  "ANDROID_PGW",
  "PUSH_ECR",
  "QPOSLANE",
  "GANTIGO",
  "IDPAY",
];

export const DEFAULT_SERVICES: PosSetupServices = {
  ebarimt: false,
  cardProvider: null,
  qr: false,
  printer: false,
  kitchen: false,
};

export const UNFINISHED_STATUSES: readonly PosSetupStatus[] = [
  "DRAFT",
  "IN_PROGRESS",
  "WAITING_USER",
  "BLOCKED",
];

export function initialSteps(): Record<PosSetupStep, PosSetupStepStatus> {
  return Object.fromEntries(
    POS_SETUP_STEPS.map((step) => [step, "NOT_STARTED"]),
  ) as Record<PosSetupStep, PosSetupStepStatus>;
}

/** Tolerant reader for persisted JSON: unknown values fall back to NOT_STARTED. */
export function readSteps(value: unknown): Record<PosSetupStep, PosSetupStepStatus> {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const steps = initialSteps();
  for (const step of POS_SETUP_STEPS) {
    const raw = source[step];
    if (typeof raw === "string" && (STEP_STATUSES as readonly string[]).includes(raw))
      steps[step] = raw as PosSetupStepStatus;
  }
  return steps;
}

export function readServices(value: unknown): PosSetupServices {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const provider = source.cardProvider;
  return {
    ebarimt: source.ebarimt === true,
    cardProvider:
      typeof provider === "string" && (CARD_PROVIDERS as readonly string[]).includes(provider)
        ? (provider as PosSetupCardProvider)
        : null,
    qr: source.qr === true,
    printer: source.printer === true,
    kitchen: source.kitchen === true,
  };
}

export function readStatus(value: unknown): PosSetupStatus {
  return typeof value === "string" && (SESSION_STATUSES as readonly string[]).includes(value)
    ? (value as PosSetupStatus)
    : "DRAFT";
}

export function parseMode(value: unknown): PosSetupMode {
  if (value === "RETAIL" || value === "RESTAURANT") return value;
  throw new PosSetupError(422, "VALIDATION", "Үйл ажиллагааны төрөл RETAIL эсвэл RESTAURANT байх ёстой");
}

/**
 * Validates the BUSINESS step input. This only records intent: it never changes
 * register payment fields (those change only through the explicit payment-config
 * confirm flow owned by PAY-01).
 */
export function parseBusinessInput(input: unknown): {
  mode: PosSetupMode;
  services: PosSetupServices;
} {
  if (!input || typeof input !== "object")
    throw new PosSetupError(422, "VALIDATION", "Алхмын мэдээлэл буруу байна");
  const body = input as Record<string, unknown>;
  const mode = parseMode(body.mode);
  const raw = (body.services ?? {}) as Record<string, unknown>;
  if (typeof raw !== "object" || raw === null)
    throw new PosSetupError(422, "VALIDATION", "Үйлчилгээний сонголт буруу байна");
  for (const key of ["ebarimt", "qr", "printer", "kitchen"] as const)
    if (raw[key] !== undefined && typeof raw[key] !== "boolean")
      throw new PosSetupError(422, "VALIDATION", `${key} нь true/false байх ёстой`);
  const provider = raw.cardProvider;
  if (
    provider !== undefined &&
    provider !== null &&
    !(typeof provider === "string" && (CARD_PROVIDERS as readonly string[]).includes(provider))
  )
    throw new PosSetupError(422, "VALIDATION", "Картын provider буруу байна");
  if (mode === "RESTAURANT" && provider === "ANDROID_PGW")
    // A2: restaurant + PAX A35 is excluded until eligibleRegister is changed and reviewed.
    throw new PosSetupError(
      422,
      "MODE_NOT_SUPPORTED",
      "Ресторан касст PAX A35 (ANDROID_PGW) одоогоор дэмжигдэхгүй",
    );
  return {
    mode,
    services: {
      ebarimt: raw.ebarimt === true,
      cardProvider: (provider ?? null) as PosSetupCardProvider | null,
      qr: raw.qr === true,
      printer: raw.printer === true,
      kitchen: mode === "RESTAURANT" && raw.kitchen === true,
    },
  };
}

/** Required steps are derived on the server from mode + services, never from the client. */
export function requiredSteps(services: PosSetupServices): PosSetupStep[] {
  const integrations = services.ebarimt || services.cardProvider !== null || services.qr;
  return POS_SETUP_STEPS.filter((step) => step !== "INTEGRATIONS" || integrations);
}

/**
 * Changing the business selection invalidates downstream progress. COMPLETED
 * steps after BUSINESS become NEEDS_RECHECK; nothing is deleted.
 */
export function stepsAfterBusinessChange(
  steps: Record<PosSetupStep, PosSetupStepStatus>,
  changed: boolean,
): Record<PosSetupStep, PosSetupStepStatus> {
  const next: Record<PosSetupStep, PosSetupStepStatus> = { ...steps, BUSINESS: "COMPLETED" };
  if (!changed) return next;
  for (const step of POS_SETUP_STEPS)
    if (step !== "BUSINESS" && step !== "REGISTER" && next[step] === "COMPLETED")
      next[step] = "NEEDS_RECHECK";
  return next;
}

export function firstOpenStep(
  steps: Record<PosSetupStep, PosSetupStepStatus>,
  required: readonly PosSetupStep[],
): PosSetupStep {
  return (
    POS_SETUP_STEPS.find(
      (step) => required.includes(step) && steps[step] !== "COMPLETED" && steps[step] !== "SKIPPED",
    ) ?? "VERIFICATION"
  );
}

/** Canonical JSON: object keys sorted recursively, so key order never changes the hash. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

export function payloadFingerprint(operation: string, scope: string, body: unknown): string {
  return crypto
    .createHash("sha256")
    .update(canonicalJson({ operation, scope, body }))
    .digest("hex");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseIdempotencyKey(value: unknown): string {
  const key = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(key))
    throw new PosSetupError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key (UUID) шаардлагатай");
  return key.toLowerCase();
}

export function parseRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new PosSetupError(422, "VALIDATION", "expectedRevision шаардлагатай");
  return value;
}

export function parseName(value: unknown, label: string, max = 80): string {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > max)
    throw new PosSetupError(422, "VALIDATION", `${label} 1-${max} тэмдэгт байх ёстой`);
  return name;
}
