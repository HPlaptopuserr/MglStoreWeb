import {
  Router,
  type Request,
  type Response,
  type Router as ExpressRouter,
} from "express";
import { requireAdminUser } from "./_shared";
import integrationRoutes from "./pos-setup-integration.routes";
import {
  PosDeviceError,
  assertPosOnboardingEnabled,
} from "../../../services/pos-device";
import {
  PosSetupError,
  parseIdempotencyKey,
  parseRevision,
} from "../../../services/pos-setup/pos-setup.policy";
import {
  cancelSession,
  createSession,
  listSessions,
  saveBranch,
  saveBusinessStep,
  saveRegister,
} from "../../../services/pos-setup/pos-setup.service";

// One canonical step/readiness implementation; this router adds session CRUD and
// backwards-compatible dedicated branch/register/BUSINESS endpoints.
const router: ExpressRouter = Router();
const BASE = "/admin/partners/:organizationId/pos-setup";
router.use(integrationRoutes);
const param = (req: Request, name: string) => String(req.params[name] ?? "");
const rawKey = (req: Request) =>
  req.header("Idempotency-Key") ?? req.body?.operationId;
const key = (req: Request) => parseIdempotencyKey(rawKey(req));
const optionalKey = (req: Request) => (rawKey(req) ? key(req) : null);
const payload = (req: Request) => {
  const { operationId: _ignored, ...rest } = (req.body ?? {}) as Record<
    string,
    unknown
  >;
  return rest;
};
type Handler = (
  req: Request,
  res: Response,
  actor: { id: string; ip: string | null },
) => Promise<unknown>;
function admin(handler: Handler) {
  return async (req: Request, res: Response) => {
    const actor = await requireAdminUser(req, res);
    if (!actor) return;
    res.setHeader("Cache-Control", "no-store");
    try {
      assertPosOnboardingEnabled();
      return await handler(req, res, { id: actor.id, ip: req.ip ?? null });
    } catch (error: unknown) {
      if (error instanceof PosSetupError || error instanceof PosDeviceError)
        return res
          .status(error.status)
          .json({
            code: error.code,
            message: error.message,
            ...(error instanceof PosSetupError ? error.details : {}),
          });
      console.error(
        "[pos-setup] request failed",
        error instanceof Error ? error.name : "UnknownError",
      );
      return res
        .status(500)
        .json({
          code: "INTERNAL",
          message: "Тохируулгын үйлдэл амжилтгүй боллоо",
        });
    }
  };
}
router.get(
  `${BASE}/sessions`,
  admin(async (req, res) =>
    res.json({
      sessions: await listSessions(param(req, "organizationId"), {
        registerId:
          typeof req.query.registerId === "string"
            ? req.query.registerId
            : undefined,
        status:
          typeof req.query.status === "string" ? req.query.status : undefined,
      }),
    }),
  ),
);
router.post(
  `${BASE}/sessions`,
  admin(async (req, res, actor) => {
    const result = await createSession({
      organizationId: param(req, "organizationId"),
      idempotencyKey: key(req),
      body: payload(req),
      actor,
    });
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  }),
);
router.patch(
  `${BASE}/sessions/:sessionId/steps/BUSINESS`,
  admin(async (req, res, actor) =>
    res.json(
      await saveBusinessStep({
        organizationId: param(req, "organizationId"),
        sessionId: param(req, "sessionId"),
        idempotencyKey: optionalKey(req),
        expectedRevision: parseRevision(req.body?.expectedRevision),
        stepInput: req.body?.input,
        actor,
      }),
    ),
  ),
);
router.post(
  `${BASE}/sessions/:sessionId/branch`,
  admin(async (req, res, actor) =>
    res.json(
      await saveBranch({
        organizationId: param(req, "organizationId"),
        sessionId: param(req, "sessionId"),
        idempotencyKey: key(req),
        expectedRevision: parseRevision(req.body?.expectedRevision),
        body: payload(req),
        actor,
      }),
    ),
  ),
);
router.post(
  `${BASE}/sessions/:sessionId/register`,
  admin(async (req, res, actor) =>
    res.json(
      await saveRegister({
        organizationId: param(req, "organizationId"),
        sessionId: param(req, "sessionId"),
        idempotencyKey: key(req),
        expectedRevision: parseRevision(req.body?.expectedRevision),
        body: payload(req),
        actor,
      }),
    ),
  ),
);
router.post(
  `${BASE}/sessions/:sessionId/cancel`,
  admin(async (req, res, actor) =>
    res.json(
      await cancelSession({
        organizationId: param(req, "organizationId"),
        sessionId: param(req, "sessionId"),
        idempotencyKey: optionalKey(req),
        expectedRevision: parseRevision(req.body?.expectedRevision),
        reason: req.body?.reason,
        actor,
      }),
    ),
  ),
);
export default router;
