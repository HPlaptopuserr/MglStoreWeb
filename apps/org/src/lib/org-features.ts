import { MEAL_REPORT_ORGANIZATION_ID } from "@mgl/types";
import type { OrgUser } from "@/lib/api";
import type { SelfServiceMode } from "@/lib/org-types";

export const SUPPLY_PRODUCTS_FEATURE_KEY = "supply-products-enabled";
export const SERVICE_POSTS_FEATURE_KEY = "service-posts-enabled";
export const PREORDER_PRODUCTS_FEATURE_KEY = "preorder-products-enabled";
export const SELF_SERVICE_FEATURE_KEY = "self-service-enabled";
export const RESTAURANT_POS_FEATURE_KEY = "restaurant-pos-enabled";
export const SELF_SERVICE_MODE_KEY = "self-service-mode";

const TRUE_VALUES = new Set(["1", "true", "on", "yes"]);

export function isFeatureEnabled(
  settings: Record<string, unknown>,
  featureKey: string,
  organizationId: string,
  defaultEnabled = false,
) {
  const raw = settings[`${featureKey}-${organizationId}`];
  if (raw === undefined || raw === null || raw === "") return defaultEnabled;
  if (typeof raw === "boolean") return raw;
  return TRUE_VALUES.has(String(raw).trim().toLowerCase());
}

export function getSelfServiceMode(
  settings: Record<string, unknown>,
  organizationId: string,
): SelfServiceMode {
  const value = String(
    settings[`${SELF_SERVICE_MODE_KEY}-${organizationId}`] ?? "",
  )
    .trim()
    .toUpperCase();

  return value === "CAFE" ? "CAFE" : "RESTAURANT";
}

export function canViewMealCounts(user?: OrgUser | null) {
  return user?.organizationId === MEAL_REPORT_ORGANIZATION_ID &&
    (user.orgRole === "OWNER" || user.orgRole === "ADMIN" ||
      user.role === "ADMIN" || user.role === "SUPER_ADMIN" ||
      user.capabilities?.includes("POS_CASHIER") === true);
}

export function canManageDiscountProfiles(user?: OrgUser | null) {
  return user?.orgRole === "OWNER" || user?.orgRole === "ADMIN" ||
    user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";
}
