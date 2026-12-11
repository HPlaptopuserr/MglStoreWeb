import crypto from "node:crypto";
export const operationsFeatures = [
  "POS",
  "RESTAURANT",
  "QR_MENU",
  "KITCHEN_DISPLAY",
  "QR_PAYMENT",
  "EBARIMT",
  "CARD",
  "MOBILE_API",
  "ATTENDANCE",
  "MANUAL_ATTENDANCE",
  "STAFF_INVITES",
  "SALES",
  "INVENTORY",
  "ORDERS",
  "TASKS",
] as const;
export type OperationsFeature = (typeof operationsFeatures)[number];
export function parseOperationsChange(value: unknown, key: string) {
  const body =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  if (
    !operationsFeatures.includes(key as OperationsFeature) ||
    typeof body.enabled !== "boolean" ||
    typeof body.expectedRevision !== "string" ||
    !/^[a-f0-9]{64}$/.test(body.expectedRevision) ||
    (body.registerId !== undefined &&
      (typeof body.registerId !== "string" || body.registerId.length > 128))
  )
    return null;
  return {
    key: key as OperationsFeature,
    enabled: body.enabled,
    expectedRevision: body.expectedRevision,
    registerId:
      typeof body.registerId === "string" ? body.registerId : undefined,
  };
}
export function operationsRevision(value: unknown) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex");
}
/** Only bounded, redacted operational text; never serialize provider payloads/receipts. */
export function operationalMessage(value: unknown, fallback: string) {
  if (typeof value !== "string" || !value.trim()) return fallback;
  if (/[\{\}\[\]]/.test(value)) return fallback;
  return value
    .replace(/(?:https?:\/\/)[^\s]+/gi, "[URL]")
    .replace(/(?:bearer\s+)[\w.\-]+/gi, "Bearer [REDACTED]")
    .replace(
      /(password|secret|token|api[_-]?key|authorization|pan|cvv)\s*[:=]\s*[^\s,;]+/gi,
      "$1=[REDACTED]",
    )
    .replace(/\b\d{12,19}\b/g, "[REDACTED]")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 300);
}
export function recentObservationHealth(
  event: { severity: string; observedAt: Date } | undefined,
  enabled: boolean | null,
  now = Date.now(),
) {
  if (enabled === false) return "NOT_CONFIGURED";
  if (!event || now - event.observedAt.getTime() > 180_000) return "UNKNOWN";
  return event.severity === "ERROR"
    ? "ERROR"
    : event.severity === "WARNING"
      ? "ATTENTION"
      : "HEALTHY";
}

/** Payment evidence, not age, determines whether a till needs reconciliation. */
export function cardOperationIssue(status: string) {
  if (status === "APPROVED")
    return {
      severity: "WARNING",
      code: "CARD_APPROVED_SALE_MISSING",
      message:
        "Картын төлбөр батлагдсан боловч борлуулалттай холбогдоогүй. Өмнөх төлбөрөөр гүйлгээгээ дуусгана уу. Дахин мөнгө татахгүй.",
    };
  if (status === "DECLINED")
    return {
      severity: "INFO",
      code: "CARD_DECLINED",
      message:
        "Картын төлбөр татгалзсан хариутай. Энэ нь хүлээгдэж буй төлбөрийн түгжээ биш.",
    };
  return {
    severity: "WARNING",
    code: "CARD_PAYMENT_UNRESOLVED",
    message:
      "Картын эцсийн үр дүн тодорхойгүй. Банкны төлөвийг тулгана уу; хугацаа өнгөрсөн нь цуцлалтын баталгаа болохгүй.",
  };
}
