import { hasEmployeePricing } from "@mgl/types";
import { canManageDiscountProfiles, canViewMealCounts } from "@/lib/org-features";
import {
  Banknote,
  BadgePercent,
  BarChart3,
  Boxes,
  Building2,
  ChefHat,
  ClipboardList,
  Clapperboard,
  Coffee,
  Handshake,
  MonitorSmartphone,
  UtensilsCrossed,
  LayoutDashboard,
  Megaphone,
  Package,
  Settings,
  TimerReset,
  Users,
} from "lucide-react";
import { isCashierOnlyMember, isKitchenOnlyMember } from "@mgl/types";
import { OrgUser } from "@/lib/api";
import { OrgFeatureState } from "@/lib/org-types";
import { canViewWorkforceReport } from "@/lib/workforce-api";

export type OrgNavItem = {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  enabled?: boolean;
};

export function getOrgNavItems(
  features: OrgFeatureState,
  user?: OrgUser | null,
): OrgNavItem[] {
  if (user && isKitchenOnlyMember(user))
    return [
      {
        label: "Гал тогооны дэлгэц",
        href: "/dashboard/kitchen-display",
        icon: ChefHat,
      },
      { label: "Нэгдсэн бараа", href: "/dashboard/supply", icon: Boxes },
      {
        label: "Захиалгын бараа",
        href: "/dashboard/preorder",
        icon: ClipboardList,
      },
    ];
  if (user && isCashierOnlyMember(user)) {
    return [
      {
        label: "Ресторан касс",
        href: "/dashboard/restaurant-pos",
        icon: UtensilsCrossed,
      },
      { label: "Нэгдсэн бараа", href: "/dashboard/supply", icon: Boxes },
      {
        label: "Захиалгын бараа",
        href: "/dashboard/preorder",
        icon: ClipboardList,
      },
    ];
  }
  if (features.selfService) {
    const isCafe = features.selfServiceMode === "CAFE";
    const baristaOnly = isCafe && !features.restaurantPos;
    return [
      {
        label: "Өөртөө үйлчлэх касс",
        href: "/dashboard/self-service",
        icon: MonitorSmartphone,
      },
      ...(!isCafe || features.restaurantPos
        ? [
            {
              label: features.restaurantPos
                ? "Ресторан касс"
                : "Бэлэн мөнгөний касс",
              href: "/dashboard/restaurant-pos",
              icon: Banknote,
            },
          ]
        : []),
      {
        label: baristaOnly ? "Бариста дэлгэц" : "Гал тогооны дэлгэц",
        href: "/dashboard/kitchen-display",
        icon: baristaOnly ? Coffee : ChefHat,
      },
      ...(!isCafe
        ? [
            {
              label: "Гэрээт хоол",
              href: "/dashboard/contract-meals",
              icon: Handshake,
            },
          ]
        : []),
      { label: "Бүтээгдэхүүн", href: "/dashboard/products", icon: Package },
      {
        label: "Түүхий эд материал",
        href: "/dashboard/monthly-supply",
        icon: Boxes,
        enabled:
          user?.orgRole === "OWNER" ||
          user?.orgRole === "ADMIN" ||
          user?.role === "ADMIN" ||
          user?.role === "SUPER_ADMIN",
      },
      ...(isCafe
        ? [
            {
              label: "Өдрийн бараа орлого",
              href: "/dashboard/daily-stock",
              icon: ClipboardList,
            },
          ]
        : []),
      ...(canManageDiscountProfiles(user)
        ? [
            {
              label: isCafe ? "Байнгын хэрэглэгч" : hasEmployeePricing(user?.organizationId) ? "Ажилтны үнэ" : "Ажилтны хөнгөлөлт",
              href: isCafe
                ? "/dashboard/regular-customers"
                : "/dashboard/employee-discounts",
              icon: BadgePercent,
            },
          ]
        : []),
      { label: "Ажилтан ба эрх", href: "/dashboard/members", icon: Users },
      {
        label: "Цаг бүртгэлийн тайлан",
        href: "/dashboard/workforce/attendance",
        icon: TimerReset,
        enabled: canViewWorkforceReport(user?.orgRole, user?.capabilities),
      },
      { label: "Тохиргоо", href: "/dashboard/settings", icon: Settings },
      { label: "Тайлан", href: "/dashboard/reports", icon: BarChart3 },
    ];
  }

  return [
    { label: "Хяналтын самбар", href: "/dashboard", icon: LayoutDashboard },
    {
      label: "Байгууллагын profile",
      href: "/dashboard/profile",
      icon: Building2,
    },
    { label: "Ажилтан ба эрх", href: "/dashboard/members", icon: Users },
    {
      label: "Цаг бүртгэлийн тайлан",
      href: "/dashboard/workforce/attendance",
      icon: TimerReset,
      enabled: canViewWorkforceReport(user?.orgRole, user?.capabilities),
    },
    {
      label: "Үйлчилгээний пост",
      href: "/dashboard/service-posts",
      icon: Megaphone,
      enabled: features.servicePosts,
    },
    { label: "Бүтээгдэхүүн", href: "/dashboard/products", icon: Package },
    {
      label: "Түүхий эд материал",
      href: "/dashboard/monthly-supply",
      icon: Boxes,
      enabled:
        user?.orgRole === "OWNER" ||
        user?.orgRole === "ADMIN" ||
        user?.role === "ADMIN" ||
        user?.role === "SUPER_ADMIN",
    },
    { label: "Reels", href: "/dashboard/reels", icon: Clapperboard },
    {
      label: "Ресторан касс",
      href: "/dashboard/restaurant-pos",
      icon: UtensilsCrossed,
    },
    ...(hasEmployeePricing(user?.organizationId) && canManageDiscountProfiles(user) ? [{
      label: "Ажилтны үнэ", href: "/dashboard/employee-discounts", icon: BadgePercent,
    }] : []),
    ...(canViewMealCounts(user)
      ? [
          {
            label: "Бэлтгэх хоолны тоо",
            href: "/dashboard/contract-meals",
            icon: Handshake,
          },
        ]
      : []),
    {
      label: "Гал тогооны дэлгэц",
      href: "/dashboard/kitchen-display",
      icon: ChefHat,
    },
    {
      label: "Захиалгын бараа",
      href: "/dashboard/preorder",
      icon: ClipboardList,
      enabled: features.preorderProducts,
    },
    {
      label: "Нэгдсэн бараа",
      href: "/dashboard/supply",
      icon: Boxes,
      enabled: features.supplyProducts,
    },
    { label: "Тайлан", href: "/dashboard/reports", icon: BarChart3 },
    { label: "Тохиргоо", href: "/dashboard/settings", icon: Settings },
  ];
}
