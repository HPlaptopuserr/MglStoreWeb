import { groupOfflineRegisters } from "../../../services/pos-monitor.policy";
import { Router, type Router as ExpressRouter } from "express";
import rateLimit from "express-rate-limit";
import { prisma } from "@mgl/database";
import { requireAdminUser } from "./_shared";
import {
  assertPosOnboardingEnabled,
  enrollPosDevice,
  getDeviceSetupState,
  issuePosDeviceCode,
  PosDeviceError,
  recordPosDeviceReport,
  revokePosDevice,
} from "../../../services/pos-device";
import { publicBridgeStatus } from "../../../services/pos-bridge-pairing";
const router: ExpressRouter = Router();
const limit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
});
function failure(error: unknown) {
  return {
    status: error instanceof PosDeviceError ? error.status : 500,
    code: error instanceof PosDeviceError ? error.code : "POS_DEVICE_ERROR",
    message:
      error instanceof PosDeviceError
        ? error.message
        : "Кассын төхөөрөмжийн үйлдэл амжилтгүй боллоо",
  };
}
router.use(
  ["/pos/devices", "/admin/pos-monitor", "/admin/pos-registers/:id/device"],
  (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      assertPosOnboardingEnabled();
      next();
    } catch (error) {
      const f = failure(error);
      res.status(f.status).json(f);
    }
  },
);
router.post("/pos/devices/enroll", limit, async (req, res) => {
  try {
    return res.status(201).json(await enrollPosDevice(req.body));
  } catch (error) {
    const f = failure(error);
    return res.status(f.status).json(f);
  }
});
router.post("/pos/devices/report", limit, async (req, res) => {
  try {
    if (
      typeof req.body?.body !== "string" ||
      typeof req.body?.signature !== "string"
    )
      throw new PosDeviceError(400, "INVALID_REPORT");
    return res
      .status(202)
      .json(await recordPosDeviceReport(req.body.body, req.body.signature));
  } catch (error) {
    const f = failure(error);
    return res.status(f.status).json(f);
  }
});
router.get("/admin/pos-registers/:id/device", async (req, res) => {
  if (!(await requireAdminUser(req, res))) return;
  try {
    const {
      evidence: _,
      enrollment: __,
      ...state
    } = await getDeviceSetupState(String(req.params.id));
    return res.json(state);
  } catch (error) {
    const f = failure(error);
    return res.status(f.status).json(f);
  }
});
router.post(
  "/admin/pos-registers/:id/device/enrollment-code",
  async (req, res) => {
    const actor = await requireAdminUser(req, res);
    if (!actor) return;
    try {
      return res
        .status(201)
        .json(await issuePosDeviceCode(String(req.params.id), actor.id));
    } catch (error) {
      const f = failure(error);
      return res.status(f.status).json(f);
    }
  },
);
router.delete("/admin/pos-registers/:id/device", async (req, res) => {
  const actor = await requireAdminUser(req, res);
  if (!actor) return;
  try {
    await revokePosDevice(String(req.params.id), actor.id);
    return res.status(204).end();
  } catch (error) {
    const f = failure(error);
    return res.status(f.status).json(f);
  }
});
async function monitorRow(
  register: Awaited<ReturnType<typeof loadRegisters>>[number],
) {
  const state = await getDeviceSetupState(register.id);
  const session = await prisma.posSetupSession.findFirst({
    where: { registerId: register.id, status: { not: "CANCELLED" } },
    orderBy: { updatedAt: "desc" },
  });
  const bridge = publicBridgeStatus(register.bridgeBinding);
  const services = [
    { service: "DEVICE", health: state.device?.status ?? "NOT_CONFIGURED" },
    {
      service: "EBARIMT",
      health: !register.ebarimtEnabled
        ? "NOT_CONFIGURED"
        : state.device?.status !== "HEALTHY"
          ? "UNKNOWN"
          : latestHealth("POSAPI_MERCHANT"),
    },
    {
      service: "CARD",
      health: !register.cardEnabled
        ? "NOT_CONFIGURED"
        : register.cardProviderType === "ANDROID_PGW"
          ? bridge.hasUnresolvedOperation
            ? "ERROR"
            : bridge.state === "CONNECTED"
              ? "HEALTHY"
              : bridge.state === "OFFLINE"
                ? "OFFLINE"
                : "ATTENTION"
          : "UNKNOWN",
    },
    {
      service: "QR",
      health: register.qpayEnabled ? "UNKNOWN" : "NOT_CONFIGURED",
    },
    {
      service: "PRINTER",
      health:
        session?.services &&
        typeof session.services === "object" &&
        !Array.isArray(session.services) &&
        session.services.printer === true
          ? state.device?.status === "HEALTHY"
            ? latestHealth("PRINTER_READY")
            : "UNKNOWN"
          : "NOT_CONFIGURED",
    },
    { service: "BROWSER_APP", health: "UNKNOWN" },
  ];
  function latestHealth(kind: string) {
    const evidence = state.evidence
      .filter(
        (e) =>
          e.kind === kind &&
          e.configurationFingerprint === state.configurationFingerprint,
      )
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
    return !evidence || Date.now() - Date.parse(evidence.observedAt) > 600_000
      ? "UNKNOWN"
      : evidence.result === "PASS"
        ? "HEALTHY"
        : evidence.result === "FAIL"
          ? "ERROR"
          : "ATTENTION";
  }
  const issues = state.issues.map((i) => ({
    ...i,
    lastSeenAt: i.lastSeenAt.toISOString(),
    firstSeenAt: i.firstSeenAt.toISOString(),
    resolvedAt: i.resolvedAt?.toISOString() ?? null,
  }));
  const open = issues.filter((i) => i.status === "OPEN");
  const health =
    state.device?.status === "OFFLINE"
      ? "OFFLINE"
      : open.length
        ? "ERROR"
        : services.some(
              (s) => s.health === "UNKNOWN" || s.health === "ATTENTION",
            )
          ? "ATTENTION"
          : (state.device?.status ?? "NOT_CONFIGURED");
  return {
    organizationId: register.organizationId,
    organizationName: register.organization.name,
    branchName: register.branch.name,
    branchId: register.branchId,
    registerId: register.id,
    registerName: register.name,
    mode: register.mode,
    provider: register.cardProviderType,
    setupStatus: session?.status ?? "NONE",
    health,
    lastSeenAt: state.device?.lastSeenAt ?? null,
    softwareVersion: state.device?.softwareVersion ?? null,
    issues,
    services,
    unresolvedPaymentCount: bridge.hasUnresolvedOperation ? 1 : 0,
    device: state.device,
  };
}
function loadRegisters(organizationId?: string, cursor?: string) {
  return prisma.posRegister.findMany({
    where: { deletedAt: null, ...(organizationId ? { organizationId } : {}) },
    include: {
      organization: { select: { name: true } },
      branch: { select: { name: true } },
      bridgeBinding: true,
    },
    orderBy: { id: "asc" },
    take: 51,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
}
router.get("/admin/pos-monitor/registers", async (req, res) => {
  if (!(await requireAdminUser(req, res))) return;
  try {
    const registers = await loadRegisters(
      typeof req.query.organizationId === "string"
        ? req.query.organizationId
        : undefined,
      typeof req.query.cursor === "string" ? req.query.cursor : undefined,
    );
    const page = registers.slice(0, 50);
    let rows = await Promise.all(page.map(monitorRow));
    if (typeof req.query.status === "string")
      rows = rows.filter((r) => r.health === req.query.status);
    if (typeof req.query.mode === "string")
      rows = rows.filter((r) => r.mode === req.query.mode);
    return res.json({
      rows,
      alertGroups: groupOfflineRegisters(rows),
      nextCursor: registers.length > 50 ? page.at(-1)?.id : null,
    });
  } catch (error) {
    const f = failure(error);
    return res.status(f.status).json(f);
  }
});
router.get("/admin/pos-monitor/registers/:id", async (req, res) => {
  if (!(await requireAdminUser(req, res))) return;
  try {
    const r = await prisma.posRegister.findFirst({
      where: { id: String(req.params.id), deletedAt: null },
      include: {
        organization: { select: { name: true } },
        branch: { select: { name: true } },
        bridgeBinding: true,
      },
    });
    if (!r) throw new PosDeviceError(404, "REGISTER_NOT_FOUND");
    const row = await monitorRow(r);
    return res.json({
      row,
      device: row.device,
      issues: row.issues,
      services: row.services,
    });
  } catch (error) {
    const f = failure(error);
    return res.status(f.status).json(f);
  }
});
export default router;
