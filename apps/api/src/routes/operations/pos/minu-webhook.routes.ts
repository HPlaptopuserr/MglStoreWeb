import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { applyMinuCardResult } from "../../../services/minu-card-reconciliation";
import { authenticateMinuWebhook, minuWebhookUpdate, parseMinuWebhook } from "../../../services/minu-card-webhook";

const router: ExpressRouter = Router();

router.post("/pos/payments/minu/webhook", async (req, res) => {
  const username = process.env.MINU_AGENT_WEBHOOK_USERNAME;
  const password = process.env.MINU_AGENT_WEBHOOK_PASSWORD;
  if (!username || !password) return res.status(503).json({ code: "WEBHOOK_NOT_CONFIGURED" });
  if (!authenticateMinuWebhook(req.get("authorization"), username, password)) {
    res.setHeader("WWW-Authenticate", 'Basic realm="Minu Agent"');
    return res.status(401).json({ code: "UNAUTHORIZED" });
  }
  const body: unknown = req.body;
  const entity = parseMinuWebhook(body);
  if (!entity) return res.status(400).json({ code: "INVALID_WEBHOOK" });
  try {
    const attempts = await prisma.cardPaymentAttempt.findMany({
      where: { AND: [
        { providerPayload: { path: ["provider"], equals: "MINU_AGENT" } },
        { providerPayload: { path: ["invoice"], equals: entity.invoice } },
      ] }, take: 2,
    });
    if (!attempts.length) return res.status(404).json({ code: "INVOICE_NOT_FOUND" });
    if (attempts.length !== 1) return res.status(409).json({ code: "AMBIGUOUS_INVOICE" });
    const amount = (body as Record<string, unknown>).amount;
    let update: ReturnType<typeof minuWebhookUpdate>;
    try {
      update = minuWebhookUpdate(attempts[0], entity, amount);
    } catch {
      return res.status(409).json({ code: "WEBHOOK_PAYMENT_MISMATCH" });
    }
    const saved = await applyMinuCardResult(attempts[0], update.result, update.data, "WEBHOOK");
    // A concurrent poll may have changed updatedAt. Ask Minu to retry rather
    // than acknowledge and lose an otherwise authoritative terminal outcome.
    if (update.data && saved.status !== update.data.status) {
      res.setHeader("Retry-After", "1");
      return res.status(503).json({ code: "RETRY_WEBHOOK" });
    }
    return res.json({ status: "000" });
  } catch {
    console.warn("[pos card] Minu webhook persistence failed");
    return res.status(503).json({ code: "RETRY_WEBHOOK" });
  }
});

export default router;
