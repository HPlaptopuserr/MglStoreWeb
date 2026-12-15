import { Router, type Router as ExpressRouter } from "express";
import { rateLimit } from "express-rate-limit";
import { listClubPosDiscounts } from "../../../services/mgl-club-pos-discounts";
import { prisma, type Prisma } from "@mgl/database";
import {
  normalizeCafeRegularCustomerPhone,
  isMglClubPosMembership,
} from "@mgl/types";
import {
  canAccessPosOrganization,
  requireAdminUser,
  requirePosUser,
} from "./_shared";
import {
  CLUB_POS_GRANT_PREFIX,
  HYPERMARKET_ORGANIZATION_ID,
  clubPosStoreKey,
  isClubPosStoreEnabled,
  readClubPosGrant,
  resolveClubPosMembership,
} from "../../../services/mgl-club-pos";

const eligibleStores: Prisma.OrganizationWhereInput = {
  deletedAt: null,
  status: "ACTIVE",
  OR: [
    { id: HYPERMARKET_ORGANIZATION_ID },
    { phone: "99051206" },
    {
      members: {
        some: {
          role: "OWNER",
          isActive: true,
          user: {
            isActive: true,
            deletedAt: null,
            profile: { phoneNumber: "99051206" },
          },
        },
      },
    },
  ],
};

const router: ExpressRouter = Router();
router.use(
  ["/pos/club-membership", "/admin/mgl-club/pos"],
  (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  },
);
const limit = rateLimit({
  windowMs: 60_000,
  limit: 40,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

router.get("/pos/club-membership", limit, async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    const organizationId = String(
      req.query.organizationId || actor.organizationId || "",
    );
    if (!organizationId || !canAccessPosOrganization(actor, organizationId))
      return res.sendStatus(403);
    const enabled = await isClubPosStoreEnabled(organizationId);
    if (!req.query.phone) return res.json({ enabled });
    if (!enabled)
      return res
        .status(403)
        .json({ message: "Энэ дэлгүүрт MGL Club хөнгөлөлт идэвхгүй байна." });
    const phone = normalizeCafeRegularCustomerPhone(req.query.phone);
    if (!phone)
      return res.status(400).json({ message: "8 оронтой утас оруулна уу." });
    return res.json({
      enabled,
      membership: await resolveClubPosMembership(phone),
    });
  } catch {
    return res
      .status(503)
      .json({ message: "Гишүүнчлэлийг шалгаж чадсангүй. Дахин оролдоно уу." });
  }
});

router.get("/admin/mgl-club/pos", async (req, res) => {
  try {
    if (!(await requireAdminUser(req, res))) return;
    const [grants, stores] = await Promise.all([
      prisma.siteSetting.findMany({
        where: { key: { startsWith: CLUB_POS_GRANT_PREFIX } },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
      prisma.organization.findMany({
        where: {
          ...eligibleStores,
        },
        select: { id: true, name: true, phone: true },
      }),
    ]);
    return res.json({
      memberships: grants
        .map((row) => readClubPosGrant(row.value))
        .filter(isMglClubPosMembership),
      stores: await Promise.all(
        stores.map(async (store) => ({
          ...store,
          enabled: await isClubPosStoreEnabled(store.id),
        })),
      ),
    });
  } catch {
    return res
      .status(503)
      .json({ message: "Гишүүнчлэлийн мэдээлэл авахад алдаа гарлаа." });
  }
});

router.get("/admin/mgl-club/pos/discounts", async (req, res) => {
  try {
    if (!(await requireAdminUser(req, res))) return;
    const rawPhone = req.query.phone;
    const phone = rawPhone
      ? normalizeCafeRegularCustomerPhone(rawPhone)
      : undefined;
    const cursor =
      typeof req.query.cursor === "string" ? req.query.cursor : undefined;
    const organizationId =
      typeof req.query.organizationId === "string"
        ? req.query.organizationId
        : undefined;
    if (
      (rawPhone && !phone) ||
      (cursor &&
        (!cursor.startsWith("club-pos-discount:") || cursor.length > 100)) ||
      (organizationId && organizationId.length > 100)
    )
      return res
        .status(400)
        .json({ message: "Утас эсвэл шүүлтүүр буруу байна." });
    return res.json(
      await listClubPosDiscounts({
        phone: phone || undefined,
        organizationId,
        cursor,
      }),
    );
  } catch {
    return res
      .status(503)
      .json({ message: "Хөнгөлөлтийн бүртгэл ачаалж чадсангүй." });
  }
});

router.post("/admin/mgl-club/pos/memberships", limit, async (req, res) => {
  try {
    const actor = await requireAdminUser(req, res);
    if (!actor) return;
    const input = req.body as Record<string, unknown> | undefined;
    const phone = normalizeCafeRegularCustomerPhone(input?.phone);
    const revoke = input?.revoke === true;
    const membership = {
      phone,
      name: input?.name,
      tier: input?.tier,
      expiresAt: input?.expiresAt,
    };
    if (
      !phone ||
      (!revoke &&
        (!isMglClubPosMembership(membership) ||
          !membership.name.trim() ||
          membership.name.length > 160 ||
          Date.parse(membership.expiresAt) <= Date.now()))
    ) {
      return res.status(400).json({
        message:
          "Утас, нэр, гишүүнчлэлийн түвшин, ирээдүйн дуусах хугацааг шалгана уу.",
      });
    }
    const key = `${CLUB_POS_GRANT_PREFIX}${phone}`;
    await prisma.$transaction(async (tx) => {
      const previous = await tx.siteSetting.findUnique({ where: { key } });
      if (revoke) await tx.siteSetting.deleteMany({ where: { key } });
      else {
        const value = JSON.stringify({
          ...membership,
          grantedBy: actor.id,
          grantedAt: new Date().toISOString(),
        });
        await tx.siteSetting.upsert({
          where: { key },
          create: { key, value },
          update: { value },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "MERCHANT_CONFIGURATION_CHANGED",
          meta: {
            event: "MGL_CLUB_POS_MEMBERSHIP_UPDATED",
            phone,
            previous: previous?.value ?? null,
            revoked: revoke,
            membership:
              !revoke && isMglClubPosMembership(membership)
                ? { ...membership }
                : null,
          },
        },
      });
    });
    return res.json({ success: true });
  } catch {
    return res
      .status(503)
      .json({ message: "Гишүүнчлэл хадгалахад алдаа гарлаа." });
  }
});

router.post("/admin/mgl-club/pos/stores", limit, async (req, res) => {
  try {
    const actor = await requireAdminUser(req, res);
    if (!actor) return;
    const input = req.body as Record<string, unknown> | undefined;
    const organizationId =
      typeof input?.organizationId === "string" ? input.organizationId : "";
    if (typeof input?.enabled !== "boolean") return res.sendStatus(400);
    const enabled = input.enabled;
    const store = await prisma.organization.findFirst({
      where: {
        ...eligibleStores,
        id: organizationId,
      },
      select: { id: true },
    });
    if (!store)
      return res.status(403).json({
        message: "Зөвхөн 99051206 дэлгүүр болон HyperMarket-д идэвхжүүлнэ.",
      });
    const key = clubPosStoreKey(organizationId),
      value = String(enabled);
    await prisma.$transaction(async (tx) => {
      await tx.siteSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "MERCHANT_CONFIGURATION_CHANGED",
          meta: {
            event: "MGL_CLUB_POS_STORE_UPDATED",
            organizationId,
            enabled,
          },
        },
      });
    });
    return res.json({ success: true });
  } catch {
    return res
      .status(503)
      .json({ message: "Дэлгүүрийн тохиргоог хадгалж чадсангүй." });
  }
});

export default router;
