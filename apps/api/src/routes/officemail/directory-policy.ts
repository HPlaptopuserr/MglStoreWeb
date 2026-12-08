import { createHash, timingSafeEqual } from "node:crypto";

export function validDirectoryCredential(
  header: string | undefined,
  secret: string | undefined,
): boolean {
  if (
    !secret ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(secret) ||
    !header?.startsWith("Bearer ")
  )
    return false;
  const supplied = header.slice(7);
  if (supplied.length > 256) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(secret));
}

export function directoryPhone(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 32) return null;
  const normalized = value
    .replace(/[ ()-]/g, "")
    .replace(/^\+?976(?=\d{8}$)/, "");
  return /^\d{8}$/.test(normalized) ? normalized : null;
}
