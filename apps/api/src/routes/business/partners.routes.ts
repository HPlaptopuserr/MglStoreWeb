import { sharedTaskContentScope } from "../../services/tasks/privacy";
import express, { Router, type Router as ExpressRouter } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import multer from "multer";
import * as XLSX from "xlsx";
import jwt from "jsonwebtoken";
import {
  prisma,
  OnboardingSource,
  OrgStatus,
  OrgType,
  PlatformRole,
} from "@mgl/database";
import type { Prisma } from "@mgl/database";
import bcrypt from "bcryptjs";
import { hasPlatformPermission, parseInvestmentAmount, Permission } from "@mgl/types";
import {
  optionalAuth,
  requireAuth,
  requirePlatformPermission,
  requireAnyPlatformPermission,
  type AuthPayload,
} from "../../middleware/auth";
import { getSupabase, ORG_IMAGES_BUCKET } from "../../lib/supabase";
import { emailService } from "../../services/email/email.service";
import { vendorEmailTemplates } from "../../services/email/templates/vendor-email.templates";
import { syncOwnerPersonalMembershipFromActiveOrgPlan } from "../../services/owner-membership-sync.service";
import { sendPushToUsers } from "../../services/push-notification.service";
import { getPreorderCapacityProgress } from "../../services/preorder-capacity.service";
import { PUBLIC_PRODUCT_STATE_FILTER } from "../../services/product-visibility.service";
import { randomUUID } from "node:crypto";
import { QUALITY_SETTINGS_PREFIX, qualityOrganizationKey, isOrganizationQualityEnabled } from "../../services/quality-network-settings";

import { validateBusinessAppControlPatch } from "../../services/business-app-control-validation";

import {
  getAdminOrganizationConflictMessage,
  saveAdminOrganizationOwnerProfile,
} from "../../services/admin-organization-owner-profile";

import merchantDiagnosticsRouter from "./merchant-diagnostics.routes";

import appControlMembersRouter from "./app-control-members.routes";

import { isPosServiceEnabled } from "../../services/pos-service-gates";
import { observePosService, setPosServiceFailureCode } from "../../middleware/pos-service-observation";

const router: ExpressRouter = Router();
async function staffInvitesAvailable(organizationId: string, res: import("express").Response): Promise<boolean> {
  observePosService(res, { organizationId, service: "STAFF_INVITES" });
  if (await isPosServiceEnabled(organizationId, "STAFF_INVITES")) return true;
  setPosServiceFailureCode(res, "STAFF_INVITES_DISABLED");
  res.status(403).json({ code: "STAFF_INVITES_DISABLED", message: "Шинэ ажилтан нэмэх, урих боломж түр идэвхгүй байна" });
  return false;
}

router.use(appControlMembersRouter);
router.use(merchantDiagnosticsRouter);
const orgImagesDir = path.resolve(__dirname, "../../../uploads/organizations");
if (!fs.existsSync(orgImagesDir)) {
  fs.mkdirSync(orgImagesDir, { recursive: true });
}
router.use("/partners/uploads", express.static(orgImagesDir));

const getExpirySortValue = (value?: Date | string | null) => {
  if (!value) return Number.POSITIVE_INFINITY;
  const time =
    value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
};

const sortProductsByExpiry = <
  T extends {
    createdAt?: Date | string;
    warehouseInventories?: { expiryDate: Date | string | null }[];
  },
>(
  products: T[],
) =>
  [...products].sort((a, b) => {
    const aExpiry = a.warehouseInventories?.[0]?.expiryDate ?? null;
    const bExpiry = b.warehouseInventories?.[0]?.expiryDate ?? null;
    const expiryDiff =
      getExpirySortValue(aExpiry) - getExpirySortValue(bExpiry);
    if (expiryDiff !== 0) return expiryDiff;
    return (
      getExpirySortValue(b.createdAt ?? null) -
      getExpirySortValue(a.createdAt ?? null)
    );
  });

const hasText = (value?: string | null) =>
  String(value || "").trim().length > 0;

const getPartnerPublicInfoScore = (partner: any) => {
  let score = 0;
  if (hasText(partner.logoUrl)) score += 10;
  if (hasText(partner.bannerUrl)) score += 10;
  if (hasText(partner.description)) score += 8;
  if (hasText(partner.shortDescription)) score += 5;
  if ((partner._count?.products || 0) > 0) score += 8;
  if ((partner._count?.servicePosts || 0) > 0) score += 6;
  if ((partner._count?.branches || 0) > 0) score += 5;
  if (partner.subdomainEnabled) score += 4;
  if (partner.isVerified) score += 2;
  if (hasText(partner.businessCategory)) score += 2;
  if (Array.isArray(partner.openingHours) && partner.openingHours.length > 0)
    score += 2;
  if (hasText(partner.deliveryText)) score += 2;
  if (hasText(partner.address)) score += 1;
  if (hasText(partner.phone)) score += 1;
  if (hasText(partner.email)) score += 1;
  return score;
};

const getPartnerInvestmentAmount = (partner: any) =>
  parseInvestmentAmount(partner?.investorProfile?.investmentLevel) || 0;

const compareWebPartners = (a: any, b: any) => {
  const publicInfoDiff =
    getPartnerPublicInfoScore(b) - getPartnerPublicInfoScore(a);
  if (publicInfoDiff !== 0) return publicInfoDiff;

  const investorDiff =
    Number(Boolean(b.investorProfile)) - Number(Boolean(a.investorProfile));
  if (investorDiff !== 0) return investorDiff;

  const investmentDiff =
    getPartnerInvestmentAmount(b) - getPartnerInvestmentAmount(a);
  if (investmentDiff !== 0) return investmentDiff;

  const createdDiff =
    getExpirySortValue(b.createdAt ?? null) -
    getExpirySortValue(a.createdAt ?? null);
  if (createdDiff !== 0) return createdDiff;

  return String(a.name || "").localeCompare(String(b.name || ""), "mn");
};

const sortWebPartners = <T extends any>(partners: T[]) =>
  [...partners].sort(compareWebPartners);

const getStartOfToday = () => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
};

const toBusinessAppControlPayload = (organization: {
  id: string;
  name: string;
  slug: string;
  maxMembers: number;
  businessPosEnabled: boolean;
  businessSalesEnabled: boolean;
  businessOrdersEnabled: boolean;
  businessInventoryEnabled: boolean;
  businessAttendanceEnabled: boolean;
  businessAttendanceManualEnabled: boolean;
  salesRepVendorRestrictionEnabled: boolean;
  businessTasksEnabled: boolean;
  businessDeliveryEnabled: boolean;
  ceoServiceEnabled: boolean;
  ceoAdviceNotificationsEnabled: boolean;
  ceoCalendarRemindersEnabled: boolean;
  ceoWeeklyDigestEnabled: boolean;
  ceoRiskAlertsEnabled: boolean;
  ceoKpiInsightsEnabled: boolean;
  ceoDecisionBriefEnabled: boolean;
  members?: Array<{
    id: string;
    role: string;
    capabilities: string[];
    isPrimary: boolean;
    isActive: boolean;
    createdAt: Date;
    user: {
      id: string;
      email: string | null;
      isActive: boolean;
      passwordHash: string | null;
      lastLoginAt: Date | null;
      profile: { fullName: string | null; phoneNumber: string | null } | null;
    };
  }>;
  _count?: { members?: number };
}) => ({
  id: organization.id,
  name: organization.name,
  slug: organization.slug,
  maxMembers: organization.maxMembers,
  activeMembers: organization._count?.members ?? 0,
  features: {
    pos: organization.businessPosEnabled,
    sales: organization.businessSalesEnabled,
    orders: organization.businessOrdersEnabled,
    inventory: organization.businessInventoryEnabled,
    attendance: organization.businessAttendanceEnabled,
    tasks: organization.businessTasksEnabled,
    delivery: organization.businessDeliveryEnabled,
  },
  ceoService: {
    enabled: organization.ceoServiceEnabled,
    adviceNotifications: organization.ceoAdviceNotificationsEnabled,
    calendarReminders: organization.ceoCalendarRemindersEnabled,
    weeklyDigest: organization.ceoWeeklyDigestEnabled,
    riskAlerts: organization.ceoRiskAlertsEnabled,
    kpiInsights: organization.ceoKpiInsightsEnabled,
    decisionBrief: organization.ceoDecisionBriefEnabled,
  },
  settings: {
    attendanceManual: organization.businessAttendanceManualEnabled,
    restrictSalesRepVendors: organization.salesRepVendorRestrictionEnabled,
  },
  members: organization.members?.map((member) => ({
    ...mapOrganizationLoginMember(member),
    capabilities: member.capabilities,
  })) ?? [],
});

const orgImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
      "application/vnd.oasis.opendocument.spreadsheet",
      "text/csv",
    ];
    const ext = file.originalname.toLowerCase();
    cb(
      null,
      allowed.includes(file.mimetype) ||
        ext.endsWith(".xlsx") ||
        ext.endsWith(".xls") ||
        ext.endsWith(".ods") ||
        ext.endsWith(".csv"),
    );
  },
});

const orgImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    cb(null, allowed.includes(file.mimetype));
  },
});

const categoryLabels: Record<string, string> = {
  retail: "Худалдаа",
  service: "Үйлчилгээ",
  food: "Хоол үйлдвэрлэл",
  other: "Бусад",
};

const partnerLocationAliases: Record<string, string[]> = {
  ulaanbaatar: ["Улаанбаатар", "УБ", "UB", "Ulaanbaatar", "Ulan Bator"],
  erdenet: ["Эрдэнэт", "Орхон", "Erdenet", "Orkhon"],
  darkhan: ["Дархан", "Дархан-Уул", "Darkhan", "Darkhan-Uul"],
  bulgan: ["Булган", "Bulgan"],
  arkhangai: ["Архангай", "Arkhangai"],
  "bayan-ulgii": ["Баян-Өлгий", "Баян Өлгий", "Bayan-Ulgii", "Bayan-Olgii"],
  bayankhongor: ["Баянхонгор", "Bayankhongor"],
  "govi-altai": ["Говь-Алтай", "Говь Алтай", "Govi-Altai"],
  "govi-sumber": ["Говьсүмбэр", "Говьсумбэр", "Govisumber", "Govi-Sumber"],
  dornogovi: ["Дорноговь", "Dornogovi"],
  dornod: ["Дорнод", "Dornod"],
  dundgovi: ["Дундговь", "Dundgovi"],
  zavkhan: ["Завхан", "Zavkhan"],
  uvurkhangai: ["Өвөрхангай", "Ovorhangai", "Uvurkhangai"],
  umnugovi: ["Өмнөговь", "Omnogovi", "Umnugovi"],
  sukhbaatar: ["Сүхбаатар", "Sukhbaatar"],
  selenge: ["Сэлэнгэ", "Selenge"],
  tuv: ["Төв аймаг", "Tuv", "Tov"],
  uvs: ["Увс", "Uvs"],
  khovd: ["Ховд", "Khovd"],
  khuvsgul: ["Хөвсгөл", "Khuvsgul", "Huvsgul"],
  khentii: ["Хэнтий", "Khentii", "Hentii"],
};

const localPartnerLocationKeys = Object.keys(partnerLocationAliases).filter(
  (key) => key !== "ulaanbaatar",
);

// Temporary public catalog hold: keep records intact while showing this location as empty.
const temporarilyEmptyPartnerLocations = new Set(["erdenet"]);

function getPartnerLocationAliases(value: string) {
  const key = value.trim().toLowerCase();
  if (!key) return [];
  if (key === "local") {
    return Array.from(
      new Set(
        localPartnerLocationKeys.flatMap((locationKey) => [
          locationKey,
          locationKey.replace(/[-_]/g, " "),
          ...(partnerLocationAliases[locationKey] ?? []),
        ]),
      ),
    );
  }
  const aliases = partnerLocationAliases[key] ?? [];
  return Array.from(
    new Set(
      [value.trim(), key, key.replace(/[-_]/g, " "), ...aliases].filter(
        Boolean,
      ),
    ),
  );
}

// 500m radius validation removed - branches can now be located at any distance
const VENDOR_APP_URL =
  process.env.VENDOR_APP_URL ||
  (process.env.NODE_ENV === "production"
    ? "https://vendor.mglstore.mn"
    : "http://localhost:3002");
const JWT_SECRET =
  process.env.JWT_SECRET ||
  (process.env.NODE_ENV === "production"
    ? (() => {
        throw new Error("FATAL: JWT_SECRET not set");
      })()
    : "dev-secret-change-me");

type VendorPhoneConfirmToken = {
  purpose: "vendor-login-phone-change";
  organizationId: string;
  userId: string;
  phone: string | null;
};

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function generateUniqueOrganizationSlug(name: string): Promise<string> {
  const baseSlug = slugify(name) || "organization";
  let slug = baseSlug;
  let counter = 0;

  while (true) {
    const exists = await prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });

    if (!exists) return slug;

    counter += 1;
    slug = `${baseSlug}-${counter}`;
  }
}

async function generateUniqueTaxId(prefix = "TEMP"): Promise<string> {
  let taxId = `${prefix}-${Date.now()}`;

  while (true) {
    const exists = await prisma.organization.findUnique({
      where: { taxId },
      select: { id: true },
    });

    if (!exists) return taxId;

    taxId = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  }
}

function generateInviteToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function getInviteTokenExpiry(): Date {
  const now = new Date();
  now.setHours(now.getHours() + 24);
  return now;
}

function normalizeEmail(value?: string | null): string | null {
  const raw = value?.trim().toLowerCase();
  if (!raw || !raw.includes("@")) return null;
  return raw;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalizeLoginPhone(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return { phone: null, error: "" };

  const digits = raw.replace(/[^\d]/g, "");
  const phone =
    digits.startsWith("976") && digits.length === 11 ? digits.slice(3) : digits;

  if (phone.length < 6 || phone.length > 12) {
    return {
      phone: null,
      error: "Login утас 6-12 оронтой дугаар байх ёстой",
    };
  }

  return { phone, error: "" };
}

async function assertVendorPhoneIsAvailable(
  phone: string | null,
  userId: string,
) {
  if (!phone) return null;

  return prisma.profile.findFirst({
    where: {
      userId: { not: userId },
      phoneNumber: phone,
      user: {
        organizationMemberships: {
          some: {
            isActive: true,
            deletedAt: null,
          },
        },
      },
    },
    select: {
      userId: true,
      user: { select: { email: true } },
    },
  });
}

async function updateVendorLoginPhone(
  organizationId: string,
  userId: string,
  phone: string | null,
) {
  const target = await prisma.organizationMember.findFirst({
    where: {
      organizationId,
      userId,
      isActive: true,
      deletedAt: null,
    },
    select: {
      id: true,
      user: {
        select: {
          id: true,
          email: true,
          profile: { select: { fullName: true } },
        },
      },
    },
  });

  if (!target) {
    return {
      ok: false as const,
      status: 404,
      message: "Засах login хэрэглэгч олдсонгүй",
    };
  }

  const duplicate = await assertVendorPhoneIsAvailable(phone, userId);
  if (duplicate) {
    return {
      ok: false as const,
      status: 409,
      message: "Энэ login утас өөр идэвхтэй vendor user дээр бүртгэлтэй байна",
      duplicateUserId: duplicate.userId,
      duplicateEmail: duplicate.user.email,
    };
  }

  await prisma.profile.upsert({
    where: { userId },
    update: { phoneNumber: phone },
    create: {
      userId,
      fullName: target.user.profile?.fullName || target.user.email || "",
      phoneNumber: phone,
    },
  });

  return { ok: true as const };
}

async function sendVendorPhoneConfirmationEmail(input: {
  email: string;
  fullName?: string | null;
  organizationName?: string | null;
  phone: string | null;
  confirmUrl: string;
}) {
  await emailService.send({
    to: input.email,
    template: vendorEmailTemplates.phoneConfirmation(input),
  });
}

function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadius = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadius * c;
}

router.get(
  "/admin/organizations/app-controls",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const search = String(req.query.search || "").trim();
      const organizations = await prisma.organization.findMany({
        where: {
          deletedAt: null,
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { slug: { contains: search, mode: "insensitive" } },
                  { phone: { contains: search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          name: true,
          slug: true,
          maxMembers: true,
          businessPosEnabled: true,
          businessSalesEnabled: true,
          businessOrdersEnabled: true,
          businessInventoryEnabled: true,
          businessAttendanceEnabled: true,
          businessAttendanceManualEnabled: true,
          salesRepVendorRestrictionEnabled: true,
          businessTasksEnabled: true,
          businessDeliveryEnabled: true,
          ceoServiceEnabled: true,
          ceoAdviceNotificationsEnabled: true,
          ceoCalendarRemindersEnabled: true,
          ceoWeeklyDigestEnabled: true,
          ceoRiskAlertsEnabled: true,
          ceoKpiInsightsEnabled: true,
          ceoDecisionBriefEnabled: true,
          members: {
            where: { isActive: true, deletedAt: null },
            orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
            select: {
              id: true,
              role: true,
              capabilities: true,
              isPrimary: true,
              isActive: true,
              createdAt: true,
              user: {
                select: {
                  id: true,
                  email: true,
                  isActive: true,
                  passwordHash: true,
                  lastLoginAt: true,
                  profile: {
                    select: { fullName: true, phoneNumber: true },
                  },
                },
              },
            },
          },
          _count: {
            select: {
              members: {
                where: { isActive: true, deletedAt: null },
              },
            },
          },
        },
        orderBy: { updatedAt: "desc" },
      });

      const checklistSettings = await prisma.siteSetting.findMany({
        where: { key: { in: organizations.map((org) => qualityOrganizationKey(org.id)) } },
        select: { key: true, value: true },
      });
      const enabledKeys = new Set(checklistSettings.filter((setting) => setting.value === "true").map((setting) => setting.key));
      return res.json(organizations.map((organization) => {
        const payload = toBusinessAppControlPayload(organization);
        return { ...payload, features: { ...payload.features, checklist: enabledKeys.has(qualityOrganizationKey(organization.id)) } };
      }));
    } catch (error) {
      console.error("get business app controls error", error);
      return res
        .status(500)
        .json({ message: "Business app control татахад алдаа гарлаа" });
    }
  },
);

router.patch(
  "/admin/organizations/:id/app-controls",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id } = req.params;
      const body = req.body as {
        maxMembers?: number;
        features?: {
          pos?: boolean;
          sales?: boolean;
          checklist?: boolean;
          orders?: boolean;
          inventory?: boolean;
          attendance?: boolean;
          tasks?: boolean;
          delivery?: boolean;
        };
        settings?: {
          attendanceManual?: boolean;
          restrictSalesRepVendors?: boolean;
        };
        ceoService?: {
          enabled?: boolean;
          adviceNotifications?: boolean;
          calendarReminders?: boolean;
          weeklyDigest?: boolean;
          riskAlerts?: boolean;
          kpiInsights?: boolean;
          decisionBrief?: boolean;
        };
      };

      const validationError = validateBusinessAppControlPatch(req.body);
      if (validationError) return res.status(400).json({ message: validationError });
      const data: Prisma.OrganizationUpdateInput = {};
      if (body.features?.checklist !== undefined && typeof body.features.checklist !== "boolean") {
        return res.status(400).json({ message: "Checklist тохиргоо boolean утгатай байх ёстой." });
      }
      if (body.maxMembers !== undefined) {
        const nextMaxMembers = Number(body.maxMembers);
        if (!Number.isInteger(nextMaxMembers) || nextMaxMembers < 1) {
          return res
            .status(400)
            .json({ message: "Ажилчдын лимит 1-ээс их бүхэл тоо байна" });
        }
        const activeMembers = await prisma.organizationMember.count({
          where: { organizationId: id, isActive: true, deletedAt: null },
        });
        if (nextMaxMembers < activeMembers) {
          return res.status(400).json({
            message: `Одоо ${activeMembers} идэвхтэй ажилтантай тул лимит түүнээс бага байж болохгүй`,
          });
        }
        data.maxMembers = nextMaxMembers;
      }

      if (body.features) {
        if (body.features.pos !== undefined) data.businessPosEnabled = body.features.pos;
        if (body.features.sales !== undefined) data.businessSalesEnabled = body.features.sales;
        if (body.features.orders !== undefined) {
          data.businessOrdersEnabled = Boolean(body.features.orders);
        }
        if (body.features.inventory !== undefined) {
          data.businessInventoryEnabled = Boolean(body.features.inventory);
        }
        if (body.features.attendance !== undefined) {
          data.businessAttendanceEnabled = Boolean(body.features.attendance);
        }
        if (body.features.tasks !== undefined) {
          data.businessTasksEnabled = Boolean(body.features.tasks);
        }
        if (body.features.delivery !== undefined) {
          data.businessDeliveryEnabled = Boolean(body.features.delivery);
        }
      }
      if (body.settings?.attendanceManual !== undefined) {
        data.businessAttendanceManualEnabled = Boolean(
          body.settings.attendanceManual,
        );
      }
      if (body.settings?.restrictSalesRepVendors !== undefined) {
        data.salesRepVendorRestrictionEnabled = Boolean(
          body.settings.restrictSalesRepVendors,
        );
      }
      if (body.ceoService) {
        if (body.ceoService.enabled !== undefined) {
          data.ceoServiceEnabled = Boolean(body.ceoService.enabled);
        }
        if (body.ceoService.adviceNotifications !== undefined) {
          data.ceoAdviceNotificationsEnabled = Boolean(
            body.ceoService.adviceNotifications,
          );
        }
        if (body.ceoService.calendarReminders !== undefined) {
          data.ceoCalendarRemindersEnabled = Boolean(
            body.ceoService.calendarReminders,
          );
        }
        if (body.ceoService.weeklyDigest !== undefined) {
          data.ceoWeeklyDigestEnabled = Boolean(body.ceoService.weeklyDigest);
        }
        if (body.ceoService.riskAlerts !== undefined) {
          data.ceoRiskAlertsEnabled = Boolean(body.ceoService.riskAlerts);
        }
        if (body.ceoService.kpiInsights !== undefined) {
          data.ceoKpiInsightsEnabled = Boolean(body.ceoService.kpiInsights);
        }
        if (body.ceoService.decisionBrief !== undefined) {
          data.ceoDecisionBriefEnabled = Boolean(body.ceoService.decisionBrief);
        }
      }

      if (Object.keys(data).length === 0 && body.features?.checklist === undefined) {
        return res.status(400).json({ message: "Өөрчлөх тохиргоо алга" });
      }

      const organization = await prisma.$transaction(async (tx) => {
      const updated = await tx.organization.update({
        where: { id },
        data,
        select: {
          id: true,
          name: true,
          slug: true,
          maxMembers: true,
          businessPosEnabled: true,
          businessSalesEnabled: true,
          businessOrdersEnabled: true,
          businessInventoryEnabled: true,
          businessAttendanceEnabled: true,
          businessAttendanceManualEnabled: true,
          salesRepVendorRestrictionEnabled: true,
          businessTasksEnabled: true,
          businessDeliveryEnabled: true,
          ceoServiceEnabled: true,
          ceoAdviceNotificationsEnabled: true,
          ceoCalendarRemindersEnabled: true,
          ceoWeeklyDigestEnabled: true,
          ceoRiskAlertsEnabled: true,
          ceoKpiInsightsEnabled: true,
          ceoDecisionBriefEnabled: true,
          members: {
            where: { isActive: true, deletedAt: null },
            orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
            select: {
              id: true,
              role: true,
              capabilities: true,
              isPrimary: true,
              isActive: true,
              createdAt: true,
              user: {
                select: {
                  id: true,
                  email: true,
                  isActive: true,
                  passwordHash: true,
                  lastLoginAt: true,
                  profile: {
                    select: { fullName: true, phoneNumber: true },
                  },
                },
              },
            },
          },
          _count: {
            select: {
              members: {
                where: { isActive: true, deletedAt: null },
              },
            },
          },
        },
      });

      if (body.features?.checklist !== undefined) {
        const key = qualityOrganizationKey(id);
        const previous = await tx.siteSetting.findUnique({ where: { key } });
        const value = String(body.features.checklist);
        await tx.siteSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
        if (previous?.value !== value) {
          const user = (req as unknown as { user: AuthPayload }).user;
          await tx.siteSetting.create({ data: {
            key: `${QUALITY_SETTINGS_PREFIX}audit-${randomUUID()}`,
            value: JSON.stringify({ organizationId: id, userId: user.userId, previousEnabled: previous?.value === "true", enabled: body.features.checklist, changedAt: new Date().toISOString() }),
          } });
        }
      }
      return updated;
      });
      const payload = toBusinessAppControlPayload(organization);
      return res.json({ ...payload, features: { ...payload.features, checklist: await isOrganizationQualityEnabled(id) } });
    } catch (error) {
      console.error("update business app controls error", error);
      return res
        .status(500)
        .json({ message: "Business app control хадгалахад алдаа гарлаа" });
    }
  },
);

router.post(
  "/admin/organizations/:id/ceo-service/advice",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const title = String(req.body?.title || "CEO зөвлөгөө")
        .trim()
        .slice(0, 80);
      const body = String(req.body?.body || "")
        .trim()
        .slice(0, 500);
      if (!body) {
        return res
          .status(400)
          .json({ message: "Зөвлөгөөний агуулга шаардлагатай" });
      }

      const organization = await prisma.organization.findFirst({
        where: { id: req.params.id, deletedAt: null },
        select: {
          id: true,
          ceoServiceEnabled: true,
          ceoAdviceNotificationsEnabled: true,
          members: {
            where: {
              isActive: true,
              deletedAt: null,
              OR: [{ isPrimary: true }, { role: "OWNER" }],
            },
            select: { userId: true },
          },
        },
      });
      if (!organization) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }
      if (
        !organization.ceoServiceEnabled ||
        !organization.ceoAdviceNotificationsEnabled
      ) {
        return res
          .status(409)
          .json({ message: "CEO зөвлөгөөний үйлчилгээ идэвхгүй байна" });
      }

      const userIds = organization.members.map((member) => member.userId);
      const sentCount = await sendPushToUsers({
        userIds,
        title,
        body,
        data: { type: "ceo_advice", organizationId: organization.id },
      });
      return res.json({ recipientCount: userIds.length, sentCount });
    } catch (error) {
      console.error("send CEO advice error", error);
      return res
        .status(500)
        .json({ message: "CEO зөвлөгөө илгээхэд алдаа гарлаа" });
    }
  },
);

router.get("/org/ceo-service/brief", requireAuth, async (req, res) => {
  try {
    const user = (req as unknown as { user: AuthPayload }).user;
    const organizationId = String(req.query.organizationId || "").trim();
    if (!organizationId) {
      return res.status(400).json({ message: "organizationId шаардлагатай" });
    }

    const membership = await prisma.organizationMember.findFirst({
      where: {
        organizationId,
        userId: user.userId,
        isActive: true,
        deletedAt: null,
        OR: [{ isPrimary: true }, { role: "OWNER" }],
      },
      select: {
        organization: {
          select: {
            ceoServiceEnabled: true,
            ceoWeeklyDigestEnabled: true,
            ceoRiskAlertsEnabled: true,
            ceoKpiInsightsEnabled: true,
            ceoDecisionBriefEnabled: true,
          },
        },
      },
    });
    if (!membership) {
      return res.status(403).json({ message: "CEO / Owner эрх шаардлагатай" });
    }
    if (!membership.organization.ceoServiceEnabled) {
      return res
        .status(403)
        .json({ message: "CEO тусгай үйлчилгээ идэвхгүй байна" });
    }

    const now = new Date();
    const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const nextDay = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const [weeklyAssignees, riskTasks] = await Promise.all([
      prisma.organizationTaskAssignee.findMany({
        where: {
          task: { organizationId, deletedAt: null, ...sharedTaskContentScope },
          updatedAt: { gte: weekStart },
        },
        select: { status: true },
      }),
      prisma.organizationTask.findMany({
        where: {
          ...sharedTaskContentScope,
          organizationId,
          deletedAt: null,
          dueAt: { not: null, lte: nextDay },
          assignees: { some: { status: { notIn: ["DONE", "CANCELLED"] } } },
        },
        select: { id: true, title: true, dueAt: true, priority: true },
        orderBy: { dueAt: "asc" },
        take: 10,
      }),
    ]);

    const completed = weeklyAssignees.filter(
      (item) => item.status === "DONE",
    ).length;
    const total = weeklyAssignees.length;
    const completionRate =
      total === 0 ? 0 : Math.round((completed / total) * 100);
    const overdueCount = riskTasks.filter(
      (task) => task.dueAt && task.dueAt.getTime() < now.getTime(),
    ).length;
    const decisions = [
      ...(overdueCount > 0
        ? [
            `Хугацаа хэтэрсэн ${overdueCount} ажлын эзэн, дараагийн алхмыг баталгаажуулах`,
          ]
        : []),
      ...(completionRate < 70 && total > 0
        ? ["7 хоногийн гүйцэтгэл 70%-аас доош байгаа шалтгааныг багтай ярилцах"]
        : []),
      ...(riskTasks.length > overdueCount
        ? [
            `24 цагийн дотор дуусах ${riskTasks.length - overdueCount} ажлыг эрэмбэлэх`,
          ]
        : []),
    ];

    return res.json({
      generatedAt: now,
      weeklyDigest: membership.organization.ceoWeeklyDigestEnabled
        ? { total, completed, open: total - completed, completionRate }
        : null,
      riskAlerts: membership.organization.ceoRiskAlertsEnabled
        ? riskTasks.map((task) => ({
            ...task,
            isOverdue: Boolean(
              task.dueAt && task.dueAt.getTime() < now.getTime(),
            ),
          }))
        : null,
      kpiInsights: membership.organization.ceoKpiInsightsEnabled
        ? {
            taskCompletionRate: completionRate,
            completedTasks: completed,
            activeTasks: total - completed,
            health:
              total === 0
                ? "NO_DATA"
                : completionRate >= 80
                  ? "GOOD"
                  : completionRate >= 60
                    ? "WATCH"
                    : "AT_RISK",
          }
        : null,
      decisionBrief: membership.organization.ceoDecisionBriefEnabled
        ? decisions.slice(0, 3)
        : null,
    });
  } catch (error) {
    console.error("get CEO service brief error", error);
    return res
      .status(500)
      .json({ message: "CEO товч мэдээлэл татахад алдаа гарлаа" });
  }
});

router.post(
  "/admin/ceo-service/calendar-reminders/run",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (_req, res) => {
    try {
      const now = new Date();
      const reminderWindowEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const tasks = await prisma.organizationTask.findMany({
        where: {
          ...sharedTaskContentScope,
          deletedAt: null,
          dueAt: { gt: now, lte: reminderWindowEnd },
          organization: {
            deletedAt: null,
            ceoServiceEnabled: true,
            ceoCalendarRemindersEnabled: true,
          },
          assignees: {
            some: { status: { notIn: ["DONE", "CANCELLED"] } },
          },
        },
        select: {
          id: true,
          title: true,
          dueAt: true,
          organizationId: true,
          organization: {
            select: {
              members: {
                where: {
                  isActive: true,
                  deletedAt: null,
                  OR: [{ isPrimary: true }, { role: "OWNER" }],
                },
                select: { userId: true },
              },
            },
          },
        },
        take: 200,
      });

      let sentCount = 0;
      for (const task of tasks) {
        const referenceKey = `${task.id}:${task.dueAt?.toISOString().slice(0, 10)}`;
        const recipientIds = task.organization.members
          .map((member) => member.userId)
          .filter(Boolean);
        const delivered = await prisma.ceoNotificationDelivery.findMany({
          where: {
            organizationId: task.organizationId,
            userId: { in: recipientIds },
            type: "CALENDAR_DUE",
            referenceKey,
          },
          select: { userId: true },
        });
        const deliveredIds = new Set(delivered.map((item) => item.userId));
        const pendingIds = recipientIds.filter(
          (userId) => !deliveredIds.has(userId),
        );
        if (pendingIds.length === 0) continue;

        const successful = await sendPushToUsers({
          userIds: pendingIds,
          title: "Ажлын хугацаа ойртлоо",
          body: `“${task.title}” ажил 24 цагийн дотор дуусна.`,
          data: {
            type: "ceo_calendar_reminder",
            organizationId: task.organizationId,
            taskId: task.id,
          },
        });
        if (successful > 0) {
          await prisma.ceoNotificationDelivery.createMany({
            data: pendingIds.map((userId) => ({
              organizationId: task.organizationId,
              userId,
              type: "CALENDAR_DUE",
              referenceKey,
            })),
            skipDuplicates: true,
          });
          sentCount += successful;
        }
      }

      return res.json({ taskCount: tasks.length, sentCount });
    } catch (error) {
      console.error("run CEO calendar reminders error", error);
      return res
        .status(500)
        .json({ message: "Calendar сануулга ажиллуулахад алдаа гарлаа" });
    }
  },
);

// Grouped by businessCategory (must be before /partners to avoid Express matching issues)
router.post(
  "/admin/organizations",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const {
        name,
        ownerEmail,
        ownerName,
        ownerPhone,
        ownerUserId,
        ownerRole,
        phone,
        address,
        type,
        businessCategory,
        taxId,
      } = req.body as {
        name?: string;
        ownerEmail?: string;
        ownerName?: string;
        ownerPhone?: string;
        ownerUserId?: string;
        ownerRole?: string;
        phone?: string;
        address?: string;
        type?: string;
        businessCategory?: string;
        taxId?: string;
      };

      if (!name?.trim()) {
        return res
          .status(400)
          .json({ message: "Байгууллагын нэр шаардлагатай" });
      }

      const normalizedEmail = normalizeEmail(ownerEmail);
      if (ownerEmail && !normalizedEmail) {
        return res
          .status(400)
          .json({ message: "Owner email зөв форматтай байх ёстой" });
      }
      const resolvedOwnerRole: StaffRole = VALID_STAFF_ROLES.includes(
        ownerRole as StaffRole,
      )
        ? (ownerRole as StaffRole)
        : "OWNER";

      const slug = await generateUniqueOrganizationSlug(name);
      const resolvedTaxId =
        taxId?.trim() || (await generateUniqueTaxId("TEMP"));

      if (ownerUserId?.trim()) {
        const existingUser = await prisma.user.findUnique({
          where: { id: ownerUserId.trim() },
          select: {
            id: true,
            email: true,
            role: true,
            profile: {
              select: {
                fullName: true,
                phoneNumber: true,
              },
            },
          },
        });

        if (!existingUser) {
          return res
            .status(404)
            .json({ message: "Сонгосон personal account олдсонгүй" });
        }

        const result = await prisma.$transaction(
          async (tx: Prisma.TransactionClient) => {
            const organization = await tx.organization.create({
              data: {
                name: name.trim(),
                slug,
                taxId: resolvedTaxId,
                type:
                  type && Object.values(OrgType).includes(type as OrgType)
                    ? (type as OrgType)
                    : OrgType.SUPPLIER,
                status: OrgStatus.ACTIVE,
                email: null,
                phone: phone?.trim() || null,
                address: address?.trim() || null,
                businessCategory: businessCategory?.trim() || null,
                isVerified: false,
                subdomainEnabled: true,
                planType: "trial",
                planActivatedAt: new Date(),
                planExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
                trialUsed: true,
              },
              select: {
                id: true,
                name: true,
                slug: true,
                taxId: true,
              },
            });

            await tx.user.update({
              where: { id: existingUser.id },
              data: {
                isActive: true,
                emailVerified: true,
              },
              select: { id: true },
            });

            await saveAdminOrganizationOwnerProfile(tx, existingUser.id, {
              fullName:
                ownerName?.trim() || existingUser.profile?.fullName || name.trim(),
              phoneNumber:
                ownerPhone?.trim() || existingUser.profile?.phoneNumber || null,
            });

            await tx.organizationMember.create({
              data: {
                userId: existingUser.id,
                organizationId: organization.id,
                role: resolvedOwnerRole,
                isPrimary: resolvedOwnerRole === "OWNER",
                isActive: true,
              },
            });

            return { organization, user: existingUser };
          },
        );

        return res.status(201).json({
          organization: result.organization,
          user: {
            id: result.user.id,
            email: result.user.email,
            role: result.user.role,
          },
          inviteToken: null,
          inviteTokenExpiresAt: null,
          inviteLink: null,
        });
      }

      if (!normalizedEmail) {
        const organization = await prisma.organization.create({
          data: {
            name: name.trim(),
            slug,
            taxId: resolvedTaxId,
            type:
              type && Object.values(OrgType).includes(type as OrgType)
                ? (type as OrgType)
                : OrgType.SUPPLIER,
            status: OrgStatus.ACTIVE,
            email: null,
            phone: phone?.trim() || null,
            address: address?.trim() || null,
            businessCategory: businessCategory?.trim() || null,
            isVerified: false,
          },
          select: { id: true, name: true, slug: true, taxId: true },
        });
        return res.status(201).json({
          organization,
          user: null,
          inviteToken: null,
          inviteLink: null,
        });
      }

      const existingUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: {
          id: true,
          passwordHash: true,
        },
      });

      const inviteToken = existingUser?.passwordHash
        ? null
        : generateInviteToken();
      const inviteTokenExpiresAt = inviteToken ? getInviteTokenExpiry() : null;

      const result = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          const organization = await tx.organization.create({
            data: {
              name: name.trim(),
              slug,
              taxId: resolvedTaxId,
              type:
                type && Object.values(OrgType).includes(type as OrgType)
                  ? (type as OrgType)
                  : OrgType.SUPPLIER,
              status: OrgStatus.ACTIVE,
              email: normalizedEmail,
              phone: phone?.trim() || null,
              address: address?.trim() || null,
              businessCategory: businessCategory?.trim() || null,
              isVerified: false,
              // ─── Auto-activate 14-day trial ──────────────────────────
              subdomainEnabled: true,
              planType: "trial",
              planActivatedAt: new Date(),
              planExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
              trialUsed: true,
            },
            select: {
              id: true,
              name: true,
              slug: true,
              taxId: true,
            },
          });

          const user = existingUser
            ? await tx.user.update({
                where: { id: existingUser.id },
                data: {
                  isActive: true,
                  emailVerified: true,
                },
                select: {
                  id: true,
                  email: true,
                  role: true,
                },
              })
            : await tx.user.create({
                data: {
                  email: normalizedEmail,
                  role: PlatformRole.USER,
                  isActive: true,
                  emailVerified: true,
                  onboardingSource: OnboardingSource.ADMIN,
                },
                select: {
                  id: true,
                  email: true,
                  role: true,
                },
              });

          await saveAdminOrganizationOwnerProfile(tx, user.id, {
            fullName: ownerName?.trim() || name.trim(),
            phoneNumber: ownerPhone?.trim() || null,
          });

          if (inviteToken && inviteTokenExpiresAt) {
            await tx.vendorSetupToken.create({
              data: {
                userId: user.id,
                token: inviteToken,
                expiresAt: inviteTokenExpiresAt,
              },
            });
          }

          await tx.organizationMember.create({
            data: {
              userId: user.id,
              organizationId: organization.id,
              role: "OWNER",
              isPrimary: true,
              isActive: true,
            },
          });

          return { organization, user };
        },
      );

      return res.status(201).json({
        organization: result.organization,
        user: result.user,
        inviteToken,
        inviteTokenExpiresAt,
        inviteLink: inviteToken
          ? `${VENDOR_APP_URL}/set-password?token=${inviteToken}`
          : null,
      });
    } catch (error) {
      console.error("create admin organization error", error);
      const conflictMessage = getAdminOrganizationConflictMessage(error);
      if (conflictMessage) {
        return res.status(409).json({ message: conflictMessage });
      }
      return res
        .status(500)
        .json({ message: "Байгууллага үүсгэхэд алдаа гарлаа" });
    }
  },
);

router.get("/partners/grouped", async (req, res) => {
  try {
    const partners = await prisma.organization.findMany({
      where: {
        status: "ACTIVE",
        deletedAt: null,
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        bannerUrl: true,
        businessCategory: true,
        isVerified: true,
        email: true,
        phone: true,
        address: true,
        description: true,
        shortDescription: true,
        openingHours: true,
        deliveryText: true,
        createdAt: true,
        subdomainEnabled: true,
        investorProfile: {
          select: {
            id: true,
            investmentLevel: true,
          },
        },
        _count: {
          select: {
            products: true,
            branches: true,
            servicePosts: true,
          },
        },
      },
    });

    const activeCategories = await prisma.businessCategory.findMany({
      where: { isActive: true },
    });

    const categoryMap = new Map(
      activeCategories.map((c: (typeof activeCategories)[number]) => [
        c.slug,
        c.name,
      ]),
    );

    const grouped: Record<
      string,
      {
        category: string;
        label: string;
        partners: {
          id: string;
          name: string;
          slug: string;
          logoUrl: string | null;
          publicInfoScore: number;
          productsCount: number;
          branchesCount: number;
          servicePostsCount: number;
        }[];
      }
    > = {};

    for (const partner of sortWebPartners(partners)) {
      const parsedCatSlugs = partner.businessCategory
        ? partner.businessCategory
            .split(",")
            .map((category: string) => category.trim())
            .filter(Boolean)
        : [];
      const catSlugs = parsedCatSlugs.length > 0 ? parsedCatSlugs : ["other"];
      for (const catSlug of catSlugs) {
        if (!grouped[catSlug]) {
          grouped[catSlug] = {
            category: catSlug,
            label: categoryMap.get(catSlug) || catSlug,
            partners: [],
          };
        }
        grouped[catSlug].partners.push({
          id: partner.id,
          name: partner.name,
          slug: partner.slug,
          logoUrl: partner.logoUrl,
          publicInfoScore: getPartnerPublicInfoScore(partner),
          productsCount: partner._count.products,
          branchesCount: partner._count.branches,
          servicePostsCount: partner._count.servicePosts,
        });
      }
    }

    res.json(Object.values(grouped));
  } catch (error) {
    console.error("get grouped partners error", error);
    res.status(500).json({
      message: "Бүлэглэсэн түншүүдийг авахад алдаа гарлаа",
    });
  }
});

// Toggle investor role for a partner
router.patch(
  "/partners/:id/investor",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_INVESTORS),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { isInvestor, investmentAmount, addAmount } = req.body;

      const org = await prisma.organization.findUnique({
        where: { id },
        include: { investorProfile: true },
      });

      if (!org) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }

      if (isInvestor) {
        if (org.investorProfile) {
          let newLevel = org.investorProfile.investmentLevel;
          if (addAmount && investmentAmount) {
            const current = Number(org.investorProfile.investmentLevel) || 0;
            newLevel = String(current + Number(investmentAmount));
          } else if (investmentAmount) {
            newLevel = String(investmentAmount);
          }
          await prisma.investorProfile.update({
            where: { organizationId: id },
            data: { investmentLevel: newLevel },
          });
        } else {
          // Create investor profile
          await prisma.investorProfile.create({
            data: {
              organizationId: id,
              investmentLevel: investmentAmount
                ? String(investmentAmount)
                : null,
            },
          });
        }
      } else {
        // Remove investor profile
        if (org.investorProfile) {
          await prisma.investorProfile.delete({
            where: { organizationId: id },
          });
        }
      }

      const updated = await prisma.organization.findUnique({
        where: { id },
        include: {
          investorProfile: true,
          _count: {
            select: {
              members: true,
              products: true,
              branches: true,
              orders: true,
            },
          },
        },
      });

      res.json({
        id: updated!.id,
        name: updated!.name,
        isInvestor: !!updated!.investorProfile,
        investmentAmount: parseInvestmentAmount(
          updated!.investorProfile?.investmentLevel,
        ),
      });
    } catch (error) {
      console.error("toggle investor error", error);
      res
        .status(500)
        .json({ message: "Хөрөнгө оруулагч төлөв өөрчлөхөд алдаа гарлаа" });
    }
  },
);

// PATCH /admin/partners/:id/subdomain — admin manually toggle subdomain
router.patch(
  "/admin/partners/:id/subdomain",
  requireAuth,
  requireAnyPlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { enabled } = req.body as { enabled: boolean };

      const org = await (prisma.organization.findUnique as any)({
        where: { id },
        select: { id: true, slug: true, subdomainEnabled: true },
      });
      if (!org)
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });

      const now = new Date();
      const expiresAt = enabled
        ? new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
        : null;

      await (prisma.organization.update as any)({
        where: { id },
        data: {
          subdomainEnabled: enabled,
          planActivatedAt: enabled ? now : null,
          planExpiresAt: expiresAt,
        },
      });

      return res.json({
        success: true,
        subdomainEnabled: enabled,
        subdomain: `${org.slug}.mglstore.mn`,
        planExpiresAt: expiresAt,
      });
    } catch (error) {
      console.error("subdomain toggle error", error);
      return res
        .status(500)
        .json({ message: "Subdomain өөрчлөхөд алдаа гарлаа" });
    }
  },
);

router.get("/partners", async (req, res) => {
  try {
    // Lightweight list for dropdowns — only id & name
    if (req.query.minimal === "true") {
      const orgs = await prisma.organization.findMany({
        where: { deletedAt: null, status: "ACTIVE" },
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
          address: true,
          phone: true,
        },
        orderBy: { name: "asc" },
      });
      return res.json({ partners: orgs, total: orgs.length });
    }

    const PAGE_LIMIT = 16;
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      10000,
      Math.max(
        1,
        parseInt(String(req.query.limit || PAGE_LIMIT), 10) || PAGE_LIMIT,
      ),
    );
    const search = String(req.query.search || "").trim();
    const statusFilter = String(req.query.status || "").trim();
    const category = String(req.query.category || "").trim();
    const location = String(req.query.location || "").trim();
    const skip = (page - 1) * limit;

    if (temporarilyEmptyPartnerLocations.has(location.toLowerCase())) {
      return res.json({
        data: [],
        pagination: {
          total: 0,
          page,
          limit,
          totalPages: 0,
        },
      });
    }

    const where: any = { deletedAt: null };
    const andFilters: any[] = [];

    if (statusFilter) where.status = statusFilter;
    if (category)
      andFilters.push({
        businessCategory: { contains: category, mode: "insensitive" },
      });
    if (location) {
      const aliases = getPartnerLocationAliases(location);
      if (aliases.length > 0) {
        andFilters.push({
          OR: aliases.flatMap((alias) => [
            { address: { contains: alias, mode: "insensitive" } },
            {
              branches: {
                some: {
                  deletedAt: null,
                  OR: [
                    { name: { contains: alias, mode: "insensitive" } },
                    { address: { contains: alias, mode: "insensitive" } },
                  ],
                },
              },
            },
          ]),
        });
      }
    }
    if (search) {
      andFilters.push({
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { slug: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
          { taxId: { contains: search, mode: "insensitive" } },
          { phone: { contains: search, mode: "insensitive" } },
          { address: { contains: search, mode: "insensitive" } },
          { businessCategory: { contains: search, mode: "insensitive" } },
          {
            branches: {
              some: {
                deletedAt: null,
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { address: { contains: search, mode: "insensitive" } },
                ],
              },
            },
          },
        ],
      });
    }
    if (andFilters.length > 0) where.AND = andFilters;

    const [total, partners] = await prisma.$transaction([
      prisma.organization.count({ where }),
      prisma.organization.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: {
          _count: {
            select: {
              members: true,
              products: true,
              branches: true,
              servicePosts: true,
              orders: true,
            },
          },
          investorProfile: {
            select: {
              id: true,
              tier: true,
              featured: true,
              investmentLevel: true,
              publiclyVisible: true,
            },
          },
        },
      }),
    ]);

    const pagePartners = sortWebPartners(partners).slice(skip, skip + limit);

    const result = pagePartners.map((partner: any) => ({
      id: partner.id,
      name: partner.name,
      slug: partner.slug,
      taxId: partner.taxId,
      type: partner.type,
      status: partner.status,
      isVerified: partner.isVerified,
      businessCategory: partner.businessCategory,
      email: partner.email,
      phone: partner.phone,
      logoUrl: partner.logoUrl,
      bannerUrl: partner.bannerUrl,
      address: partner.address,
      description: partner.description,
      shortDescription: partner.shortDescription,
      openingHours: partner.openingHours,
      deliveryText: partner.deliveryText,
      deliveryPrice: partner.deliveryPrice,
      rating: partner.rating,
      reviewCount: partner.reviewCount,
      soldCount: partner.soldCount,
      customers: partner.customerCount,
      years: partner.operatingYears,
      createdAt: partner.createdAt,
      isInvestor: !!partner.investorProfile,
      investorTier: partner.investorProfile?.tier || null,
      investorLevel: partner.investorProfile?.investmentLevel || null,
      investmentAmount: parseInvestmentAmount(
        partner.investorProfile?.investmentLevel,
      ),
      publicInfoScore: getPartnerPublicInfoScore(partner),
      subdomainEnabled: partner.subdomainEnabled,
      planActivatedAt: partner.planActivatedAt,
      planExpiresAt: partner.planExpiresAt,
      stats: {
        users: partner._count.members,
        products: partner._count.products,
        branches: partner._count.branches,
        servicePosts: partner._count.servicePosts,
        orders: partner._count.orders,
      },
    }));

    res.json({
      data: result,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("get partners error", error);
    res.status(500).json({
      message: "Түншүүдийг авахад алдаа гарлаа",
    });
  }
});

// GET /partners/:id — fetch a single partner by ID or slug
router.get("/partners/:id", optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const includeProducts = req.query.includeProducts !== "false";
    const partner = await prisma.organization.findFirst({
      where: {
        OR: [{ id }, { slug: id }],
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        taxId: true,
        type: true,
        status: true,
        isVerified: true,
        businessCategory: true,
        email: true,
        phone: true,
        logoUrl: true,
        bannerUrl: true,
        address: true,
        description: true,
        shortDescription: true,
        openingHours: true,
        deliveryText: true,
        deliveryPrice: true,
        rating: true,
        reviewCount: true,
        soldCount: true,
        customerCount: true,
        operatingYears: true,
        createdAt: true,
        subdomainEnabled: true,
        planType: true,
        planActivatedAt: true,
        planExpiresAt: true,
        trialUsed: true,
        investorProfile: {
          select: {
            id: true,
            tier: true,
            featured: true,
            investmentLevel: true,
            publiclyVisible: true,
          },
        },
        ...(includeProducts
          ? {
              products: {
                where: { isActive: true, deletedAt: null },
                select: {
                  id: true,
                  name: true,
                  price: true,
                  costPrice: true,
                  stock: true,
                  supplyType: true,
                  preorderLeadTimeDays: true,
                  preorderCapacity: true,
                  rating: true,
                  reviewCount: true,
                  soldCount: true,
                  createdAt: true,
                  images: {
                    select: { url: true },
                  },
                  category: {
                    select: { name: true },
                  },
                  warehouseInventories: {
                    where: {
                      quantity: { gt: 0 },
                      expiryDate: { gte: getStartOfToday() },
                    },
                    select: { expiryDate: true },
                    orderBy: { expiryDate: "asc" },
                    take: 1,
                  },
                },
                orderBy: { createdAt: "desc" },
              },
            }
          : {}),
      },
    });

    if (!partner) {
      return res.status(404).json({ message: "Байгууллага олдсонгүй" });
    }

    const [members, usersCount, productsCount, branchesCount, ordersCount] =
      await Promise.all([
        getOrganizationLoginMembers(partner.id),
        prisma.organizationMember.count({
          where: {
            organizationId: partner.id,
            isActive: true,
            deletedAt: null,
          },
        }),
        prisma.product.count({
          where: { organizationId: partner.id, deletedAt: null },
        }),
        prisma.branch.count({ where: { organizationId: partner.id } }),
        prisma.order.count({ where: { organizationId: partner.id } }),
      ]);
    // The organization storefront is the public projection of the owner's
    // catalog. Product-level publication rules are already enforced by the
    // relation query above (active and not deleted), so an unrelated feature
    // flag must not turn a populated store into an empty one.
    const visibleProducts = sortProductsByExpiry(
      ((partner as any).products || []) as any[],
    );
    const preorderCapacityByProductId = await getPreorderCapacityProgress(
      prisma,
      visibleProducts,
    );

    return res.json({
      id: partner.id,
      name: partner.name,
      slug: partner.slug,
      taxId: partner.taxId,
      type: partner.type,
      status: partner.status,
      isVerified: partner.isVerified,
      businessCategory: partner.businessCategory,
      email: partner.email,
      phone: partner.phone,
      logoUrl: partner.logoUrl,
      bannerUrl: partner.bannerUrl,
      address: partner.address,
      description: partner.description,
      shortDescription: partner.shortDescription,
      openingHours: partner.openingHours,
      deliveryText: partner.deliveryText,
      deliveryPrice: partner.deliveryPrice,
      rating: partner.rating,
      reviewCount: partner.reviewCount,
      soldCount: partner.soldCount,
      customers: (partner as any).customerCount,
      years: partner.operatingYears,
      createdAt: partner.createdAt,
      isInvestor: !!partner.investorProfile,
      investorTier: partner.investorProfile?.tier || null,
      investorLevel: partner.investorProfile?.investmentLevel || null,
      investmentAmount: parseInvestmentAmount(
        partner.investorProfile?.investmentLevel,
      ),
      subdomainEnabled: partner.subdomainEnabled,
      planType: (partner as any).planType,
      planActivatedAt: partner.planActivatedAt,
      planExpiresAt: partner.planExpiresAt,
      trialUsed: (partner as any).trialUsed,
      stats: {
        users: usersCount,
        products: productsCount,
        branches: branchesCount,
        orders: ordersCount,
      },
      members,
      products: visibleProducts.map((p: any) => ({
        ...preorderCapacityByProductId.get(p.id),
        id: p.id,
        title: p.name,
        name: p.name,
        price: Number(p.price),
        originalPrice: p.costPrice ? Number(p.costPrice) : undefined,
        image: p.images?.[0]?.url,
        images: p.images?.map((img: any) => img.url),
        category: p.category?.name,
        rating: p.rating,
        reviews: p.reviewCount,
        soldCount: p.soldCount,
        stock: p.stock,
        supplyType: p.supplyType,
        preorderLeadTimeDays: p.preorderLeadTimeDays,
        createdAt: p.createdAt,
        expiryDate:
          p.warehouseInventories?.[0]?.expiryDate?.toISOString() ?? null,
      })),
    });
  } catch (error) {
    console.error("get partner by id error", error);
    return res
      .status(500)
      .json({ message: "Байгууллагын мэдээлэл авахад алдаа гарлаа" });
  }
});

// ─── HR / Staff endpoints ────────────────────────────────────────────────────

const VALID_STAFF_ROLES = ["OWNER", "GENERAL_DIRECTOR", "ADMIN", "STAFF", "VIEWER"] as const;
type StaffRole = (typeof VALID_STAFF_ROLES)[number];

const ROLE_LABEL: Record<StaffRole, string> = {
  OWNER: "Эзэмшигч",
  GENERAL_DIRECTOR: "Ерөнхий захирал",
  ADMIN: "Менежер",
  STAFF: "Ажилтан",
  VIEWER: "Ажиглагч",
};

function mapOrganizationLoginMember(member: {
  id: string;
  role: string;
  isPrimary: boolean;
  isActive: boolean;
  createdAt: Date;
  user: {
    id: string;
    email: string | null;
    isActive: boolean;
    passwordHash: string | null;
    lastLoginAt: Date | null;
    profile: { fullName: string | null; phoneNumber: string | null } | null;
  };
}) {
  const email = member.user.email;
  const phone = member.user.profile?.phoneNumber || null;
  const hasPassword = Boolean(member.user.passwordHash);
  const active = Boolean(member.user.isActive && member.isActive);
  const loginIdentifier = email || phone || null;

  return {
    id: member.id,
    role: member.role,
    isPrimary: member.isPrimary,
    memberActive: member.isActive,
    createdAt: member.createdAt,
    userId: member.user.id,
    email,
    fullName: member.user.profile?.fullName || null,
    phone,
    isActive: member.user.isActive,
    hasPassword,
    canLogin: Boolean(active && hasPassword && loginIdentifier),
    loginIdentifier,
    accountContext: "organization",
    lastLoginAt: member.user.lastLoginAt,
  };
}

async function getOrganizationLoginMembers(
  organizationId: string,
  client: Prisma.TransactionClient | typeof prisma = prisma,
) {
  const members = await client.organizationMember.findMany({
    where: { organizationId, isActive: true, deletedAt: null },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      role: true,
      isPrimary: true,
      isActive: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          email: true,
          isActive: true,
          passwordHash: true,
          lastLoginAt: true,
          profile: { select: { fullName: true, phoneNumber: true } },
        },
      },
    },
  });

  return members.map(mapOrganizationLoginMember);
}

// GET /admin/organizations/:id/staff
router.get(
  "/admin/organizations/:id/staff",
  requireAuth,
  requireAnyPlatformPermission(
    Permission.MANAGE_ORGANIZATIONS,
    Permission.MANAGE_USERS,
  ),
  async (req, res) => {
    const { id: organizationId } = req.params;
    try {
      const members = await prisma.organizationMember.findMany({
        where: { organizationId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          role: true,
          isActive: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              email: true,
              profile: { select: { fullName: true, phoneNumber: true } },
            },
          },
        },
      });
      return res.json(
        members.map((m: (typeof members)[number]) => ({
          id: m.id,
          userId: m.user.id,
          email: m.user.email,
          fullName: m.user.profile?.fullName || "",
          phone: m.user.profile?.phoneNumber || null,
          role: m.role,
          roleLabel: ROLE_LABEL[m.role as StaffRole] ?? m.role,
          isActive: m.isActive,
          createdAt: m.createdAt,
        })),
      );
    } catch (error) {
      console.error("list staff error", error);
      return res
        .status(500)
        .json({ message: "Ажилтнуудын жагсаалт авахад алдаа гарлаа" });
    }
  },
);

// POST /admin/organizations/:id/staff — create a new staff member
router.post(
  "/admin/organizations/:id/staff",
  requireAuth,
  requireAnyPlatformPermission(
    Permission.MANAGE_ORGANIZATIONS,
    Permission.MANAGE_USERS,
  ),
  async (req, res) => {
    const { id: organizationId } = req.params;
    const { fullName, email, phone, password, role } = req.body as {
      fullName?: string;
      email?: string;
      phone?: string;
      password?: string;
      role?: string;
    };

    if (!fullName?.trim()) {
      return res.status(400).json({ message: "Нэр шаардлагатай" });
    }
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
      return res
        .status(400)
        .json({ message: "Имэйл зөв форматтай байх ёстой" });
    }
    const memberRole: StaffRole = VALID_STAFF_ROLES.includes(role as StaffRole)
      ? (role as StaffRole)
      : "STAFF";
    const actor = (req as express.Request & { user: AuthPayload }).user;
    if ((memberRole === "GENERAL_DIRECTOR" || memberRole === "OWNER") &&
        !hasPlatformPermission(actor.role, Permission.MANAGE_ORGANIZATIONS)) {
      return res.status(403).json({ message: "Удирдлагын эрх оноохын тулд байгууллага удирдах эрх шаардлагатай." });
    }

    try {
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true },
      });
      if (!org)
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      if (!(await staffInvitesAvailable(org.id, res))) return;

      const existingUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });

      if (existingUser) {
        const alreadyMember = await prisma.organizationMember.findUnique({
          where: {
            userId_organizationId: { userId: existingUser.id, organizationId },
          },
        });
        if (alreadyMember) {
          return res.status(409).json({
            message:
              "Энэ хэрэглэгч аль хэдийн тухайн байгууллагад бүртгэлтэй байна",
          });
        }
      }

      const passwordHash = password?.trim()
        ? await bcrypt.hash(password.trim(), 10)
        : null;

      const result = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          const user = existingUser
            ? existingUser
            : await tx.user.create({
                data: {
                  email: normalizedEmail,
                  role: PlatformRole.USER,
                  isActive: true,
                  emailVerified: true,
                  onboardingSource: OnboardingSource.ADMIN,
                  ...(passwordHash ? { passwordHash } : {}),
                },
                select: { id: true },
              });

          if (existingUser) {
            await tx.profile.upsert({
              where: { userId: user.id },
              update: {
                ...(phone !== undefined
                  ? { phoneNumber: phone?.trim() || null }
                  : {}),
              },
              create: {
                userId: user.id,
                fullName: fullName.trim(),
                phoneNumber: phone?.trim() || null,
              },
            });
          } else {
            await tx.profile.create({
              data: {
                userId: user.id,
                fullName: fullName.trim(),
                phoneNumber: phone?.trim() || null,
              },
            });
          }

          const member = await tx.organizationMember.create({
            data: {
              userId: user.id,
              organizationId,
              role: memberRole,
              isActive: true,
            },
          });

          if (passwordHash && existingUser) {
            await tx.user.update({
              where: { id: user.id },
              data: { passwordHash },
            });
          }

          return { userId: user.id, memberId: member.id };
        },
      );

      return res.status(201).json({
        memberId: result.memberId,
        userId: result.userId,
        email: normalizedEmail,
        fullName: fullName.trim(),
        role: memberRole,
        roleLabel: ROLE_LABEL[memberRole],
      });
    } catch (error) {
      console.error("create staff error", error);
      return res
        .status(500)
        .json({ message: "Ажилтан бүртгэхэд алдаа гарлаа" });
    }
  },
);

// PATCH /admin/organizations/:id/staff/:memberId/toggle — toggle active
router.patch(
  "/admin/organizations/:id/staff/:memberId/toggle",
  requireAuth,
  requireAnyPlatformPermission(
    Permission.MANAGE_ORGANIZATIONS,
    Permission.MANAGE_USERS,
  ),
  async (req, res) => {
    const { memberId } = req.params;
    try {
      const member = await prisma.organizationMember.findUnique({
        where: { id: memberId },
      });
      if (!member) return res.status(404).json({ message: "Гишүүн олдсонгүй" });
      const updated = await prisma.organizationMember.update({
        where: { id: memberId },
        data: { isActive: !member.isActive },
        select: { id: true, isActive: true },
      });
      return res.json(updated);
    } catch (error) {
      console.error("toggle staff error", error);
      return res.status(500).json({ message: "Идэвхжүүлэхэд алдаа гарлаа" });
    }
  },
);

// DELETE /admin/organizations/:id/staff/:memberId
router.delete(
  "/admin/organizations/:id/staff/:memberId",
  requireAuth,
  requireAnyPlatformPermission(
    Permission.MANAGE_ORGANIZATIONS,
    Permission.MANAGE_USERS,
  ),
  async (req, res) => {
    const { memberId } = req.params;
    try {
      await prisma.organizationMember.delete({ where: { id: memberId } });
      return res.json({ success: true });
    } catch (error) {
      console.error("delete staff error", error);
      return res.status(500).json({ message: "Ажилтан устгахад алдаа гарлаа" });
    }
  },
);

// GET /admin/branches?organizationId= — list branches for a given org
router.get("/admin/branches", requireAuth, async (req, res) => {
  const organizationId = String(req.query.organizationId || "").trim();
  if (!organizationId) {
    return res.status(400).json({ message: "organizationId шаардлагатай" });
  }
  try {
    const branches = await prisma.branch.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, address: true },
    });
    return res.json(branches);
  } catch (error) {
    console.error("list admin branches error", error);
    return res
      .status(500)
      .json({ message: "Салбарын жагсаалт авахад алдаа гарлаа" });
  }
});

router.patch(
  "/partners/:id/branches/:branchId/name",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    const rawName: unknown = req.body?.name;
    if (typeof rawName !== "string" || !rawName.trim() || rawName.trim().length > 200) {
      return res.status(400).json({ message: "Салбарын нэр 1–200 тэмдэгт байна." });
    }
    const name = rawName.trim();
    const { id: organizationId, branchId } = req.params;
    try {
      const branch = await prisma.branch.findFirst({
        where: { id: branchId, organizationId, deletedAt: null, organization: { deletedAt: null } },
        select: { id: true },
      });
      if (!branch) return res.status(404).json({ message: "Салбар олдсонгүй." });
      const duplicate = await prisma.branch.findFirst({
        where: { organizationId, deletedAt: null, id: { not: branchId }, name: { equals: name, mode: "insensitive" } },
        select: { id: true },
      });
      if (duplicate) return res.status(409).json({ message: "Энэ байгууллагад ижил нэртэй салбар байна." });
      const updated = await prisma.branch.update({
        where: { id: branchId, organizationId, deletedAt: null },
        data: { name },
        select: { id: true, name: true },
      });
      return res.json(updated);
    } catch (error: unknown) {
      console.error("rename branch error", error);
      return res.status(500).json({ message: "Салбарын нэр хадгалахад алдаа гарлаа." });
    }
  },
);

router.get("/branches/map", async (_req, res) => {
  try {
    const branches = await prisma.branch.findMany({
      where: {
        deletedAt: null,
        organization: {
          deletedAt: null,
          status: "ACTIVE",
        },
      },
      orderBy: [{ organizationId: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        address: true,
        lat: true,
        lng: true,
        organizationId: true,
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            logoUrl: true,
          },
        },
      },
    });

    res.json(
      branches.map((branch) => ({
        ...branch,
        latitude: branch.lat,
        longitude: branch.lng,
        hasCoordinates: branch.lat !== null && branch.lng !== null,
        mapsUrl:
          branch.lat !== null && branch.lng !== null
            ? `https://maps.google.com/?q=${branch.lat},${branch.lng}`
            : null,
      })),
    );
  } catch (error) {
    console.error("get branch map data error", error);
    res
      .status(500)
      .json({ message: "Салбарын байршлын мэдээлэл авахад алдаа гарлаа" });
  }
});

router.post(
  "/partners/:id/branches",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { name, address, lat, lng } = req.body as {
        name?: string;
        address?: string;
        lat?: number | string;
        lng?: number | string;
      };

      if (!name?.trim() || !address?.trim()) {
        return res
          .status(400)
          .json({ message: "Салбарын нэр болон хаяг заавал шаардлагатай" });
      }

      const branchName = name.trim();
      const branchAddress = address.trim();

      const organization = await prisma.organization.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
          status: true,
        },
      });

      if (!organization) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }
      if (organization.status !== "ACTIVE") {
        return res.status(400).json({
          message: "Зөвхөн active байгууллагад салбар нэмэх боломжтой",
        });
      }

      const hasLatInput =
        lat !== undefined && lat !== null && String(lat).trim() !== "";
      const hasLngInput =
        lng !== undefined && lng !== null && String(lng).trim() !== "";
      const parsedLat = hasLatInput ? Number(lat) : null;
      const parsedLng = hasLngInput ? Number(lng) : null;

      if (hasLatInput !== hasLngInput) {
        return res
          .status(400)
          .json({ message: "Өргөрөг/уртраг хоёуланг нь оруулна уу" });
      }

      if (hasLatInput && hasLngInput) {
        if (
          parsedLat === null ||
          parsedLng === null ||
          !Number.isFinite(parsedLat) ||
          !Number.isFinite(parsedLng)
        ) {
          return res
            .status(400)
            .json({ message: "Өргөрөг/уртраг зөв тоо байх ёстой" });
        }
        if (
          parsedLat < -90 ||
          parsedLat > 90 ||
          parsedLng < -180 ||
          parsedLng > 180
        ) {
          return res
            .status(400)
            .json({ message: "Өргөрөг/уртрагийн range буруу байна" });
        }
      }

      const duplicate = await prisma.branch.findFirst({
        where: {
          organizationId: id,
          deletedAt: null,
          OR: [
            { name: { equals: branchName, mode: "insensitive" } },
            { address: { equals: branchAddress, mode: "insensitive" } },
          ],
        },
        select: { id: true },
      });

      if (duplicate) {
        return res.status(409).json({
          message: "Энэ байгууллагад ижил нэр эсвэл хаягтай салбар байна",
        });
      }

      const created = await prisma.branch.create({
        data: {
          organizationId: id,
          name: branchName,
          address: branchAddress,
          lat: parsedLat,
          lng: parsedLng,
        },
        select: {
          id: true,
          organizationId: true,
          name: true,
          address: true,
          lat: true,
          lng: true,
          createdAt: true,
        },
      });

      const hasCoordinates = created.lat !== null && created.lng !== null;

      res.status(201).json({
        ...created,
        latitude: created.lat,
        longitude: created.lng,
        hasCoordinates,
        mapsUrl: hasCoordinates
          ? `https://maps.google.com/?q=${created.lat},${created.lng}`
          : null,
        organization: {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
          logoUrl: organization.logoUrl,
        },
        createdAt: created.createdAt.toISOString(),
      });
    } catch (error) {
      console.error("create branch error", error);
      res.status(500).json({ message: "Салбар үүсгэхэд алдаа гарлаа" });
    }
  },
);

// Get single partner by slug or id
router.get("/partners/:slugOrId", optionalAuth, async (req, res) => {
  try {
    const { slugOrId } = req.params;

    const partner = await prisma.organization.findFirst({
      where: {
        OR: [{ slug: slugOrId }, { id: slugOrId }],
        deletedAt: null,
      },
      include: {
        _count: {
          select: {
            members: true,
            products: true,
            branches: true,
            orders: true,
          },
        },
        investorProfile: {
          select: {
            id: true,
            tier: true,
            featured: true,
            investmentLevel: true,
            publiclyVisible: true,
          },
        },
        members: {
          where: { isActive: true },
          select: {
            id: true,
            role: true,
            isPrimary: true,
            isActive: true,
            createdAt: true,
            user: {
              select: {
                id: true,
                email: true,
                isActive: true,
                passwordHash: true,
                lastLoginAt: true,
                profile: { select: { fullName: true, phoneNumber: true } },
              },
            },
          },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        },
        products: {
          where: PUBLIC_PRODUCT_STATE_FILTER,
          include: {
            images: true,
            category: true,
          },
          orderBy: {
            createdAt: "desc",
          },
        },
        branches: {
          where: { deletedAt: null },
          select: {
            id: true,
            name: true,
            address: true,
            lat: true,
            lng: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!partner) {
      return res.status(404).json({ message: "Түнш олдсонгүй" });
    }

    const visibleProducts = partner.products;
    const preorderCapacityByProductId = await getPreorderCapacityProgress(
      prisma,
      visibleProducts,
    );

    const result = {
      id: partner.id,
      name: partner.name,
      slug: partner.slug,
      taxId: partner.taxId,
      type: partner.type,
      status: partner.status,
      isVerified: partner.isVerified,
      businessCategory: partner.businessCategory,
      email: partner.email,
      phone: partner.phone,
      logoUrl: partner.logoUrl,
      bannerUrl: partner.bannerUrl,
      address: partner.address,
      description: partner.description,
      shortDescription: partner.shortDescription,
      openingHours: partner.openingHours,
      deliveryText: partner.deliveryText,
      deliveryPrice: partner.deliveryPrice,
      rating: partner.rating,
      reviewCount: partner.reviewCount,
      soldCount: partner.soldCount,
      customers: partner.customerCount,
      years: partner.operatingYears,
      createdAt: partner.createdAt,
      isInvestor: !!partner.investorProfile,
      investorTier: partner.investorProfile?.tier || null,
      investorLevel: partner.investorProfile?.investmentLevel || null,
      investmentAmount: parseInvestmentAmount(
        partner.investorProfile?.investmentLevel,
      ),
      subdomainEnabled: partner.subdomainEnabled,
      planActivatedAt: partner.planActivatedAt,
      planExpiresAt: partner.planExpiresAt,
      stats: {
        users: partner._count.members,
        products: partner._count.products,
        branches: partner._count.branches,
        orders: partner._count.orders,
      },
      members: partner.members.map((m: any) => ({
        id: m.id,
        role: m.role,
        isPrimary: m.isPrimary,
        memberActive: m.isActive,
        createdAt: m.createdAt,
        userId: m.user.id,
        email: m.user.email,
        fullName: m.user.profile?.fullName || null,
        phone: m.user.profile?.phoneNumber || null,
        isActive: m.user.isActive,
        hasPassword: Boolean(m.user.passwordHash),
        lastLoginAt: m.user.lastLoginAt,
      })),
      products: visibleProducts.map((p: any) => ({
        ...preorderCapacityByProductId.get(p.id),
        id: p.id,
        name: p.name,
        title: p.name,
        description: p.description,
        price: Number(p.price),
        originalPrice: p.costPrice ? Number(p.costPrice) : undefined,
        stock: p.stock,
        supplyType: p.supplyType,
        preorderLeadTimeDays: p.preorderLeadTimeDays,
        category: p.category?.name,
        rating: p.rating,
        reviews: p.reviewCount,
        soldCount: p.soldCount,
        image: p.images?.[0]?.url,
        images: p.images?.map((img: any) => img.url),
        createdAt: p.createdAt,
      })),
      branches: partner.branches.map((b: any) => ({
        id: b.id,
        name: b.name,
        address: b.address,
        lat: b.lat,
        lng: b.lng,
        createdAt: b.createdAt,
      })),
    };

    res.json(result);
  } catch (error) {
    console.error("get partner detail error", error);
    res.status(500).json({
      message: "Түншийн мэдээлэл авахад алдаа гарлаа",
    });
  }
});

/* ─── POST /partners/:id/members/:userId/reset-password ─────────────── */
router.post(
  "/partners/:id/members/:userId/reset-password",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { userId } = req.params;

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user)
        return res.status(404).json({ message: "Хэрэглэгч олдсонгүй" });

      // Generate an 8-char temporary password: letters + digits
      const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
      const tempPassword = Array.from(
        { length: 8 },
        () => chars[Math.floor(Math.random() * chars.length)],
      ).join("");

      const hash = await bcrypt.hash(tempPassword, 10);
      await prisma.user.update({
        where: { id: userId },
        data: { passwordHash: hash },
      });

      return res.json({ tempPassword });
    } catch (error) {
      console.error("reset password error", error);
      return res
        .status(500)
        .json({ message: "Нууц үг шинэчлэхэд алдаа гарлаа" });
    }
  },
);

router.post(
  "/partners/:id/members",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id: organizationId } = req.params;
      const { fullName, email, phone, role } = req.body as {
        fullName?: string;
        email?: string;
        phone?: string;
        role?: string;
      };

      const normalizedEmail = normalizeEmail(email);
      if (!fullName?.trim()) {
        return res
          .status(400)
          .json({ message: "Login хэрэглэгчийн нэр шаардлагатай" });
      }
      if (!normalizedEmail || !isValidEmail(normalizedEmail)) {
        return res
          .status(400)
          .json({ message: "Login email зөв форматтай байх ёстой" });
      }

      const organization = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true },
      });
      if (!organization) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }
      if (!(await staffInvitesAvailable(organization.id, res))) return;

      const activeMembersCount = await prisma.organizationMember.count({
        where: { organizationId, isActive: true },
      });
      const resolvedRole: StaffRole = VALID_STAFF_ROLES.includes(
        role as StaffRole,
      )
        ? (role as StaffRole)
        : activeMembersCount === 0
          ? "OWNER"
          : "ADMIN";
      const shouldBePrimary =
        resolvedRole === "OWNER" || activeMembersCount === 0;

      const existingUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, passwordHash: true, profile: { select: { userId: true } } },
      });

      let sameOrganizationMembershipId: string | null = null;

      if (existingUser) {
        const existingMembership = await prisma.organizationMember.findUnique({
          where: {
            userId_organizationId: {
              userId: existingUser.id,
              organizationId,
            },
          },
          select: {
            id: true,
            organizationId: true,
            isActive: true,
            deletedAt: true,
          },
        });

        if (
          existingMembership?.organizationId === organizationId &&
          existingMembership.isActive &&
          !existingMembership.deletedAt
        ) {
          const members = await getOrganizationLoginMembers(organizationId);
          return res.status(409).json({
            message:
              "Энэ хэрэглэгч тухайн байгууллагад аль хэдийн login эрхтэй байна",
            existingUserId: existingUser.id,
            members,
          });
        }

        if (existingMembership?.organizationId === organizationId) {
          sameOrganizationMembershipId = existingMembership.id;
        }
      }

      const inviteToken = existingUser?.passwordHash
        ? null
        : generateInviteToken();
      const inviteTokenExpiresAt = inviteToken ? getInviteTokenExpiry() : null;

      const result = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          if (shouldBePrimary) {
            await tx.organizationMember.updateMany({
              where: { organizationId },
              data: { isPrimary: false },
            });

            if (resolvedRole === "OWNER") {
              await tx.organizationMember.updateMany({
                where: { organizationId, role: "OWNER" },
                data: { role: "ADMIN" },
              });
            }
          }

          const user = existingUser
            ? await tx.user.update({
                where: { id: existingUser.id },
                data: {
                  isActive: true,
                  emailVerified: true,
                },
                select: { id: true, email: true, passwordHash: true },
              })
            : await tx.user.create({
                data: {
                  email: normalizedEmail,
                  role: PlatformRole.USER,
                  isActive: true,
                  emailVerified: true,
                  onboardingSource: OnboardingSource.ADMIN,
                },
                select: { id: true, email: true, passwordHash: true },
              });

          // A personal profile is shared across organizations. Granting another
          // membership must not rewrite it or run the INSERT phone trigger via
          // native upsert, which rejects the account's own reserved phone.
          if (!existingUser?.profile) {
            await tx.profile.create({
              data: {
                userId: user.id,
                fullName: fullName.trim(),
                phoneNumber: phone?.trim() || null,
              },
            });
          }

          if (sameOrganizationMembershipId) {
            await tx.organizationMember.update({
              where: { id: sameOrganizationMembershipId },
              data: {
                role: resolvedRole,
                isPrimary: shouldBePrimary,
                isActive: true,
                deletedAt: null,
              },
            });
          } else {
            await tx.organizationMember.create({
              data: {
                userId: user.id,
                organizationId,
                role: resolvedRole,
                isPrimary: shouldBePrimary,
                isActive: true,
              },
            });
          }

          if (resolvedRole === "OWNER") {
            await syncOwnerPersonalMembershipFromActiveOrgPlan({
              prisma: tx,
              organizationId,
            });
          }

          if (inviteToken && inviteTokenExpiresAt) {
            await tx.vendorSetupToken.create({
              data: {
                userId: user.id,
                token: inviteToken,
                expiresAt: inviteTokenExpiresAt,
              },
            });
          }

          const members = await getOrganizationLoginMembers(organizationId, tx);

          return { members, grantedUserId: user.id };
        },
      );

      return res.status(201).json({
        grantedUserId: result.grantedUserId,
        inviteToken,
        inviteTokenExpiresAt,
        inviteLink: inviteToken
          ? `${VENDOR_APP_URL}/set-password?token=${inviteToken}`
          : null,
        members: result.members,
      });
    } catch (error) {
      console.error("grant vendor login error", error);
      const maybePrisma = error as {
        code?: string;
        meta?: { target?: unknown };
      };
      if (maybePrisma?.code === "P2002") {
        return res.status(409).json({
          message:
            "Энэ утас эсвэл имэйл өөр хэрэглэгчид бүртгэлтэй, эсвэл энэ байгууллагын эрх аль хэдийн олгогдсон байна. Одоо байгаа personal account болон байгууллагын эрхийг шалгана уу.",
        });
      }
      const detail =
        process.env.NODE_ENV === "production" || !(error instanceof Error)
          ? ""
          : `: ${error.message}`;
      return res
        .status(500)
        .json({ message: `Vendor login эрх олгоход алдаа гарлаа${detail}` });
    }
  },
);

router.patch(
  "/partners/:id/members/:userId/role",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id: organizationId, userId } = req.params;
      const { role } = req.body as { role?: string };

      if (!role || role === "OWNER" || !VALID_STAFF_ROLES.includes(role as StaffRole)) {
        return res.status(400).json({
          message: "Ажилтны албан тушаал буруу байна.",
        });
      }

      const target = await prisma.organizationMember.findFirst({
        where: {
          organizationId,
          userId,
          isActive: true,
          deletedAt: null,
        },
        select: { id: true, role: true, isPrimary: true },
      });

      if (!target) {
        return res
          .status(404)
          .json({ message: "Role солих хэрэглэгч олдсонгүй" });
      }

      // A default membership can be an employee in this company. Ownership
      // transfers have their own endpoint and are identified by role.
      if (target.role === "OWNER") {
        return res.status(409).json({
          message:
            "Owner эрхийг dropdown-оор солихгүй. Эхлээд өөр user-г Owner болгоно уу.",
        });
      }

      const members = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          const updated = await tx.organizationMember.updateMany({
            where: { id: target.id, organizationId, role: target.role, isActive: true, deletedAt: null },
            data: { role: role as StaffRole },
          });
          if (!updated.count) return null;

          return getOrganizationLoginMembers(organizationId, tx);
        },
      );

      if (!members) return res.status(409).json({ message: "Ажилтны эрх өөрчлөгдсөн байна. Жагсаалтыг шинэчилнэ үү." });
      return res.json({ members });
    } catch (error) {
      console.error("change vendor login role error", error);
      return res.status(500).json({ message: "Role солиход алдаа гарлаа" });
    }
  },
);

router.delete(
  "/partners/:id/members/:userId",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id: organizationId, userId } = req.params;

      const target = await prisma.organizationMember.findFirst({
        where: {
          organizationId,
          userId,
          isActive: true,
          deletedAt: null,
        },
        select: { id: true, role: true, isPrimary: true },
      });

      if (!target) {
        return res
          .status(404)
          .json({ message: "Нэвтрэх эрхтэй хэрэглэгч олдсонгүй" });
      }

      if (target.role === "OWNER" || target.isPrimary) {
        return res.status(409).json({
          message:
            "Owner-ийн нэвтрэх эрхийг шууд хасах боломжгүй. Эхлээд өөр хэрэглэгчийг Owner болгоно уу.",
        });
      }

      const members = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          await tx.organizationMember.update({
            where: { id: target.id },
            data: {
              isActive: false,
              isPrimary: false,
              deletedAt: new Date(),
            },
          });

          return getOrganizationLoginMembers(organizationId, tx);
        },
      );

      return res.json({ success: true, members });
    } catch (error) {
      console.error("revoke vendor login access error", error);
      return res
        .status(500)
        .json({ message: "Нэвтрэх эрх хасахад алдаа гарлаа" });
    }
  },
);

router.patch(
  "/partners/:id/members/:userId",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id: organizationId, userId } = req.params;
      const { phone } = req.body as { phone?: unknown };

      const target = await prisma.organizationMember.findFirst({
        where: {
          organizationId,
          userId,
          isActive: true,
          deletedAt: null,
        },
        select: {
          id: true,
          user: {
            select: {
              id: true,
              email: true,
              profile: { select: { fullName: true, phoneNumber: true } },
            },
          },
          organization: { select: { name: true } },
        },
      });

      if (!target) {
        return res
          .status(404)
          .json({ message: "Засах login хэрэглэгч олдсонгүй" });
      }

      const normalized = normalizeLoginPhone(phone);
      if (normalized.error) {
        return res.status(400).json({ message: normalized.error });
      }

      const duplicate = await assertVendorPhoneIsAvailable(
        normalized.phone,
        userId,
      );
      if (duplicate) {
        return res.status(409).json({
          message:
            "Энэ login утас өөр идэвхтэй vendor user дээр бүртгэлтэй байна",
          duplicateUserId: duplicate.userId,
          duplicateEmail: duplicate.user.email,
        });
      }

      if (!target.user.email) {
        return res.status(400).json({
          message:
            "Энэ login хэрэглэгч email-гүй тул email баталгаажуулалт илгээх боломжгүй",
        });
      }

      const token = jwt.sign(
        {
          purpose: "vendor-login-phone-change",
          organizationId,
          userId,
          phone: normalized.phone,
        } satisfies VendorPhoneConfirmToken,
        JWT_SECRET,
        { expiresIn: "24h" },
      );
      const confirmUrl = `${VENDOR_APP_URL}/confirm-phone?token=${encodeURIComponent(token)}`;

      await sendVendorPhoneConfirmationEmail({
        email: target.user.email,
        fullName: target.user.profile?.fullName,
        organizationName: target.organization.name,
        phone: normalized.phone,
        confirmUrl,
      });

      return res.json({
        pendingConfirmation: true,
        email: target.user.email,
        maskedEmail: target.user.email.replace(/^(.{2}).*(@.*)$/, "$1***$2"),
        currentPhone: target.user.profile?.phoneNumber || null,
        requestedPhone: normalized.phone,
        expiresInHours: 24,
      });
    } catch (error) {
      console.error("update vendor login member error", error);
      return res.status(500).json({
        message: "Login утас баталгаажуулах email илгээхэд алдаа гарлаа",
      });
    }
  },
);

router.post("/partners/members/confirm-phone", async (req, res) => {
  try {
    const { token } = req.body as { token?: string };
    if (!token) {
      return res.status(400).json({ message: "Token шаардлагатай" });
    }

    let payload: VendorPhoneConfirmToken;
    try {
      payload = jwt.verify(token, JWT_SECRET) as VendorPhoneConfirmToken;
    } catch {
      return res.status(400).json({
        message: "Баталгаажуулах холбоос буруу эсвэл хугацаа дууссан байна",
      });
    }

    if (payload.purpose !== "vendor-login-phone-change") {
      return res.status(400).json({ message: "Token зориулалт буруу байна" });
    }

    const result = await updateVendorLoginPhone(
      payload.organizationId,
      payload.userId,
      payload.phone,
    );

    if (!result.ok) {
      return res.status(result.status).json({
        message: result.message,
        duplicateUserId: result.duplicateUserId,
        duplicateEmail: result.duplicateEmail,
      });
    }

    return res.json({ success: true, phone: payload.phone });
  } catch (error) {
    console.error("confirm vendor login phone error", error);
    return res
      .status(500)
      .json({ message: "Login утас баталгаажуулахад алдаа гарлаа" });
  }
});

router.post(
  "/partners/:id/members/:userId/invite-link",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id, userId } = req.params;

      const member = await prisma.organizationMember.findFirst({
        where: { organizationId: id, userId, isActive: true },
        select: { id: true, user: { select: { id: true, email: true } } },
      });

      if (!member) {
        return res
          .status(404)
          .json({ message: "Энэ байгууллагын идэвхтэй login user олдсонгүй" });
      }

      if (!(await staffInvitesAvailable(String(id), res))) return;

      const inviteToken = generateInviteToken();
      const inviteTokenExpiresAt = getInviteTokenExpiry();

      await prisma.vendorSetupToken.create({
        data: {
          userId: userId,
          token: inviteToken,
          expiresAt: inviteTokenExpiresAt,
        },
      });

      return res.json({
        email: member.user.email,
        inviteToken,
        inviteTokenExpiresAt,
        inviteLink: `${VENDOR_APP_URL}/set-password?token=${inviteToken}`,
      });
    } catch (error) {
      console.error("generate vendor invite link error", error);
      return res
        .status(500)
        .json({ message: "Invite link үүсгэхэд алдаа гарлаа" });
    }
  },
);

router.patch(
  "/partners/:id/members/:userId/owner",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id, userId } = req.params;

      const target = await prisma.organizationMember.findFirst({
        where: { organizationId: id, userId, isActive: true },
        select: { id: true },
      });

      if (!target) {
        return res
          .status(404)
          .json({ message: "Owner болгох идэвхтэй хэрэглэгч олдсонгүй" });
      }

      const members = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          await tx.organizationMember.updateMany({
            where: {
              organizationId: id,
              userId: { not: userId },
              role: "OWNER",
            },
            data: { role: "ADMIN", isPrimary: false },
          });

          await tx.organizationMember.updateMany({
            where: { organizationId: id, userId: { not: userId } },
            data: { isPrimary: false },
          });

          await tx.organizationMember.update({
            where: { id: target.id },
            data: { role: "OWNER", isPrimary: true, isActive: true },
          });

          await syncOwnerPersonalMembershipFromActiveOrgPlan({
            prisma: tx,
            organizationId: id,
          });

          return getOrganizationLoginMembers(id, tx);
        },
      );

      return res.json({ members });
    } catch (error) {
      console.error("change owner error", error);
      return res.status(500).json({ message: "Owner солиход алдаа гарлаа" });
    }
  },
);

router.patch(
  "/partners/:id/category",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { businessCategory } = req.body;

      const updated = await prisma.organization.update({
        where: { id },
        data: { businessCategory: businessCategory || null },
        select: { id: true, name: true, businessCategory: true },
      });

      res.json(updated);
    } catch (error) {
      console.error("update businessCategory error", error);
      res
        .status(500)
        .json({ message: "BusinessCategory шинэчлэхэд алдаа гарлаа" });
    }
  },
);

// Upload organization image (logo or cover)
router.post(
  "/partners/upload-image",
  requireAuth,
  orgImageUpload.single("image"),
  async (req, res) => {
    try {
      const user = (req as any).user as AuthPayload;
      if (!req.file) {
        return res.status(400).json({ message: "Зураг файл шаардлагатай" });
      }

      const ext = path.extname(req.file.originalname).toLowerCase() || ".jpg";
      const fileName = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`;

      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
        const localPath = path.join(orgImagesDir, fileName);
        await fs.promises.writeFile(localPath, req.file.buffer);
        return res.json({ url: `/api/partners/uploads/${fileName}` });
      }

      const filePath = `organizations/${fileName}`;

      const { error } = await getSupabase()
        .storage.from(ORG_IMAGES_BUCKET)
        .upload(filePath, req.file.buffer, {
          contentType: req.file.mimetype,
          upsert: false,
        });

      if (error) {
        console.error("org image upload error", error);
        return res.status(500).json({
          message: "Зураг upload хийхэд алдаа гарлаа",
          error: error.message,
        });
      }

      const { data: publicUrlData } = getSupabase()
        .storage.from(ORG_IMAGES_BUCKET)
        .getPublicUrl(filePath);

      return res.json({ url: publicUrlData.publicUrl });
    } catch (error) {
      console.error("org image upload error", error);
      return res.status(500).json({
        message: "Зураг upload хийхэд алдаа гарлаа",
        error: String(error),
      });
    }
  },
);

// Update partner profile (organization managers can update their own org,
// platform admins can update any organization).
router.patch("/partners/:id/profile", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const user = (req as any).user as AuthPayload;

    // A membership alone is not enough: STAFF and VIEWER accounts must never
    // be able to mutate their employer's public company profile.
    const isAdmin = user.role === "ADMIN" || user.role === "SUPER_ADMIN";
    if (!isAdmin) {
      const membership = await prisma.organizationMember.findFirst({
        where: {
          userId: user.userId,
          organizationId: id,
          isActive: true,
          deletedAt: null,
          role: { in: ["OWNER", "ADMIN"] },
        },
        select: { id: true },
      });
      if (!membership) {
        return res
          .status(403)
          .json({ message: "Энэ байгууллагын мэдээллийг засах эрхгүй байна" });
      }
    }

    const {
      name,
      phone,
      email,
      address,
      logoUrl,
      bannerUrl,
      businessCategory,
      description,
      shortDescription,
      openingHours,
      deliveryText,
      deliveryPrice,
      operatingYears,
    } = req.body;

    const updateData: Record<string, any> = {};

    if (name !== undefined) {
      const normalizedName = String(name).trim();
      if (!normalizedName) {
        return res
          .status(400)
          .json({ message: "Байгууллагын нэр шаардлагатай" });
      }
      updateData.name = normalizedName;
    }
    if (phone !== undefined) updateData.phone = phone;
    if (email !== undefined) updateData.email = email;
    if (address !== undefined) updateData.address = address;
    if (logoUrl !== undefined) updateData.logoUrl = logoUrl;
    if (bannerUrl !== undefined) updateData.bannerUrl = bannerUrl;
    if (businessCategory !== undefined)
      updateData.businessCategory = businessCategory || null;
    if (description !== undefined) updateData.description = description;
    if (shortDescription !== undefined)
      updateData.shortDescription = shortDescription;
    if (openingHours !== undefined) updateData.openingHours = openingHours;
    if (deliveryText !== undefined) updateData.deliveryText = deliveryText;
    if (deliveryPrice !== undefined) updateData.deliveryPrice = deliveryPrice;
    if (operatingYears !== undefined)
      updateData.operatingYears = operatingYears;

    const updated = await prisma.organization.update({
      where: { id },
      data: updateData,
    });

    res.json({
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      phone: updated.phone,
      email: updated.email,
      address: updated.address,
      logoUrl: updated.logoUrl,
      bannerUrl: updated.bannerUrl,
      businessCategory: updated.businessCategory,
      description: updated.description,
      shortDescription: updated.shortDescription,
      openingHours: updated.openingHours,
      deliveryText: updated.deliveryText,
      deliveryPrice: updated.deliveryPrice,
      operatingYears: updated.operatingYears,
    });
  } catch (error) {
    console.error("update partner profile error", error);
    res.status(500).json({ message: "Профайл шинэчлэхэд алдаа гарлаа" });
  }
});

// Get deleted organizations (trash)
router.get("/partners/deleted/list", async (req, res) => {
  try {
    const deletedOrgs = await prisma.organization.findMany({
      where: {
        deletedAt: { not: null },
      },
      orderBy: {
        deletedAt: "desc",
      },
      select: {
        id: true,
        name: true,
        slug: true,
        email: true,
        phone: true,
        deletedAt: true,
        deletionReason: true,
        deletedBy: true,
        scheduledPermanentDeletionAt: true,
        _count: {
          select: {
            members: true,
            products: true,
            orders: true,
          },
        },
      },
    });

    res.json(deletedOrgs);
  } catch (error) {
    console.error("get deleted organizations error", error);
    res
      .status(500)
      .json({ message: "Устгасан байгууллагуудыг авахад алдаа гарлаа" });
  }
});

// Delete organization (soft delete with reason, 30 days retention)
router.delete(
  "/partners/:id",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { reason, deletedBy } = req.body;

      if (!reason || reason.trim().length < 5) {
        return res.status(400).json({
          message: "Устгах шалтгааныг дор хаяж 5 тэмдэгтээр бичнэ үү",
        });
      }

      // Check if organization exists
      const org = await prisma.organization.findUnique({
        where: { id },
        include: {
          _count: {
            select: {
              orders: true,
              products: true,
              members: true,
            },
          },
        },
      });

      if (!org) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }

      // Calculate 30 days from now for permanent deletion
      const scheduledPermanentDeletionAt = new Date();
      scheduledPermanentDeletionAt.setDate(
        scheduledPermanentDeletionAt.getDate() + 30,
      );

      // Soft delete - set deletedAt timestamp
      await prisma.organization.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          deletionReason: reason.trim(),
          deletedBy: deletedBy || "admin",
          scheduledPermanentDeletionAt,
          status: "SUSPENDED",
        },
      });

      // Also deactivate all members of this organization
      await prisma.organizationMember.updateMany({
        where: { organizationId: id },
        data: {
          isActive: false,
        },
      });

      res.json({
        success: true,
        message:
          "Байгууллага амжилттай устгагдлаа. 30 хоногийн дараа бүрмөсөн устгагдана.",
        deletedOrg: {
          id: org.id,
          name: org.name,
          scheduledPermanentDeletionAt,
        },
      });
    } catch (error) {
      console.error("delete organization error", error);
      res.status(500).json({ message: "Байгууллага устгахад алдаа гарлаа" });
    }
  },
);

// Restore deleted organization
router.post(
  "/partners/:id/restore",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id } = req.params;

      const org = await prisma.organization.findUnique({
        where: { id },
      });

      if (!org) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }

      if (!org.deletedAt) {
        return res
          .status(400)
          .json({ message: "Энэ байгууллага устгагдаагүй байна" });
      }

      // Restore organization
      await prisma.organization.update({
        where: { id },
        data: {
          deletedAt: null,
          deletionReason: null,
          deletedBy: null,
          scheduledPermanentDeletionAt: null,
          status: "ACTIVE",
        },
      });

      // Restore members
      await prisma.organizationMember.updateMany({
        where: { organizationId: id },
        data: {
          isActive: true,
        },
      });

      res.json({
        success: true,
        message: "Байгууллага амжилттай сэргээгдлээ",
        restoredOrg: {
          id: org.id,
          name: org.name,
        },
      });
    } catch (error) {
      console.error("restore organization error", error);
      res.status(500).json({ message: "Байгууллага сэргээхэд алдаа гарлаа" });
    }
  },
);

// Permanently delete organization (only after 30 days or by force)
router.delete(
  "/partners/:id/permanent",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { force } = req.body;

      const org = await prisma.organization.findUnique({
        where: { id },
      });

      if (!org) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }

      if (!org.deletedAt) {
        return res.status(400).json({
          message: "Зөвхөн устгагдсан байгууллагыг бүрмөсөн устгах боломжтой",
        });
      }

      // Check if 30 days have passed (unless force is true)
      if (
        !force &&
        org.scheduledPermanentDeletionAt &&
        new Date() < org.scheduledPermanentDeletionAt
      ) {
        const daysLeft = Math.ceil(
          (org.scheduledPermanentDeletionAt.getTime() - Date.now()) /
            (1000 * 60 * 60 * 24),
        );
        return res.status(400).json({
          message: `Бүрмөсөн устгах хугацаа болоогүй байна. ${daysLeft} хоног үлдсэн.`,
        });
      }

      // Permanently delete (cascade will handle related records based on schema)
      await prisma.organization.delete({
        where: { id },
      });

      res.json({
        success: true,
        message: "Байгууллага бүрмөсөн устгагдлаа",
      });
    } catch (error) {
      console.error("permanent delete organization error", error);
      res
        .status(500)
        .json({ message: "Байгууллага бүрмөсөн устгахад алдаа гарлаа" });
    }
  },
);

/* ─── GET /admin/organizations/import-template ──────────────────────── */
router.get(
  "/admin/organizations/import-template",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  (_req, res) => {
    try {
      const templateData = [
        {
          "Овог, нэр": "Ванчигийн Даваабаатар",
          "Байгууллагын нэр (name)": "Зандан хүрэн тэмээт хоршоо",
          "Байгууллагын регистрийн дугаар": "3262804",
          "Байгууллагын төрөл (Олон сонголттой)":
            "Үйлдвэрлэгч, Хүнсний дэлгүүр / жижиглэн худалдаа",
          "Хаяг (аймаг/дүүрэг, хороо)": "Говь Алтай аймаг Төгрөг сум",
          "Утасны дугаар": "99042553",
          "И-мэйл хаяг": "davaa5482@gmail.com",
        },
        {
          "Овог, нэр": "Батын Болд",
          "Байгууллагын нэр (name)": "Монгол Органик ХХК",
          "Байгууллагын регистрийн дугаар": "1234567",
          "Байгууллагын төрөл (Олон сонголттой)": "Үйлдвэрлэгч",
          "Хаяг (аймаг/дүүрэг, хороо)": "Улаанбаатар, Баянзүрх дүүрэг",
          "Утасны дугаар": "88001122",
          "И-мэйл хаяг": "bold@example.mn",
        },
      ];

      const ws = XLSX.utils.json_to_sheet(templateData);
      ws["!cols"] = [
        { wch: 24 },
        { wch: 30 },
        { wch: 26 },
        { wch: 38 },
        { wch: 28 },
        { wch: 14 },
        { wch: 24 },
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Байгууллагууд");

      const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

      res.setHeader(
        "Content-Disposition",
        'attachment; filename="organization_import_template.xlsx"',
      );
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      return res.send(Buffer.from(buf));
    } catch (error) {
      console.error("org template download error", error);
      return res.status(500).json({ message: "Template татахад алдаа гарлаа" });
    }
  },
);

/* ─── POST /admin/organizations/import ─────────────────────────────── */
router.post(
  "/admin/organizations/import",
  requireAuth,
  requirePlatformPermission(Permission.MANAGE_ORGANIZATIONS),
  orgImportUpload.single("file"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: "Excel/ODS файл шаардлагатай" });
      }

      const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) {
        return res.status(400).json({ message: "Файл хоосон байна" });
      }

      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        workbook.Sheets[sheetName],
      );
      if (!rows.length) {
        return res.status(400).json({ message: "Файлд мэдээлэл олдсонгүй" });
      }

      if (rows.length > 200) {
        return res.status(400).json({
          message: "Нэг удаад 200-аас олон байгууллага оруулах боломжгүй",
        });
      }

      // Column name mapping — exact match to the ODS template
      const colMap = {
        ownerFullName: ["Овог, нэр", "ownerFullName", "Овог нэр"],
        name: [
          "Байгууллагын нэр (name)",
          "name",
          "Нэр",
          "нэр",
          "Байгууллагын нэр",
          "Компаний нэр",
        ],
        taxId: [
          "Байгууллагын регистрийн дугаар",
          "taxId",
          "Татварын дугаар",
          "РД",
          "Регистрийн дугаар",
        ],
        type: [
          "Байгууллагын төрөл (Олон сонголттой)",
          "type",
          "Төрөл",
          "төрөл",
        ],
        address: ["Хаяг (аймаг/дүүрэг, хороо)", "address", "Хаяг", "хаяг"],
        phone: ["Утасны дугаар", "phone", "Утас", "утас"],
        ownerEmail: ["И-мэйл хаяг", "ownerEmail", "email", "Email", "И-мэйл"],
      };

      const normalizeHeader = (value: string) =>
        value.trim().replace(/\s+/g, " ").toLowerCase();

      const resolveCol = (
        row: Record<string, unknown>,
        keys: string[],
      ): unknown => {
        const normalizedKeys = new Set(keys.map(normalizeHeader));
        for (const [rawKey, value] of Object.entries(row)) {
          if (!normalizedKeys.has(normalizeHeader(rawKey))) continue;
          if (
            value !== undefined &&
            value !== null &&
            String(value).trim() !== ""
          )
            return value;
        }
        return undefined;
      };

      const results: {
        created: number;
        skipped: number;
        errors: Array<{ row: number; name: string; reason: string }>;
        organizations: Array<{
          id: string;
          name: string;
          email: string;
          inviteLink: string | null;
        }>;
      } = { created: 0, skipped: 0, errors: [], organizations: [] };

      // Pre-check for duplicates within the file
      const emailsInFile = new Map<string, number>();
      const namesInFile = new Map<string, number>();
      const duplicateRowIndexes = new Set<number>();
      for (let i = 0; i < rows.length; i++) {
        const email = resolveCol(rows[i], colMap.ownerEmail);
        const name = resolveCol(rows[i], colMap.name);
        if (email) {
          const normalized = String(email).trim().toLowerCase();
          if (emailsInFile.has(normalized)) {
            results.errors.push({
              row: i + 2,
              name: name ? String(name).trim() : "(нэргүй)",
              reason: `Email "${normalized}" файл дотор давхардсан (мөр ${emailsInFile.get(normalized)})`,
            });
            duplicateRowIndexes.add(i);
          } else {
            emailsInFile.set(normalized, i + 2);
          }
        }
        if (name) {
          const normalized = String(name).trim().toLowerCase();
          if (namesInFile.has(normalized)) {
            // Allow duplicate names within file but warn
          }
          namesInFile.set(normalized, i + 2);
        }
      }

      // Track emails already processed in this batch to skip in-file duplicates
      const processedEmails = new Set<string>();

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const rowNum = i + 2;

        const name = resolveCol(row, colMap.name);
        const ownerEmail = resolveCol(row, colMap.ownerEmail);
        const ownerFullName = resolveCol(row, colMap.ownerFullName);
        const phone = resolveCol(row, colMap.phone);
        const address = resolveCol(row, colMap.address);
        const type = resolveCol(row, colMap.type);
        const taxId = resolveCol(row, colMap.taxId);

        const orgName = name ? String(name).trim() : "";
        const emailStr = ownerEmail
          ? String(ownerEmail).trim().toLowerCase()
          : "";

        if (duplicateRowIndexes.has(i)) {
          results.skipped++;
          continue;
        }

        // Validation
        if (!orgName) {
          results.errors.push({
            row: rowNum,
            name: "(хоосон)",
            reason: "Байгууллагын нэр заавал шаардлагатай",
          });
          results.skipped++;
          continue;
        }

        if (!emailStr || !emailStr.includes("@")) {
          results.errors.push({
            row: rowNum,
            name: orgName,
            reason: "Owner email буруу эсвэл хоосон",
          });
          results.skipped++;
          continue;
        }

        // Skip if already processed in this batch (in-file duplicate)
        if (processedEmails.has(emailStr)) {
          continue; // Already reported as duplicate
        }
        processedEmails.add(emailStr);

        // Check existing user with active org
        const existingUser = await prisma.user.findUnique({
          where: { email: emailStr },
          select: { id: true, passwordHash: true },
        });

        // Check duplicate organization by name
        const existingOrg = await prisma.organization.findFirst({
          where: {
            name: { equals: orgName, mode: "insensitive" },
            deletedAt: null,
          },
          select: { id: true, name: true },
        });
        if (existingOrg) {
          results.errors.push({
            row: rowNum,
            name: orgName,
            reason: `"${existingOrg.name}" нэртэй байгууллага аль хэдийн бүртгэлтэй`,
          });
          results.skipped++;
          continue;
        }

        // Check duplicate by taxId. taxId is globally unique, including soft-deleted organizations.
        const resolvedTaxId = taxId ? String(taxId).trim() : null;
        if (resolvedTaxId) {
          const existingTax = await prisma.organization.findFirst({
            where: { taxId: resolvedTaxId },
            select: { id: true, name: true, deletedAt: true },
          });
          if (existingTax) {
            results.errors.push({
              row: rowNum,
              name: orgName,
              reason: existingTax.deletedAt
                ? `Татварын дугаар "${resolvedTaxId}" устгагдсан "${existingTax.name}" байгууллагад бүртгэлтэй байна. Сэргээх эсвэл бүрмөсөн устгаад дахин импорт хийнэ үү.`
                : `Татварын дугаар "${resolvedTaxId}" "${existingTax.name}" байгууллагад бүртгэлтэй`,
            });
            results.skipped++;
            continue;
          }
        }

        // Create organization + user + invite
        try {
          const slug = await generateUniqueOrganizationSlug(orgName);
          const finalTaxId =
            resolvedTaxId || (await generateUniqueTaxId("TEMP"));
          const inviteToken = existingUser?.passwordHash
            ? null
            : generateInviteToken();
          const inviteTokenExpiresAt = inviteToken
            ? getInviteTokenExpiry()
            : null;

          const orgType =
            type &&
            Object.values(OrgType).includes(String(type).trim() as OrgType)
              ? (String(type).trim() as OrgType)
              : (() => {
                  // Map Mongolian type names to enum
                  const typeStr = type ? String(type).toLowerCase() : "";
                  if (typeStr.includes("үйлдвэрлэгч")) return OrgType.SUPPLIER;
                  if (
                    typeStr.includes("дэлгүүр") ||
                    typeStr.includes("худалдаа")
                  )
                    return OrgType.VENDOR;
                  if (
                    typeStr.includes("бизнес") ||
                    typeStr.includes("customer")
                  )
                    return OrgType.BUSINESS_CUSTOMER;
                  return OrgType.SUPPLIER;
                })();

          const resolvedOwnerName = ownerFullName
            ? String(ownerFullName).trim()
            : orgName;

          const resolvedPhone = phone ? String(phone).trim() : null;

          const result = await prisma.$transaction(
            async (tx: Prisma.TransactionClient) => {
              const organization = await tx.organization.create({
                data: {
                  name: orgName,
                  slug,
                  taxId: finalTaxId,
                  type: orgType,
                  status: OrgStatus.ACTIVE,
                  email: emailStr,
                  phone: resolvedPhone,
                  address: address ? String(address).trim() : null,
                  isVerified: false,
                },
                select: { id: true, name: true },
              });

              const user = existingUser
                ? await tx.user.update({
                    where: { id: existingUser.id },
                    data: {
                      isActive: true,
                      emailVerified: true,
                    },
                    select: { id: true, email: true },
                  })
                : await tx.user.create({
                    data: {
                      email: emailStr,
                      role: PlatformRole.USER,
                      isActive: true,
                      emailVerified: true,
                      onboardingSource: OnboardingSource.ADMIN,
                    },
                    select: { id: true, email: true },
                  });

              await tx.profile.upsert({
                where: { userId: user.id },
                update: {
                  fullName: resolvedOwnerName,
                  phoneNumber: resolvedPhone,
                },
                create: {
                  userId: user.id,
                  fullName: resolvedOwnerName,
                  phoneNumber: resolvedPhone,
                },
              });

              if (inviteToken && inviteTokenExpiresAt) {
                await tx.vendorSetupToken.create({
                  data: {
                    userId: user.id,
                    token: inviteToken,
                    expiresAt: inviteTokenExpiresAt,
                  },
                });
              }

              await tx.organizationMember.create({
                data: {
                  userId: user.id,
                  organizationId: organization.id,
                  role: "OWNER",
                  isPrimary: true,
                  isActive: true,
                },
              });

              return { organization, user };
            },
          );

          results.organizations.push({
            id: result.organization.id,
            name: result.organization.name,
            email: result.user.email,
            inviteLink: inviteToken
              ? `${VENDOR_APP_URL}/set-password?token=${inviteToken}`
              : null,
          });
          results.created++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const maybePrisma = err as {
            code?: string;
            meta?: { target?: unknown };
          };
          let reason = msg;
          if (maybePrisma?.code === "P2002") {
            const target = Array.isArray(maybePrisma.meta?.target)
              ? maybePrisma.meta?.target.join(",")
              : String(maybePrisma.meta?.target || "");
            reason = target.includes("taxId")
              ? "Татварын дугаар давхардсан"
              : target.includes("slug")
                ? "Байгууллагын нэр давхардсан"
                : target.includes("email")
                  ? "Email давхардсан"
                  : `Давхардсан утга (${target})`;
          }
          results.errors.push({ row: rowNum, name: orgName, reason });
          results.skipped++;
        }
      }

      return res.json({
        message: `${results.created} байгууллага амжилттай бүртгэгдлээ`,
        total: rows.length,
        ...results,
      });
    } catch (error) {
      console.error("import organizations error", error);
      return res
        .status(500)
        .json({ message: "Импорт хийхэд алдаа гарлаа", error: String(error) });
    }
  },
);

export default router;
