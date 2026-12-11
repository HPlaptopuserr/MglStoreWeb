import crypto from "node:crypto";
import { prisma } from "@mgl/database";
import type { Request, Response, NextFunction } from "express";
import type { ObservedPosService } from "../services/pos-service-gates";

export interface VerifiedPosServiceScope {
  organizationId: string;
  registerId?: string | null;
  service: ObservedPosService;
}
interface Observation extends VerifiedPosServiceScope {
  severity: "INFO" | "WARNING" | "ERROR";
  code: string;
  message: string;
  correlationId: string;
  observedAt: Date;
}
const scopes = new WeakMap<Response, VerifiedPosServiceScope>();
const attached = new WeakSet<Response>();
const codes = new WeakMap<Response, string>();
/** Route code calls this AFTER actual table/branch/register access is verified. Never use request body org IDs. */
export function observePosService(
  res: Response,
  scope: VerifiedPosServiceScope,
): void {
  if (
    !scope.organizationId ||
    scope.organizationId.length > 128 ||
    (scope.registerId && scope.registerId.length > 128)
  )
    throw new Error("Invalid verified service scope");
  scopes.set(res, { ...scope });
}
/** Fixed machine codes only. No error messages or user-entered values may be passed here. */
export function setPosServiceFailureCode(res: Response, code: string): void {
  if (/^[A-Z][A-Z0-9_]{0,63}$/.test(code)) codes.set(res, code);
}
export function buildPosServiceObservation(
  scope: VerifiedPosServiceScope,
  status: number,
  code: string | undefined,
  now = new Date(),
): Observation {
  const safeCode =
    code && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)
      ? code
      : status >= 400
        ? `HTTP_${status}`
        : "HTTP_OK";
  const disabled = safeCode.endsWith("_DISABLED");
  return {
    ...scope,
    severity: disabled
      ? "INFO"
      : status >= 500
        ? "ERROR"
        : status >= 400
          ? "WARNING"
          : "INFO",
    code: safeCode,
    message: disabled
      ? "Үйлчилгээний тохиргоогоор идэвхгүй байна"
      : status >= 500
        ? "Үйлчилгээний хүсэлт серверийн алдаатай дууслаа"
        : status >= 400
          ? "Үйлчилгээний хүсэлт амжилтгүй дууслаа"
          : "Үйлчилгээний хүсэлт амжилттай дууслаа",
    correlationId: crypto.randomUUID(),
    observedAt: now,
  };
}
async function persist(event: Observation): Promise<void> {
  if (
    process.env.POS_ONBOARDING_ENABLED !== "true" &&
    process.env.MGL_LOCAL_DEV !== "true"
  )
    return;
  const minute = Math.floor(event.observedAt.getTime() / 60_000);
  const windowKey = crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        event.organizationId,
        event.registerId ?? null,
        event.service,
        event.code,
        minute,
      ]),
    )
    .digest("hex");
  await prisma.posServiceEvent.upsert({
    where: { windowKey },
    create: { ...event, registerId: event.registerId ?? null, windowKey },
    update: {
      observedAt: event.observedAt,
      occurrences: { increment: 1 },
      correlationId: event.correlationId,
    },
  });
}
/** One persisted row per scope/service/code/minute; occurrences count actual HTTP observations. */
export function createPosServiceObservation(
  recordEvent: (event: Observation) => Promise<void> = persist,
) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (attached.has(res)) {
      next();
      return;
    }
    attached.add(res);
    res.once("finish", () => {
      const scope = scopes.get(res);
      if (!scope) return;
      const event = buildPosServiceObservation(
        scope,
        res.statusCode,
        codes.get(res),
      );
      void recordEvent(event).catch(() =>
        console.warn("[pos-service-observation] Event persistence unavailable"),
      );
    });
    next();
  };
}
export const posServiceObservation = createPosServiceObservation();
