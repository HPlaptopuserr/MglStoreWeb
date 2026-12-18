import { isFullAdmin } from "@mgl/types";
import type { AuthUser } from "@/lib/auth-context";

export function canManageStorefrontProducts(
  user: AuthUser | null,
  organizationId: string,
): boolean {
  if (!user) return false;
  if (isFullAdmin(user.role)) return true;

  const role = user.organizations
    ? user.organizations.find(
        (organization) => organization.id === organizationId,
      )?.role
    : user.organizationId === organizationId
      ? user.orgRole
      : null;
  return role === "OWNER" || role === "ADMIN";
}
