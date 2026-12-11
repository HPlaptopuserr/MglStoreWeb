import {
  Router,
  type Request,
  type Response,
  type Router as ExpressRouter,
} from "express";
import { requireAdminUser } from "./_shared";
import {
  assertPosOnboardingEnabled,
  PosDeviceError,
} from "../../../services/pos-device";
import { BridgePairingError } from "../../../services/pos-bridge-keys";
import {
  PosSetupError,
  parseIdempotencyKey,
  parseRevision,
} from "../../../services/pos-setup/pos-setup.policy";
import { saveBusinessStep } from "../../../services/pos-setup/pos-setup.service";
import {
  getSetupContext,
  getSetupIntegrationView,
  saveSetupIntegration,
  saveSetupRegister,
  issueSetupEnrollment,
  finalizeSetup,
  confirmSetupPayment,
  type IntegrationMutation,
} from "../../../services/pos-setup/pos-setup.steps";

const router: ExpressRouter = Router();
const BASE = "/admin/partners/:organizationId/pos-setup";
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const param = (req: Request, name: string) => String(req.params[name] ?? "");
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
      await handler(req, res, { id: actor.id, ip: req.ip ?? null });
    } catch (error: unknown) {
      if (error instanceof PosSetupError || error instanceof PosDeviceError)
        return res.status(error.status).json({
          code: error.code,
          message: error.message,
          ...(error instanceof PosSetupError ? error.details : {}),
        });
      if (error instanceof BridgePairingError)
        return res
          .status(error.status)
          .json({ code: "PAYMENT_GUARD", message: error.message });
      console.error(
        "[pos-setup-integration] request failed",
        error instanceof Error ? error.name : "UnknownError",
      );
      return res.status(500).json({
        code: "INTERNAL",
        message: "Кассын тохиргоог хадгалж чадсангүй",
      });
    }
  };
}
function mutation(
  req: Request,
  actor: { id: string; ip: string | null },
): IntegrationMutation {
  const body = object(req.body);
  return {
    organizationId: param(req, "organizationId"),
    sessionId: param(req, "sessionId"),
    expectedRevision: parseRevision(body.expectedRevision),
    idempotencyKey: parseIdempotencyKey(
      req.header("Idempotency-Key") ?? body.operationId,
    ),
    actor,
  };
}
router.get(
  `${BASE}/context`,
  admin(async (req, res) =>
    res.json(await getSetupContext(param(req, "organizationId"))),
  ),
);
router.get(
  `${BASE}/sessions/:sessionId`,
  admin(async (req, res) =>
    res.json(
      await getSetupIntegrationView(
        param(req, "organizationId"),
        param(req, "sessionId"),
      ),
    ),
  ),
);
router.patch(
  `${BASE}/sessions/:sessionId`,
  admin(async (req, res, actor) => {
    const common = mutation(req, actor);
    const body = object(req.body);
    const input = object(body.input);
    if (body.step === "BUSINESS")
      return res.json(await saveBusinessStep({ ...common, stepInput: input }));
    if (body.step === "REGISTER")
      return res.json(await saveSetupRegister({ ...common, input }));
    if (body.step === "DEVICE")
      return res.json(
        await getSetupIntegrationView(common.organizationId, common.sessionId),
      );
    return res.json(
      await saveSetupIntegration({
        ...common,
        step: typeof body.step === "string" ? body.step : "",
        input,
      }),
    );
  }),
);
router.post(
  `${BASE}/sessions/:sessionId/payment-config/confirm`,
  admin(async (req, res, actor) =>
    res.json(
      await confirmSetupPayment({
        ...mutation(req, actor),
        diffHash: req.body?.diffHash,
      }),
    ),
  ),
);
router.post(
  `${BASE}/sessions/:sessionId/enrollment-code`,
  admin(async (req, res, actor) =>
    res.json(await issueSetupEnrollment(mutation(req, actor))),
  ),
);
router.post(
  `${BASE}/sessions/:sessionId/finalize`,
  admin(async (req, res, actor) =>
    res.json(await finalizeSetup(mutation(req, actor))),
  ),
);
export default router;
