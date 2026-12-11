/** M0 contracts only: no enrollment, persistence or financial side effects. */
export type PosSetupMode = "RETAIL" | "RESTAURANT";
export type PosSetupStatus =
  | "DRAFT"
  | "IN_PROGRESS"
  | "WAITING_USER"
  | "BLOCKED"
  | "READY"
  | "CANCELLED";
export type PosSetupStep =
  | "BUSINESS"
  | "REGISTER"
  | "SERVICES"
  | "DEVICE"
  | "INTEGRATIONS"
  | "SALES_PREPARATION"
  | "VERIFICATION";
export type PosSetupStepStatus =
  | "NOT_STARTED"
  | "IN_PROGRESS"
  | "WAITING_USER"
  | "FAILED"
  | "COMPLETED"
  | "SKIPPED"
  | "NEEDS_RECHECK";
export type PosServiceHealth =
  | "HEALTHY"
  | "ATTENTION"
  | "ERROR"
  | "OFFLINE"
  | "UNKNOWN"
  | "NOT_CONFIGURED"
  | "NOT_APPLICABLE";
export type PosSetupService =
  | "DEVICE"
  | "EBARIMT"
  | "CARD"
  | "QR"
  | "PRINTER"
  | "CATALOG"
  | "KITCHEN";
export type PosSetupCardProvider =
  | "MANUAL"
  | "MINU_AGENT"
  | "ANDROID_PGW"
  | "PUSH_ECR"
  | "QPOSLANE"
  | "GANTIGO"
  | "IDPAY";

export interface PosSetupTarget {
  readonly organizationId: string;
  readonly registerId: string;
  readonly deviceId: string;
}

/** Device enrollment is deliberately independent of the payment provider. */
export interface PosDeviceEnrollment extends PosSetupTarget {
  readonly enrollmentId: string;
  readonly generation: number;
  readonly status: "ACTIVE" | "REVOKED";
  readonly capabilities: readonly PosSetupService[];
}

export interface PosSetupServices {
  readonly ebarimt: boolean;
  readonly cardProvider: PosSetupCardProvider | null;
  readonly qr: boolean;
  readonly printer: boolean;
  readonly kitchen: boolean;
}

export interface PosSetupSession {
  readonly id: string;
  readonly organizationId: string;
  readonly branchId: string | null;
  readonly registerId: string | null;
  readonly deviceId: string | null;
  readonly mode: PosSetupMode;
  readonly status: PosSetupStatus;
  readonly revision: number;
  readonly currentStep: PosSetupStep;
  readonly steps: Readonly<Record<PosSetupStep, PosSetupStepStatus>>;
  readonly services: PosSetupServices;
  readonly updatedAt: string;
}

/** Server binds scope to the session, verifies ownership, and compares revision atomically. */
export interface PosSetupMutation<TPayload> {
  readonly sessionId: string;
  readonly expectedRevision: number;
  readonly operationId: string;
  readonly payload: TPayload;
}

export type PosSetupEvidenceKind =
  | "DEVICE_HEALTH"
  | "STARTUP_VERIFIED"
  | "POSAPI_MERCHANT"
  | "PAYMENT_CONFIGURATION"
  | "SALES_PREPARATION"
  | "PRINTER_READY"
  | "PRINT_CONFIRMED";
export type PosSetupEvidenceSource =
  | "SIGNED_DEVICE"
  | "SERVER"
  | "HUMAN_CONFIRMATION";

/**
 * Internal record created AFTER server authentication, replay and authorization checks.
 * Never deserialize an unsigned browser payload directly into trusted evidence.
 * Admin-browser localhost probes are not an evidence source.
 */
export interface PosSetupEvidence extends PosSetupTarget {
  readonly id: string;
  readonly enrollmentId: string;
  readonly enrollmentGeneration: number;
  readonly kind: PosSetupEvidenceKind;
  readonly source: PosSetupEvidenceSource;
  readonly configurationFingerprint: string;
  readonly observedAt: string;
  readonly receivedAt: string;
  readonly result: "PASS" | "FAIL" | "WAITING" | "UNKNOWN";
}

/** Required checks are computed by the server from selected services, not client input. */
export interface PosSetupRequirement {
  readonly kind: PosSetupEvidenceKind;
  readonly allowedSources: readonly PosSetupEvidenceSource[];
  readonly maxAgeMs: number;
}

export interface PosSetupReadiness {
  readonly ready: boolean;
  readonly blockers: readonly PosSetupEvidenceKind[];
  readonly invalidPolicy: boolean;
}

/** Evidence freshness and target matching; this does not authenticate the evidence. */
export function evaluatePosSetupReadiness(input: {
  readonly target: PosSetupTarget;
  readonly enrollment: PosDeviceEnrollment;
  readonly configurationFingerprint: string;
  readonly requirements: readonly PosSetupRequirement[];
  readonly evidence: readonly PosSetupEvidence[];
  readonly nowMs: number;
}): PosSetupReadiness {
  const {
    target,
    enrollment,
    configurationFingerprint,
    requirements,
    evidence,
    nowMs,
  } = input;
  const invalidPolicy =
    !Number.isFinite(nowMs) ||
    requirements.length === 0 ||
    !target.organizationId ||
    !target.registerId ||
    !target.deviceId ||
    !configurationFingerprint ||
    enrollment.status !== "ACTIVE" ||
    !enrollment.enrollmentId ||
    !Number.isSafeInteger(enrollment.generation) ||
    enrollment.generation < 1 ||
    enrollment.organizationId !== target.organizationId ||
    enrollment.registerId !== target.registerId ||
    enrollment.deviceId !== target.deviceId ||
    requirements.some(
      (item) =>
        !Number.isFinite(item.maxAgeMs) ||
        item.maxAgeMs <= 0 ||
        item.allowedSources.length === 0,
    );
  if (invalidPolicy)
    return {
      ready: false,
      blockers: requirements.map((item) => item.kind),
      invalidPolicy: true,
    };

  const blockers = requirements
    .filter((requirement) => {
      // Latest eligible observation wins: a later FAIL/WAITING must invalidate an older PASS.
      const latest = evidence
        .filter((item) => {
          const observed = Date.parse(item.observedAt);
          const received = Date.parse(item.receivedAt);
          return (
            item.enrollmentId === enrollment.enrollmentId &&
            item.enrollmentGeneration === enrollment.generation &&
            item.kind === requirement.kind &&
            requirement.allowedSources.includes(item.source) &&
            item.organizationId === target.organizationId &&
            item.registerId === target.registerId &&
            item.deviceId === target.deviceId &&
            item.configurationFingerprint === configurationFingerprint &&
            Number.isFinite(observed) &&
            Number.isFinite(received) &&
            observed <= received &&
            received <= nowMs
          );
        })
        .sort(
          (left, right) =>
            Date.parse(right.observedAt) - Date.parse(left.observedAt) ||
            Date.parse(right.receivedAt) - Date.parse(left.receivedAt),
        );
      const newest = latest[0];
      return (
        !newest ||
        newest.result !== "PASS" ||
        nowMs - Date.parse(newest.observedAt) > requirement.maxAgeMs ||
        latest.some(
          (item) =>
            Date.parse(item.observedAt) === Date.parse(newest.observedAt) &&
            Date.parse(item.receivedAt) === Date.parse(newest.receivedAt) &&
            item.result !== "PASS",
        )
      );
    })
    .map((requirement) => requirement.kind);
  return { ready: blockers.length === 0, blockers, invalidPolicy: false };
}

export interface PosDeviceHealthSnapshot extends PosSetupTarget {
  readonly schemaVersion: 1;
  readonly reportId: string;
  readonly sequence: number;
  readonly enrollmentGeneration: number;
  readonly observedAt: string;
  readonly softwareVersion: string;
  readonly configurationFingerprint: string;
  readonly services: readonly {
    readonly service: PosSetupService;
    readonly health: PosServiceHealth;
    readonly observedAt: string;
    readonly issueCode: string | null;
  }[];
}

export interface PosCashierIssue extends PosSetupTarget {
  readonly id: string;
  readonly service: PosSetupService;
  readonly code: string;
  readonly severity: "INFO" | "WARNING" | "ERROR";
  readonly status: "OPEN" | "RESOLVED";
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly resolvedAt: string | null;
  readonly correlationId: string;
}

/** Pure guard only. Persistence/CAS and operation recording must share a transaction in M1. */
export function evaluatePosSetupWrite(input: {
  readonly expectedRevision: number;
  readonly currentRevision: number;
  readonly payloadFingerprint: string;
  readonly existingOperation: {
    readonly payloadFingerprint: string;
    readonly resultId: string;
  } | null;
}): "APPLY" | "REUSE_RESULT" | "CONFLICT" {
  if (!input.payloadFingerprint) return "CONFLICT";
  if (input.existingOperation)
    return input.existingOperation.payloadFingerprint ===
      input.payloadFingerprint
      ? "REUSE_RESULT"
      : "CONFLICT";
  return Number.isSafeInteger(input.expectedRevision) &&
    input.expectedRevision >= 0 &&
    input.expectedRevision === input.currentRevision
    ? "APPLY"
    : "CONFLICT";
}

/** A READY transition additionally requires evaluatePosSetupReadiness on trusted server evidence. */
export function canTransitionPosSetup(
  from: PosSetupStatus,
  to: PosSetupStatus,
): boolean {
  const allowed: Readonly<Record<PosSetupStatus, readonly PosSetupStatus[]>> = {
    DRAFT: ["IN_PROGRESS", "CANCELLED"],
    IN_PROGRESS: ["WAITING_USER", "BLOCKED", "READY", "CANCELLED"],
    WAITING_USER: ["IN_PROGRESS", "CANCELLED"],
    BLOCKED: ["IN_PROGRESS", "CANCELLED"],
    READY: ["IN_PROGRESS"],
    CANCELLED: [],
  };
  return allowed[from].includes(to);
}

/** Finalization combines server-derived required steps with authenticated evidence readiness. */
export function canFinalizePosSetup(input: {
  readonly status: PosSetupStatus;
  readonly steps: Readonly<Record<PosSetupStep, PosSetupStepStatus>>;
  readonly requiredSteps: readonly PosSetupStep[];
  readonly readiness: PosSetupReadiness;
}): boolean {
  return (
    input.status === "IN_PROGRESS" &&
    input.requiredSteps.length > 0 &&
    input.requiredSteps.every((step) => input.steps[step] === "COMPLETED") &&
    input.readiness.ready &&
    !input.readiness.invalidPolicy
  );
}
