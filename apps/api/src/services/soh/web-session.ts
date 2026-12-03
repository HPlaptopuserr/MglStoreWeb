import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";

const audience = "mgl-soh-resident";

function signingKey() {
  // General API token verifiers must never accept an embedded resident token.
  const secret = process.env.JWT_SECRET || "dev-secret-change-me";
  return createHmac("sha256", secret).update(audience).digest();
}

export function createSohWebSession(userId: string, mobileSessionId: string) {
  return jwt.sign({ userId, mobileSessionId }, signingKey(), {
    audience,
    expiresIn: "1d",
  });
}

export function verifySohWebSession(authorization: string | undefined) {
  const [scheme, token] = authorization?.split(" ") ?? [];
  if (scheme !== "Bearer" || !token) return null;

  try {
    const claims = jwt.verify(token, signingKey(), {
      audience,
      algorithms: ["HS256"],
    });
    if (
      typeof claims === "string" ||
      typeof claims.userId !== "string" ||
      typeof claims.mobileSessionId !== "string"
    ) {
      return null;
    }
    return { userId: claims.userId, mobileSessionId: claims.mobileSessionId };
  } catch {
    return null;
  }
}
