import { Router, type Router as ExpressRouter } from "express";
import { requireAdminUser } from "./_shared";
import { PosDeviceError } from "../../../services/pos-device";
import { BridgePairingError } from "../../../services/pos-bridge-keys";
import {
  getOrganizationOperations,
  changeOrganizationOperation,
} from "../../../services/pos-operations";
const router: ExpressRouter = Router();
function failure(error: unknown) {
  if (error instanceof PosDeviceError)
    return { status: error.status, code: error.code, message: error.message };
  if (error instanceof BridgePairingError)
    return {
      status: error.status,
      code: "BRIDGE_CHANGE_BLOCKED",
      message: "Bridge-ийн дуусаагүй үйлдлийг эхлээд тулгана уу",
    };
  return {
    status: 500,
    code: "OPERATIONS_UNAVAILABLE",
    message: "Үйлчилгээний мэдээллийг уншиж чадсангүй. Дахин шинэчилнэ үү.",
  };
}
router.get(
  "/admin/pos-monitor/organizations/:id/operations",
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!(await requireAdminUser(req, res))) return;
    try {
      return res.json(await getOrganizationOperations(String(req.params.id)));
    } catch (error) {
      const result = failure(error);
      return res.status(result.status).json(result);
    }
  },
);
router.patch(
  "/admin/pos-monitor/organizations/:id/operations/features/:key",
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const actor = await requireAdminUser(req, res);
    if (!actor) return;
    try {
      return res.json(
        await changeOrganizationOperation(
          String(req.params.id),
          String(req.params.key),
          req.body,
          actor.id,
        ),
      );
    } catch (error) {
      const result = failure(error);
      return res.status(result.status).json(result);
    }
  },
);
export default router;
