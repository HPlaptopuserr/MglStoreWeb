import { API, adminFetch } from "@/lib/api";
import type {
  PosSetupMode,
  PosSetupSession,
  PosSetupServices,
  PosSetupStep,
  PosServiceHealth,
} from "@mgl/types";

export interface SetupBranch {
  id: string;
  name: string;
}
export interface SetupRegister {
  id: string;
  name: string;
  branchId: string | null;
  mode: PosSetupMode;
  activationStatus: string;
  isActive: boolean;
  ebarimtPosNo?: string | null;
  ebarimtMerchantTin?: string | null;
  ebarimtMerchantName?: string | null;
  posApiUrl?: string | null;
}
export interface SetupContext {
  organization: { id: string; name: string };
  branches: SetupBranch[];
  registers: SetupRegister[];
  sessions: PosSetupSession[];
  installer: {
    available: boolean;
    url?: string | null;
    sha256?: string | null;
    version?: string | null;
  };
}
export interface SetupIssue {
  id: string;
  code: string;
  severity: string;
  status: string;
  lastSeenAt: string;
  service?: string;
  nextAction?: string;
}
export interface SetupView {
  suggestedServices?: PosSetupServices;
  currentPayments?: {
    qr: { connected: boolean; scope: "REGISTER" | "ORGANIZATION" | null };
  };
  session: PosSetupSession;
  readiness: {
    ready: boolean;
    blockers: readonly string[];
    invalidPolicy?: boolean;
  };
  device: {
    id?: string;
    status: string;
    lastSeenAt?: string | null;
    softwareVersion?: string | null;
    os?: string;
  } | null;
  issues: SetupIssue[];
  paymentPreview?: {
    diffHash: string;
    changes: { field: string; before: string; after: string }[];
  };
  preparation: {
    productCount?: number;
    menuItemCount?: number;
    tableCount?: number;
    cashierCount?: number;
    kitchenItemCount?: number;
    chefCount?: number;
    takeawayOnly?: boolean;
  };
}
export type StepInput =
  | { mode: PosSetupMode }
  | {
      branchId?: string;
      branchName?: string;
      registerId?: string;
      registerName?: string;
    }
  | PosSetupServices
  | {
      posApiUrl: string;
      merchantTin: string;
      merchantName: string;
      posNo: string;
    }
  | { printed: boolean }
  | { takeawayOnly: boolean }
  | Record<string, never>;
export interface MonitorRow {
  organizationId: string;
  organizationName: string;
  branchName: string | null;
  registerId: string;
  registerName: string;
  mode: string;
  setupStatus: string;
  health: PosServiceHealth;
  lastSeenAt: string | null;
  softwareVersion: string | null;
  issues: SetupIssue[];
  services: {
    service: string;
    health: PosServiceHealth;
    observedAt?: string | null;
    issueCode?: string | null;
  }[];
}
export interface MonitorAlertGroup {
  branchName: string;
  count: number;
  registerIds: string[];
  code: "BRANCH_OFFLINE";
}
export interface MonitorList {
  rows: MonitorRow[];
  alertGroups?: MonitorAlertGroup[];
  nextCursor?: string | null;
}

export class SetupApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
export async function setupRequest<T>(
  path: string,
  body?: unknown,
  method = "POST",
): Promise<T> {
  const response = await adminFetch(
    `${API}${path}`,
    body === undefined
      ? undefined
      : {
          method,
          headers: {
            "Content-Type": "application/json",
            ...(typeof body === "object" &&
            body !== null &&
            "operationId" in body &&
            typeof body.operationId === "string"
              ? { "Idempotency-Key": body.operationId }
              : {}),
          },
          body: JSON.stringify(body),
        },
  );
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof data === "object" &&
      data !== null &&
      "message" in data &&
      typeof data.message === "string"
        ? data.message
        : `Хүсэлт амжилтгүй (${response.status})`;
    const code =
      typeof data === "object" &&
      data !== null &&
      "code" in data &&
      typeof data.code === "string"
        ? data.code
        : undefined;
    throw new SetupApiError(message, response.status, code);
  }
  return data as T;
}
export const setupBase = (id: string) =>
  `/admin/partners/${encodeURIComponent(id)}/pos-setup`;
export const stepOrder: readonly PosSetupStep[] = [
  "BUSINESS",
  "REGISTER",
  "SERVICES",
  "DEVICE",
  "INTEGRATIONS",
  "SALES_PREPARATION",
  "VERIFICATION",
];
export const stepLabels: Record<PosSetupStep, string> = {
  BUSINESS: "Үйл ажиллагаа",
  REGISTER: "Салбар ба касс",
  SERVICES: "Үйлчилгээ, төлбөр",
  DEVICE: "Төхөөрөмж холбох",
  INTEGRATIONS: "eBarimt ба төлбөр",
  SALES_PREPARATION: "Борлуулалтын бэлтгэл",
  VERIFICATION: "Принтер ба дуусгах",
};
export const statusLabels: Record<string, string> = {
  NONE: "Эхлээгүй",
  OPEN: "Нээлттэй",
  RESOLVED: "Шийдэгдсэн",
  DRAFT: "Ноорог",
  IN_PROGRESS: "Тохируулж байна",
  WAITING_USER: "Баталгаажуулалт хүлээж байна",
  BLOCKED: "Саадтай",
  READY: "Тохиргоо дууссан",
  CANCELLED: "Цуцалсан",
  NOT_STARTED: "Эхлээгүй",
  FAILED: "Алдаа",
  COMPLETED: "Дууссан",
  SKIPPED: "Шаардлагагүй",
  NEEDS_RECHECK: "Дахин шалгах",
  HEALTHY: "Хэвийн",
  ATTENTION: "Анхаарах",
  ERROR: "Алдаатай",
  OFFLINE: "Холболтгүй",
  UNKNOWN: "Тодорхойгүй",
  NOT_CONFIGURED: "Тохируулаагүй",
  NOT_APPLICABLE: "Хамаарахгүй",
  ACTIVE: "Холбогдсон",
  REVOKED: "Холболт цуцалсан",
  DEVICE_HEALTH: "Төхөөрөмжийн шинэ мэдээлэл",
  STARTUP_VERIFIED: "Асалтын шалгалт",
  POSAPI_MERCHANT: "POS дугаар, мерчантын баталгаа",
  PAYMENT_CONFIGURATION: "Төлбөрийн тохиргоо",
  SALES_PREPARATION: "Борлуулалтын бэлтгэл",
  PRINT_CONFIRMED: "Принтерийн бодит хэвлэлт",
};
export function displayStatus(value: string): string {
  return statusLabels[value] ?? value;
}
export function displayTime(value?: string | null): string {
  if (!value) return "Мэдээлэл ирээгүй";
  const time = new Date(value);
  return Number.isNaN(time.getTime())
    ? "Тодорхойгүй"
    : time.toLocaleString("mn-MN");
}

/** No production cashier hostname is guessed; deployments must configure it. */
export function getCashierUrl(): string | null {
  const configured =
    process.env.NEXT_PUBLIC_POS_URL ||
    (process.env.NODE_ENV === "development" ? "http://localhost:3006/pos" : "");
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.pathname === "/") url.pathname = "/pos";
    return url.toString();
  } catch {
    return null;
  }
}

export interface OrganizationOperationFeature {
  key: string;
  label: string;
  description: string;
  enabled: boolean | null;
  scope: "ORGANIZATION" | "REGISTER" | "ACTION";
  health: string;
  observedAt: string | null;
  source: string;
  issueCode: string | null;
  detail: string;
  editable: boolean;
  registerId?: string;
  actionPath?: string;
}
export interface OrganizationOperationLog {
  id: string;
  service: string;
  severity: string;
  code: string;
  message: string;
  observedAt: string;
  source: string;
  registerId?: string;
  correlationId?: string;
  occurrences?: number;
}
export interface PartnerOperations {
  organization: { id: string; name: string };
  revision: string;
  features: OrganizationOperationFeature[];
  bridge: {
    registerId: string;
    registerName: string;
    state: string;
    lastSeenAt: string | null;
    terminalConnected: boolean | null;
    terminalId: string | null;
    serialPath: string | null;
    version: string | null;
    lastError: string | null;
    hasUnresolvedOperation: boolean;
  }[];
  shifts: {
    id: string;
    registerId: string;
    registerName: string;
    mode: "RETAIL" | "RESTAURANT" | "SELF_SERVICE";
    cashierName: string;
    openedAt: string;
    status: string;
  }[];
  members: { active: number; max: number | null };
  logs: OrganizationOperationLog[];
  logCursor?: string | null;
}
