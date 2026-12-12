import { isLegacyManualCardConfig } from "../routes/operations/pos/card-terminal-config";
import { isRegisterQrEnabled, registerQrOverrideKey } from "./pos-qr-availability";
import crypto from "node:crypto";
import { prisma, type Prisma } from "@mgl/database";
import {
  assertPosOnboardingEnabled,
  getDeviceSetupState,
  lockPosDeviceRegister,
  PosDeviceError,
} from "./pos-device";
import { publicBridgeStatus } from "./pos-bridge-pairing";
import { assertBridgeCanChange } from "./pos-bridge-keys";
import { validateEnabledEbarimtConfig } from "../routes/operations/pos/ebarimt-config.validation";
import {
  readPosServiceEnabled,
  posServiceSettingKey,
  type ControlledPosService,
} from "./pos-service-gates";
import {
  cardOperationIssue,
  operationsRevision,
  operationalMessage,
  parseOperationsChange,
  recentObservationHealth,
  type OperationsFeature,
} from "./pos-operations.policy";

type Database = Prisma.TransactionClient;
const enabled = (v: string | undefined) =>
  ["true", "1", "yes", "on"].includes((v ?? "").toLowerCase());
const controlled: Partial<Record<OperationsFeature, ControlledPosService>> = {
  QR_MENU: "QR_MENU",
  KITCHEN_DISPLAY: "KITCHEN_DISPLAY",
  MOBILE_API: "MOBILE_API",
  STAFF_INVITES: "STAFF_INVITES",
};
const orgColumns = {
  ATTENDANCE: "businessAttendanceEnabled",
  MANUAL_ATTENDANCE: "businessAttendanceManualEnabled",
  SALES: "businessSalesEnabled",
  INVENTORY: "businessInventoryEnabled",
  ORDERS: "businessOrdersEnabled",
  TASKS: "businessTasksEnabled",
} as const;
const object = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
async function configuration(db: Database, id: string) {
  const organization = await db.organization.findFirst({
    where: { id, deletedAt: null },
  });
  if (!organization) throw new PosDeviceError(404, "ORGANIZATION_NOT_FOUND");
  const [registers, settings] = await Promise.all([
    db.posRegister.findMany({
      where: { organizationId: id, deletedAt: null },
      orderBy: { id: "asc" },
      include: { bridgeBinding: true },
    }),
    db.siteSetting.findMany({
      where: {
        key: {
          in: [
            `pos-enabled-${id}`,
            `restaurant-pos-enabled-${id}`,
            ...Object.values(controlled).map((key) =>
              posServiceSettingKey(id, key!),
            ),
          ],
        },
      },
      orderBy: { key: "asc" },
    }),
  ]);
  const qrSettings = await db.siteSetting.findMany({ where: { key: { in: registers.map(register => registerQrOverrideKey(register.id)) } }, orderBy: { key: "asc" } });
  settings.push(...qrSettings);
  const values = Object.fromEntries(settings.map((s) => [s.key, s.value]));
  const revision = operationsRevision({
    organizationId: id,
    pos: organization.businessPosEnabled,
    attendance: organization.businessAttendanceEnabled,
    manual: organization.businessAttendanceManualEnabled,
    sales: organization.businessSalesEnabled,
    inventory: organization.businessInventoryEnabled,
    orders: organization.businessOrdersEnabled,
    tasks: organization.businessTasksEnabled,
    maxMembers: organization.maxMembers,
    settings: settings.map((s) => [s.key, s.value]),
    registers: registers.map((r) => [
      r.id,
      r.isActive,
      r.activationStatus,
      r.mode,
      r.qpayEnabled,
      r.qpayMerchantId,
      r.qpayTerminalId,
      r.cardEnabled,
      r.cardProviderType,
      r.cardTerminalId,
      r.ebarimtEnabled,
      r.ebarimtPosNo,
      r.ebarimtMerchantTin,
    ]),
  });
  return { organization, registers, values, revision };
}
export interface OperationFeature {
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
export interface OperationLog {
  id: string;
  service: string;
  severity: string;
  code: string;
  message: string;
  observedAt: string;
  source: string;
  registerId?: string | null;
  correlationId?: string;
  occurrences?: number;
}
export async function getOrganizationOperations(id: string) {
  assertPosOnboardingEnabled();
  const config = await configuration(prisma, id);
  const { organization, registers, values, revision } = config;
  const since = new Date(Date.now() - 14 * 86_400_000);
  const [
    events,
    shifts,
    activeMembers,
    menuTables,
    kitchenPending,
    attendance,
    unsettledCards,
    qrEvents,
    taxEvents,
    audits,
  ] = await Promise.all([
    prisma.posServiceEvent.findMany({
      where: { organizationId: id, observedAt: { gte: since } },
      orderBy: { observedAt: "desc" },
      take: 100,
    }),
    prisma.posShift.findMany({
      where: { organizationId: id, status: "OPEN" },
      include: {
        register: { select: { name: true } },
        cashier: { select: { profile: { select: { fullName: true } } } },
      },
      orderBy: { openedAt: "desc" },
      take: 100,
    }),
    prisma.organizationMember.count({
      where: { organizationId: id, isActive: true, deletedAt: null },
    }),
    prisma.restaurantTable.count({
      where: { organizationId: id, isActive: true, qrToken: { not: null } },
    }),
    prisma.kitchenTicket.count({
      where: {
        organizationId: id,
        status: { in: ["NEW", "PREPARING", "READY"] },
      },
    }),
    prisma.attendanceRecord.findFirst({
      where: { organizationId: id },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
    prisma.cardPaymentAttempt.findMany({
      where: {
        organizationId: id,
        consumedAt: null,
        saleReference: null,
        status: { in: ["FAILED", "APPROVED", "PENDING"] },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        registerId: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.qPayInvoice.findMany({
      where: { organizationId: id, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        registerId: true,
        status: true,
        createdAt: true,
        expiresAt: true,
        webhookPayload: true,
      },
    }),
    prisma.posSale.findMany({
      where: {
        organizationId: id,
        createdAt: { gte: since },
        OR: [{ ebarimtError: { not: null } }, { ebarimtStatus: { not: null } }],
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        registerId: true,
        ebarimtStatus: true,
        ebarimtError: true,
        updatedAt: true,
      },
    }),
    prisma.auditLog.findMany({
      where: {
        meta: { path: ["organizationId"], equals: id },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, action: true, meta: true, createdAt: true },
    }),
  ]);
  const logs: OperationLog[] = events.map((e) => ({
    id: e.id,
    service: e.service,
    severity: e.severity,
    code: e.code,
    message: e.message,
    observedAt: e.observedAt.toISOString(),
    source: e.source,
    registerId: e.registerId,
    correlationId: e.correlationId,
    occurrences: e.occurrences,
  }));
  const latest = (service: string, registerId?: string) =>
    events.find(
      (e) =>
        e.service === service &&
        e.source === "HTTP_OBSERVATION" &&
        (!registerId || e.registerId === registerId),
    );
  const features: OperationFeature[] = [];
  function feature(
    key: string,
    label: string,
    description: string,
    on: boolean | null,
    detail: string,
    options: Partial<OperationFeature> = {},
  ) {
    const event = latest(key, options.registerId);
    features.push({
      key,
      label,
      description,
      enabled: on,
      scope: "ORGANIZATION",
      health: recentObservationHealth(event, on),
      observedAt: event?.observedAt.toISOString() ?? null,
      source: event ? "HTTP_OBSERVATION" : "NO_OBSERVATION",
      issueCode: event && event.severity !== "INFO" ? event.code : null,
      detail,
      editable: true,
      ...options,
    });
  }
  feature(
    "POS",
    "Дэлгүүрийн POS",
    "Дэлгүүрийн кассын ашиглах эрх, төхөөрөмжийн холбоос, борлуулалтын урсгал.",
    organization.businessPosEnabled && enabled(values[`pos-enabled-${id}`]),
    `${registers.filter((r) => r.isActive && r.activationStatus === "APPROVED").length} батлагдсан идэвхтэй касс`,
    { actionPath: `/partners/${id}/pos-setup` },
  );
  feature(
    "RESTAURANT",
    "Ресторан касс",
    "Рестораны кассын горимыг нээх, хаах.",
    enabled(values[`restaurant-pos-enabled-${id}`]),
    `${registers.filter((r) => r.mode === "RESTAURANT").length} ресторан касс`,
    { actionPath: `/partners/${id}/pos-setup` },
  );
  feature(
    "QR_MENU",
    "QR menu",
    "Ширээний QR цэс болон шинэ захиалгын хүсэлт.",
    readPosServiceEnabled(values[posServiceSettingKey(id, "QR_MENU")]),
    `${menuTables} идэвхтэй QR ширээ. Байгаа төлбөрийн төлөв шалгах урсгал хаагдахгүй.`,
  );
  feature(
    "KITCHEN_DISPLAY",
    "Гал тогооны дэлгэц",
    "Тогоочийн дэлгэцээр захиалга харах боломж.",
    readPosServiceEnabled(values[posServiceSettingKey(id, "KITCHEN_DISPLAY")]),
    `${kitchenPending} дуусаагүй захиалга хадгалагдсан. Дэлгэцийг хаахад захиалгын төлөв өөрчлөгдөхгүй.`,
  );
  feature(
    "MOBILE_API",
    "Mobile app · кассын API",
    "Mobile POS API-д хандах боломж. Бүх mobile app-ийг унтраах үйлдэл биш.",
    readPosServiceEnabled(values[posServiceSettingKey(id, "MOBILE_API")]),
    "Mobile кассын API-ийн зөвшөөрөл, сүүлийн бодит хүсэлт.",
  );
  feature(
    "ATTENDANCE",
    "Цагийн удирдлага",
    "Ажилтны ирц, ажилласан цагийн боломж.",
    organization.businessAttendanceEnabled,
    attendance
      ? "Сүүлийн ирцийн бүртгэл хадгалагдсан."
      : "Ирцийн бүртгэл хараахан байхгүй.",
    {
      observedAt:
        latest("ATTENDANCE")?.observedAt.toISOString() ??
        attendance?.updatedAt.toISOString() ??
        null,
      source: latest("ATTENDANCE")
        ? "HTTP_OBSERVATION"
        : attendance
          ? "SERVER_RECORD"
          : "NO_OBSERVATION",
    },
  );
  feature(
    "MANUAL_ATTENDANCE",
    "Ирц гараар засах",
    "Гараар ирц бүртгэх боломж; өөрчлөлтүүд workforce түүхэнд хадгалагдана.",
    organization.businessAttendanceManualEnabled,
    "Эрхтэй ажилтны гараар бүртгэх боломж.",
  );
  feature(
    "STAFF_INVITES",
    "Шинэ ажилтан нэмэх эрх",
    "Байгууллагад шинэ ажилтан холбох үйлдлийг зөвшөөрөх эсэх.",
    readPosServiceEnabled(values[posServiceSettingKey(id, "STAFF_INVITES")]),
    `${activeMembers} / ${organization.maxMembers} ажилтан`,
    { actionPath: `/partners/${id}?section=access&action=add-user` },
  );
  feature(
    "ADD_STAFF",
    "Шинэ ажилтан нэмэх",
    "Хэрэглэгч сонгох, байгууллагын эрх олгох хамгаалагдсан форм.",
    null,
    `${activeMembers} идэвхтэй ажилтан`,
    {
      scope: "ACTION",
      editable: false,
      health: "NOT_APPLICABLE",
      source: "SERVER_RECORD",
      actionPath: `/partners/${id}?section=access&action=add-user`,
    },
  );
  for (const [key, label, column] of [
    ["SALES", "Борлуулалтын удирдлага", "businessSalesEnabled"],
    ["INVENTORY", "Бараа, үлдэгдэл", "businessInventoryEnabled"],
    ["ORDERS", "Захиалгын удирдлага", "businessOrdersEnabled"],
    ["TASKS", "Ажлын даалгавар", "businessTasksEnabled"],
  ] as const)
    feature(
      key,
      label,
      "Mobile/business интерфэйсийн одоогийн боломж.",
      organization[column],
      "Боломж нээлттэй эсэх нь runtime алдаагүй гэсэн баталгаа биш.",
    );
  const bridges = [];
  for (const register of registers) {
    const [state] = await Promise.all([getDeviceSetupState(register.id)]);
    const bridge = publicBridgeStatus(register.bridgeBinding);
    bridges.push({
      registerId: register.id,
      registerName: register.name,
      state: bridge.state,
      lastSeenAt: bridge.lastSeenAt,
      terminalConnected: bridge.state === "CONNECTED",
      terminalId: bridge.terminalId,
      serialPath: bridge.serialPath,
      version: bridge.bridgeVersion,
      lastError: bridge.lastError
        ? operationalMessage(
            bridge.lastError,
            "Bridge тайланд алдаа бүртгэгдсэн",
          )
        : null,
      hasUnresolvedOperation: bridge.hasUnresolvedOperation,
    });
    for (const issue of state.issues)
      logs.push({
        id: `device:${issue.id}`,
        service:
          issue.service === "EBARIMT"
            ? "EBARIMT"
            : issue.service === "PRINTER"
              ? "PRINTER"
              : "BRIDGE",
        severity: issue.status === "RESOLVED" ? "INFO" : issue.severity,
        code: issue.code,
        message:
          issue.status === "RESOLVED"
            ? "Алдаа шийдэгдсэн"
            : "Төхөөрөмжийн signed тайланд алдаа бүртгэгдсэн",
        observedAt: issue.lastSeenAt.toISOString(),
        source: "DEVICE_HEARTBEAT",
        registerId: register.id,
        correlationId: issue.correlationId,
        occurrences: issue.occurrences,
      });
    feature(
      "BRIDGE",
      `${register.name} · Bridge / agent`,
      "Төхөөрөмжийн agent болон картын bridge-ийн тусдаа холбоос.",
      register.bridgeBinding?.pairedAt ? true : null,
      `Agent: ${state.device?.status ?? "Холбогдоогүй"} · PGW: ${bridge.state}`,
      {
        scope: "REGISTER",
        registerId: register.id,
        editable: false,
        health:
          bridge.hasUnresolvedOperation ||
          state.issues.some(
            (issue) =>
              issue.status !== "RESOLVED" && issue.severity === "ERROR",
          )
            ? "ERROR"
            : state.device?.status === "OFFLINE" || bridge.state === "OFFLINE"
              ? "OFFLINE"
              : state.device?.status === "HEALTHY" ||
                  bridge.state === "CONNECTED"
                ? "HEALTHY"
                : "UNKNOWN",
        observedAt: state.device?.lastSeenAt ?? bridge.lastSeenAt,
        source: "DEVICE_HEARTBEAT",
        issueCode: bridge.hasUnresolvedOperation ? "PAYMENT_UNRESOLVED" : null,
        actionPath: `/partners/${id}/pos-setup`,
      },
    );
    feature(
      "QR_PAYMENT",
      `${register.name} · QR төлбөр`,
      "QR төлбөрийн тохиргоо болон сүүлийн төлбөрийн үр дүн.",
      await isRegisterQrEnabled(prisma, register),
      "Банкны холболт төлбөрийн үр дүнгээр батлагдана; simulation тусдаа.",
      {
        scope: "REGISTER",
        registerId: register.id,
        actionPath: `/partners/${id}/pos-setup`,
      },
    );
    const manualCard = register.cardProviderType === "MANUAL" || isLegacyManualCardConfig(register);
    const cardIssue = unsettledCards.find(
      (attempt) => attempt.registerId === register.id,
    );
    const cardDiagnostic = cardIssue
      ? cardOperationIssue(cardIssue.status)
      : null;
    feature(
      "CARD",
      `${register.name} · Карт${manualCard ? " · гараар" : " · терминал"}`,
      manualCard ? "Тусдаа карт уншигчаар авсан төлбөрийг касст гараар бүртгэнэ." : "Холбогдсон карт уншигчаар төлбөр авч, терминалын хариугаар баталгаажуулна.",
      register.cardEnabled || isLegacyManualCardConfig(register),
      cardDiagnostic?.message ?? (manualCard
        ? "Карт дарж төлбөрийг гараар бүртгэнэ. Касс терминал руу хүсэлт явуулахгүй."
        : "Терминалын холболтыг Тохируулах хэсгээс шалгана."),
      {
        scope: "REGISTER",
        registerId: register.id,
        health: cardDiagnostic
          ? "ATTENTION"
          : manualCard && (register.cardEnabled || isLegacyManualCardConfig(register))
            ? "MANUAL"
            : register.cardEnabled && bridge.hasUnresolvedOperation
            ? "ERROR"
            : register.cardEnabled &&
                register.cardProviderType === "ANDROID_PGW" &&
                bridge.state === "CONNECTED"
              ? "HEALTHY"
              : register.cardEnabled
                ? "UNKNOWN"
                : "NOT_CONFIGURED",
        observedAt: cardIssue?.updatedAt.toISOString() ?? bridge.lastSeenAt,
        issueCode: cardDiagnostic?.code ?? null,
        source: cardIssue
          ? "TRANSACTION"
          : manualCard ? "CONFIGURATION" : bridge.lastSeenAt
            ? "DEVICE_HEARTBEAT"
            : "NO_OBSERVATION",
        actionPath: `/partners/${id}/pos-setup`,
      },
    );
    const merchant = state.evidence
      .filter(
        (e) =>
          e.kind === "POSAPI_MERCHANT" &&
          e.configurationFingerprint === state.configurationFingerprint,
      )
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
    const latestTax = taxEvents.find(
      (event) => event.registerId === register.id,
    );
    feature(
      "EBARIMT",
      `${register.name} · eBarimt`,
      "PosAPI-ийн POS/TIN тохирол болон баримт илгээх алдаа.",
      register.ebarimtEnabled,
      register.ebarimtPosNo
        ? `POS: ${register.ebarimtPosNo}. POS/TIN тохирол нь баримт амжилттай илгээгдсэнийг батлахгүй.`
        : "POS/TIN тохируулаагүй",
      {
        scope: "REGISTER",
        registerId: register.id,
        health: !register.ebarimtEnabled
          ? "NOT_CONFIGURED"
          : latestTax?.ebarimtError
            ? "ERROR"
            : !merchant ||
                Date.now() - Date.parse(merchant.observedAt) > 600_000
              ? "UNKNOWN"
              : merchant.result === "PASS"
                ? "UNKNOWN"
                : merchant.result === "FAIL"
                  ? "ERROR"
                  : "ATTENTION",
        observedAt: latestTax?.ebarimtError
          ? latestTax.updatedAt.toISOString()
          : (merchant?.observedAt ?? null),
        issueCode: latestTax?.ebarimtError ? "EBARIMT_ISSUANCE_ERROR" : null,
        source: latestTax?.ebarimtError
          ? "TRANSACTION"
          : merchant
            ? "DEVICE_HEARTBEAT"
            : "NO_OBSERVATION",
        actionPath: `/partners/${id}/pos-setup`,
      },
    );
  }
  feature(
    "SHIFT",
    "Ээлжийн төлөв",
    "Нээлттэй ээлж, кассчин, эхэлсэн цаг.",
    null,
    `${shifts.length} нээлттэй ээлж. Хаахдаа кассын мөнгө тулгах урсгалыг ашиглана.`,
    {
      editable: false,
      health: "NOT_APPLICABLE",
      source: "SERVER_RECORD",
      observedAt: shifts[0]?.openedAt.toISOString() ?? null,
      actionPath: `/partners/${id}/pos-setup`,
    },
  );
  for (const attempt of unsettledCards) {
    const diagnostic = cardOperationIssue(attempt.status);
    logs.push({
      id: `card:${attempt.id}`,
      service: "CARD",
      ...diagnostic,
      observedAt: attempt.updatedAt.toISOString(),
      source: "TRANSACTION",
      registerId: attempt.registerId,
      correlationId: attempt.id,
    });
  }
  for (const invoice of qrEvents) {
    const simulated = object(invoice.webhookPayload).simulated === true;
    logs.push({
      id: `qr:${invoice.id}`,
      service: "QR_PAYMENT",
      severity: invoice.status === "EXPIRED" ? "WARNING" : "INFO",
      code: simulated ? "LOCAL_QR_SIMULATION" : `QR_${invoice.status}`,
      message: simulated
        ? "Local simulation; банкны бодит холболтын баталгаа биш"
        : invoice.status === "PENDING"
          ? "QR төлбөрийн баталгаажуулалт хүлээж байна"
          : "QR төлбөрийн төлөв шинэчлэгдсэн",
      observedAt: invoice.createdAt.toISOString(),
      source: "TRANSACTION",
      registerId: invoice.registerId,
      correlationId: invoice.id,
    });
  }
  for (const sale of taxEvents)
    logs.push({
      id: `tax:${sale.id}`,
      service: "EBARIMT",
      severity: sale.ebarimtError ? "ERROR" : "INFO",
      code: sale.ebarimtError
        ? "EBARIMT_ISSUANCE_ERROR"
        : "EBARIMT_STATUS_UPDATED",
      message: operationalMessage(
        sale.ebarimtError,
        "eBarimt баримтын төлөв шинэчлэгдсэн",
      ),
      observedAt: sale.updatedAt.toISOString(),
      source: "TRANSACTION",
      registerId: sale.registerId,
      correlationId: sale.id,
    });
  for (const audit of audits) {
    const meta = object(audit.meta);
    if (
      typeof meta.operation === "string" &&
      /^[A-Z0-9_]{1,80}$/.test(meta.operation)
    )
      logs.push({
        id: `audit:${audit.id}`,
        service:
          typeof meta.service === "string" &&
          /^[A-Z0-9_]{1,80}$/.test(meta.service)
            ? meta.service
            : "POS",
        severity: "INFO",
        code: meta.operation,
        message: "Админы тохиргооны үйлдэл бүртгэгдсэн",
        observedAt: audit.createdAt.toISOString(),
        source: "AUDIT",
        correlationId: audit.id,
      });
  }
  logs.sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  return {
    organization: { id: organization.id, name: organization.name },
    revision,
    features,
    bridge: bridges,
    shifts: shifts.map((s) => ({
      id: s.id,
      registerId: s.registerId,
      mode: s.mode,
      registerName: s.register?.name ?? "Касс сонгоогүй",
      cashierName: s.cashier.profile?.fullName ?? "Кассчин",
      openedAt: s.openedAt.toISOString(),
      status: s.status,
    })),
    members: { active: activeMembers, max: organization.maxMembers },
    logs: logs.slice(0, 100),
  };
}

export async function changeOrganizationOperation(
  id: string,
  key: string,
  body: unknown,
  actorId: string,
) {
  assertPosOnboardingEnabled();
  const input = parseOperationsChange(body, key);
  if (!input) throw new PosDeviceError(422, "INVALID_FEATURE_CHANGE");
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${id} FOR UPDATE`;
    const { organization, registers, values, revision } = await configuration(
      tx,
      id,
    );
    if (input.expectedRevision !== revision)
      throw new PosDeviceError(
        409,
        "OPERATIONS_REVISION_CONFLICT",
        "Тохиргоо өөрчлөгдсөн байна. Дахин шинэчилнэ үү",
      );
    if (
      !input.enabled &&
      ["POS", "RESTAURANT"].includes(input.key) &&
      (await tx.posShift.count({
        where: {
          organizationId: id,
          status: "OPEN",
          mode: input.key === "POS" ? "RETAIL" : "RESTAURANT",
        },
      }))
    )
      throw new PosDeviceError(
        409,
        "OPEN_SHIFT_BLOCKS_DISABLE",
        "Нээлттэй ээлжээ касс дээр тулгаж хаасны дараа унтраана уу",
      );
    if (!input.enabled && ["POS", "RESTAURANT"].includes(input.key)) {
      const affectedRegisters = registers.filter(
        (register) =>
          register.mode === (input.key === "POS" ? "RETAIL" : "RESTAURANT"),
      );
      for (const register of affectedRegisters) {
        await lockPosDeviceRegister(tx, register.id);
        await assertBridgeCanChange(tx, register.id);
      }
      if (
        await tx.qPayInvoice.count({
          where: {
            organizationId: id,
            status: "PENDING",
            OR: [
              {
                registerId: {
                  in: affectedRegisters.map((register) => register.id),
                },
              },
              { registerId: null },
            ],
          },
        })
      )
        throw new PosDeviceError(
          409,
          "PAYMENT_PENDING",
          "Хүлээгдэж буй төлбөрийг эхлээд тулгана уу",
        );
    }
    if (["QR_PAYMENT", "CARD", "EBARIMT"].includes(input.key)) {
      const register = registers.find((r) => r.id === input.registerId);
      if (!register)
        throw new PosDeviceError(404, "REGISTER_NOT_IN_ORGANIZATION");
      await lockPosDeviceRegister(tx, register.id);
      if (input.key === "CARD" && !input.enabled)
        await assertBridgeCanChange(tx, register.id);
      if (
        input.key === "QR_PAYMENT" &&
        !input.enabled &&
        (await tx.qPayInvoice.count({
          where: { registerId: register.id, status: "PENDING" },
        }))
      )
        throw new PosDeviceError(
          409,
          "PAYMENT_PENDING",
          "Хүлээгдэж буй QR төлбөрийг эхлээд тулгана уу",
        );
      if (
        input.enabled &&
        (!register.isActive || register.activationStatus !== "APPROVED")
      )
        throw new PosDeviceError(409, "REGISTER_PENDING_APPROVAL");
      if (
        input.key === "EBARIMT" &&
        input.enabled &&
        (validateEnabledEbarimtConfig({
          enabled: true,
          posApiUrl: register.ebarimtPosApiUrl,
          merchantTin: register.ebarimtMerchantTin,
          posNo: register.ebarimtPosNo,
          merchantName: register.ebarimtMerchantName,
        }) ||
          !/^\d{11,14}$/.test(register.ebarimtMerchantTin ?? "") ||
          !/^\d{1,16}$/.test(register.ebarimtPosNo ?? ""))
      )
        throw new PosDeviceError(
          422,
          "EBARIMT_CONFIGURATION_REQUIRED",
          "Эхлээд PosAPI хаяг, байгууллагын нэр, POS/TIN тохируулна уу",
        );
      if (
        input.key === "QR_PAYMENT" &&
        input.enabled &&
        !(
          register.id.startsWith("local-") &&
          process.env.MGL_LOCAL_DEV === "true" &&
          process.env.POS_ALLOW_SIMULATION === "true"
        ) &&
        !(register.qpayMerchantId || organization.qpayMerchantId)
      )
        throw new PosDeviceError(
          422,
          "QR_CONFIGURATION_REQUIRED",
          "Эхлээд банкны QR merchant тохируулна уу",
        );
      if (input.key === "QR_PAYMENT") {
        const key = registerQrOverrideKey(register.id);
        await tx.siteSetting.upsert({ where: { key }, create: { key, value: String(input.enabled) }, update: { value: String(input.enabled) } });
      }
      await tx.posRegister.update({
        where: { id: register.id },
        data:
          input.key === "QR_PAYMENT"
            ? { qpayEnabled: input.enabled }
            : input.key === "CARD"
              ? {
                  cardEnabled: input.enabled,
                  ...(!register.cardProviderType
                    ? { cardProviderType: "MANUAL" }
                    : {}),
                }
              : { ebarimtEnabled: input.enabled },
      });
    } else if (controlled[input.key]) {
      const settingKey = posServiceSettingKey(id, controlled[input.key]!);
      await tx.siteSetting.upsert({
        where: { key: settingKey },
        create: { key: settingKey, value: String(input.enabled) },
        update: { value: String(input.enabled) },
      });
    } else if (input.key === "POS" || input.key === "RESTAURANT") {
      const settingKey = `${input.key === "POS" ? "pos-enabled" : "restaurant-pos-enabled"}-${id}`;
      await tx.siteSetting.upsert({
        where: { key: settingKey },
        create: { key: settingKey, value: String(input.enabled) },
        update: { value: String(input.enabled) },
      });
      if (input.key === "POS")
        await tx.organization.update({
          where: { id },
          data: { businessPosEnabled: input.enabled },
        });
    } else if (input.key in orgColumns) {
      const column = orgColumns[input.key as keyof typeof orgColumns];
      await tx.organization.update({
        where: { id },
        data: { [column]: input.enabled },
      });
    }
    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "POS_REGISTER_UPDATED",
        meta: {
          organizationId: id,
          registerId: input.registerId ?? null,
          operation: "POS_SERVICE_TOGGLED",
          service: input.key,
          enabled: input.enabled,
        },
      },
    });
    await tx.posServiceEvent.create({
      data: {
        organizationId: id,
        registerId: input.registerId ?? null,
        service: input.key,
        severity: "INFO",
        code: input.enabled ? "SERVICE_ENABLED" : "SERVICE_DISABLED",
        message: input.enabled
          ? "Админ үйлчилгээг нээлээ"
          : "Админ үйлчилгээг хаалаа",
        source: "AUDIT",
        correlationId: crypto.randomUUID(),
        windowKey: crypto.randomUUID(),
      },
    });
  });
  return getOrganizationOperations(id);
}
