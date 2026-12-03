import { SohError } from "./policy";

export const LOCAL_MINU_MERCHANT = "MOCK-SOH-001";

export function isLocalMinuMerchant(code: string) {
  return code === LOCAL_MINU_MERCHANT;
}

export function requireLocalMinu(associationId: string) {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.MGL_LOCAL_DEV !== "true" ||
    process.env.SOH_LOCAL_MINU_ASSOCIATION_ID !== associationId
  ) {
    throw new SohError(403, "Энэ Minu mock код зөвхөн тохируулсан localhost СӨХ-д ажиллана.");
  }
}

export function validateLocalMinu(associationId: string, password: string) {
  requireLocalMinu(associationId);
  const expected = process.env.SOH_LOCAL_MINU_PASSWORD;
  if (!expected || password !== expected)
    throw new SohError(400, "Minu mock нууц үг таарахгүй байна.");
}
