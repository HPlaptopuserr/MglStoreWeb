import {
  Router,
  type Request,
  type RequestHandler,
  type Router as ExpressRouter,
} from "express";
import { prisma, Capability, PlatformRole } from "@mgl/database";
import type { Prisma } from "@mgl/database";
import bcrypt from "bcryptjs";
import {
  isPhoneNumberConflict,
  normalizePhoneNumber,
} from "../../utils/phone-number";
import storeEmployeeRoutes from "./store-employees.routes";
import { isFullAdmin, Permission } from "@mgl/types";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import {
  requireOrgPermission,
  resolvePermissionsForOrg,
} from "../../services/permission.service";

import {
  availableMemberCapabilities,
  blockedCapabilityGrants,
  getOrganizationAppFeatures,
} from "../../services/business-member-capabilities";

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

router.use(storeEmployeeRoutes);

router.get(
  "/org/members/available-capabilities",
  requireAuth,
  requireOrgPermission({ from: "query" }, Permission.MANAGE_ORG_MEMBERS),
  async (req, res) => {
    try {
      const features = await getOrganizationAppFeatures(
        String(req.query.organizationId),
      );
      if (!features)
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      res.set("Cache-Control", "no-store");
      return res.json({ capabilities: availableMemberCapabilities(features) });
    } catch (error: unknown) {
      console.error("available member capabilities error", error);
      return res
        .status(500)
        .json({ message: "Ажлын эрхүүдийг ачаалж чадсангүй" });
    }
  },
);

router.get(
  "/org/members/accounts",
  requireAuth,
  requireOrgPermission({ from: "query" }, Permission.MANAGE_ORG_MEMBERS),
  async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q.length < 3 || q.length > 100)
      return res
        .status(400)
        .json({ message: "Хайх утгаа 3–100 тэмдэгтээр оруулна уу" });
    try {
      const users = await prisma.user.findMany({
        where: {
          isActive: true,
          deletedAt: null,
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { profile: { fullName: { contains: q, mode: "insensitive" } } },
            { profile: { phoneNumber: { contains: q } } },
          ],
        },
        take: 10,
        orderBy: { id: "asc" },
        select: {
          id: true,
          email: true,
          profile: { select: { fullName: true, phoneNumber: true } },
          organizationMemberships: {
            where: { organizationId: String(req.query.organizationId) },
            select: { id: true },
          },
        },
      });
      res.set("Cache-Control", "no-store");
      return res.json(
        users.map((account) => ({
          id: account.id,
          email: account.email,
          fullName: account.profile?.fullName || account.email,
          phone: account.profile?.phoneNumber || null,
          isMember: account.organizationMemberships.length > 0,
        })),
      );
    } catch (error: unknown) {
      console.error("Member account search failed", error);
      return res.status(500).json({ message: "MGL бүртгэл хайж чадсангүй" });
    }
  },
);

const VALID_ROLES = ["OWNER", "ADMIN", "STAFF", "VIEWER"] as const;
type OrgRole = (typeof VALID_ROLES)[number] | "GENERAL_DIRECTOR";
function isAssignableRole(role: unknown): role is (typeof VALID_ROLES)[number] {
  return VALID_ROLES.some((candidate) => candidate === role);
}

const ROLE_LABEL: Record<OrgRole, string> = {
  OWNER: "Эзэмшигч",
  GENERAL_DIRECTOR: "Ерөнхий захирал",
  ADMIN: "Менежер",
  STAFF: "Ажилтан",
  VIEWER: "Ажиглагч",
};

/** Role hierarchy: lower number = higher rank */
const ROLE_LEVEL: Record<OrgRole, number> = {
  OWNER: 1,
  GENERAL_DIRECTOR: 2,
  ADMIN: 2,
  STAFF: 3,
  VIEWER: 3,
};

function cleanOptionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

/**
 * Returns the role of the requesting user in the given org.
 * null if not a member.
 */
async function getCallerOrgRole(
  userId: string,
  organizationId: string,
): Promise<OrgRole | null> {
  const membership = await prisma.organizationMember.findFirst({
    where: { userId, organizationId, isActive: true },
    select: { role: true },
  });
  return membership?.role as OrgRole | null;
}

/** Read-only staff directory; does not grant VIEW_ORG_DASHBOARD elsewhere. */
const readBasicStaffDirectory: RequestHandler = async (req, res, next) => {
  const user = (req as Request & { user: AuthPayload }).user;
  const organizationId = req.query.organizationId;
  if (
    isFullAdmin(user.role) ||
    typeof organizationId !== "string" ||
    !organizationId
  ) {
    next();
    return;
  }
  try {
    if (user.organizationId && user.organizationId !== organizationId) {
      const selected = await prisma.organizationMember.findFirst({
        where: { userId: user.userId, organizationId: user.organizationId },
        select: { role: true, capabilities: true },
      });
      const selectedReadOnly =
        selected &&
        (selected.role === "GENERAL_DIRECTOR" ||
          (!["OWNER", "ADMIN"].includes(selected.role) &&
            selected.capabilities.includes("WORKFORCE_ATTENDANCE_VIEW")));
      if (selectedReadOnly) {
        res.status(403).json({ message: "Идэвхтэй байгууллагаа сонгоно уу" });
        return;
      }
    }
    const caller = await prisma.organizationMember.findFirst({
      where: { userId: user.userId, organizationId },
      select: {
        role: true,
        capabilities: true,
        isActive: true,
        deletedAt: true,
        user: { select: { isActive: true, deletedAt: true } },
        organization: {
          select: {
            status: true,
            deletedAt: true,
            businessAttendanceEnabled: true,
          },
        },
      },
    });
    if (!caller || caller.role === "OWNER" || caller.role === "ADMIN") {
      next();
      return;
    }
    const director = caller.role === "GENERAL_DIRECTOR";
    const attendanceReader = caller.capabilities.includes(
      "WORKFORCE_ATTENDANCE_VIEW",
    );
    if (!director && !attendanceReader) {
      next();
      return;
    }
    res.set("Cache-Control", "private, no-store");
    if (
      user.organizationId !== organizationId ||
      !caller.isActive ||
      caller.deletedAt ||
      !caller.user.isActive ||
      caller.user.deletedAt ||
      caller.organization.deletedAt ||
      caller.organization.status !== "ACTIVE" ||
      (!director && !caller.organization.businessAttendanceEnabled)
    ) {
      res
        .status(403)
        .json({ message: "Байгууллагын идэвхтэй харах эрх шаардлагатай" });
      return;
    }
    const members = await prisma.organizationMember.findMany({
      where: { organizationId, deletedAt: null, user: { deletedAt: null } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        userId: true,
        role: true,
        department: true,
        isActive: true,
        createdAt: true,
        workforceDisplayName: true,
        workforceProfile: {
          select: { fullName: true, email: true, phone: true, jobTitle: true },
        },
        user: {
          select: {
            email: true,
            profile: {
              select: { fullName: true, phoneNumber: true, avatarUrl: true },
            },
          },
        },
      },
    });
    res.json(
      members.map((member) => ({
        id: member.id,
        userId: member.userId,
        fullName:
          member.workforceDisplayName ||
          member.workforceProfile?.fullName ||
          member.user.profile?.fullName ||
          "",
        email: member.workforceProfile?.email || member.user.email,
        phone:
          member.workforceProfile?.phone ||
          member.user.profile?.phoneNumber ||
          null,
        avatarUrl: member.user.profile?.avatarUrl || null,
        role: member.role,
        roleLabel: ROLE_LABEL[member.role] ?? member.role,
        department: member.department,
        jobTitle: member.workforceProfile?.jobTitle ?? null,
        isActive: member.isActive,
        createdAt: member.createdAt,
      })),
    );
  } catch (error: unknown) {
    console.error("read basic staff directory error", error);
    res
      .status(500)
      .json({ message: "Ажилтнуудын мэдээллийг ачаалж чадсангүй" });
  }
};

// ───────────────────────────────────────────────────────────────────────────
// GET /org/members?organizationId=xxx — list members of own organization
// ───────────────────────────────────────────────────────────────────────────
router.get(
  "/org/members",
  requireAuth,
  readBasicStaffDirectory,
  requireOrgPermission({ from: "query" }, Permission.VIEW_ORG_DASHBOARD),
  async (req, res) => {
    const organizationId = req.query.organizationId as string;
    try {
      const members = await prisma.organizationMember.findMany({
        where: { organizationId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          role: true,
          department: true,
          capabilities: true,
          isActive: true,
          isPrimary: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              email: true,
              profile: {
                select: { fullName: true, phoneNumber: true, avatarUrl: true },
              },
              assignedOrganizationTasks: {
                where: {
                  task: { organizationId },
                  status: "DONE",
                  performanceStars: { not: null },
                  productivityPercent: { not: null },
                },
                select: {
                  performanceStars: true,
                  productivityPercent: true,
                },
              },
            },
          },
        },
      });

      return res.json(
        members.map((m: (typeof members)[number]) => {
          const evaluations = m.user.assignedOrganizationTasks;
          const evaluationCount = evaluations.length;
          const averagePerformanceStars =
            evaluationCount === 0
              ? null
              : evaluations.reduce(
                  (sum, item) => sum + (item.performanceStars || 0),
                  0,
                ) / evaluationCount;
          const averageProductivityPercent =
            evaluationCount === 0
              ? null
              : evaluations.reduce(
                  (sum, item) => sum + (item.productivityPercent || 0),
                  0,
                ) / evaluationCount;
          return {
            id: m.id,
            userId: m.user.id,
            email: m.user.email,
            fullName: m.user.profile?.fullName || "",
            phone: m.user.profile?.phoneNumber || null,
            avatarUrl: m.user.profile?.avatarUrl || null,
            role: m.role,
            roleLabel: ROLE_LABEL[m.role as OrgRole] ?? m.role,
            department: m.department,
            capabilities: m.capabilities,
            isActive: m.isActive,
            isPrimary: m.isPrimary,
            createdAt: m.createdAt,
            performance: {
              evaluationCount,
              averageStars: averagePerformanceStars,
              averageProductivityPercent,
            },
          };
        }),
      );
    } catch (error) {
      console.error("list org members error", error);
      return res
        .status(500)
        .json({ message: "Ажилтнуудын жагсаалт авахад алдаа гарлаа" });
    }
  },
);

// ───────────────────────────────────────────────────────────────────────────
// POST /org/members — add / invite a member (OWNER or ADMIN only)
// ───────────────────────────────────────────────────────────────────────────
router.post(
  "/org/members",
  requireAuth,
  requireOrgPermission({ from: "body" }, Permission.MANAGE_ORG_MEMBERS),
  async (req, res) => {
    const user = (req as any).user as AuthPayload;
    const {
      organizationId,
      fullName,
      userId: linkedUserId,
      email,
      phone,
      password,
      role,
      department,
      capabilities = [],
    } = req.body as {
      organizationId: string;
      fullName?: string;
      userId?: string;
      email?: string;
      phone?: string;
      password?: string;
      role?: string;
      department?: string;
      capabilities?: Capability[];
    };

    if (
      linkedUserId !== undefined &&
      (typeof linkedUserId !== "string" || !linkedUserId.trim())
    ) {
      return res
        .status(400)
        .json({ message: "MGL бүртгэлийн утга буруу байна" });
    }
    if (!fullName?.trim()) {
      return res.status(400).json({ message: "Нэр шаардлагатай" });
    }
    if (
      !Array.isArray(capabilities) ||
      capabilities.some((item) => !Object.values(Capability).includes(item))
    ) {
      return res.status(400).json({ message: "Ажлын эрхийн утга буруу байна" });
    }
    const normalizedEmail = email?.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      return res
        .status(400)
        .json({ message: "Имэйл зөв форматтай байх ёстой" });
    }

    // Determine caller's org role
    const callerRole = (req as any).user.orgRole as OrgRole | null;
    if (!callerRole) {
      return res
        .status(403)
        .json({ message: "Энэ байгууллагад хандах эрхгүй" });
    }
    if (callerRole !== "OWNER" && callerRole !== "ADMIN") {
      return res
        .status(403)
        .json({ message: "Ажилтныг зөвхөн эзэмшигч эсвэл менежер нэмнэ" });
    }

    // Determine target role — caller cannot assign equal or higher role
    const targetRole = isAssignableRole(role) ? role : "STAFF";

    if (
      capabilities.includes(Capability.KITCHEN_CHEF) &&
      (targetRole !== "STAFF" || capabilities.length !== 1)
    ) {
      return res
        .status(400)
        .json({ message: "Тогооч нь зөвхөн гал тогооны эрхтэй ажилтан байна" });
    }

    if (ROLE_LEVEL[targetRole] <= ROLE_LEVEL[callerRole]) {
      return res
        .status(403)
        .json({ message: "Өөрөөсөө дээд эрх оноох боломжгүй" });
    }

    // Check maxMembers
    try {
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, maxMembers: true, businessDeliveryEnabled: true },
      });
      if (!org)
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      if (!(await staffInvitesAvailable(org.id, res))) return;
      const normalizedCapabilities =
        targetRole === "VIEWER" ? [] : [...new Set(capabilities)];
      const features = await getOrganizationAppFeatures(organizationId);
      if (
        !features ||
        blockedCapabilityGrants(normalizedCapabilities, [], features).length > 0
      ) {
        return res.status(409).json({
          message:
            "Admin-аас нээгээгүй аппын эрх оноох боломжгүй. Ажлын эрхийн жагсаалтаа шинэчилнэ үү.",
        });
      }

      const currentCount = await prisma.organizationMember.count({
        where: { organizationId, isActive: true },
      });
      if (currentCount >= org.maxMembers) {
        return res.status(400).json({
          message: `Байгууллагын гишүүдийн дээд хязгаар (${org.maxMembers}) хүрсэн байна`,
        });
      }

      // Check if user already exists
      const existingUser = await prisma.user.findFirst({
        where: {
          ...(linkedUserId ? { id: linkedUserId } : { email: normalizedEmail }),
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
      });

      if (linkedUserId && !existingUser)
        return res
          .status(404)
          .json({ message: "Сонгосон MGL бүртгэл олдсонгүй" });

      if (existingUser) {
        const alreadyMember = await prisma.organizationMember.findUnique({
          where: {
            userId_organizationId: { userId: existingUser.id, organizationId },
          },
        });
        if (alreadyMember) {
          return res
            .status(409)
            .json({ message: "Энэ хэрэглэгч аль хэдийн бүртгэлтэй байна" });
        }
      }

      const newPassword = password?.trim();
      if (!existingUser && (!newPassword || newPassword.length < 8)) {
        return res.status(400).json({
          message: "Шинэ хэрэглэгчийн нууц үг хамгийн багадаа 8 тэмдэгт байна",
        });
      }

      const passwordHash = existingUser
        ? null
        : await bcrypt.hash(newPassword as string, 10);

      const result = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          const targetUser = existingUser
            ? existingUser
            : await tx.user.create({
                data: {
                  email: normalizedEmail,
                  role: PlatformRole.USER,
                  isActive: true,
                  emailVerified: true,
                  onboardingSource: "ADMIN" as any,
                  passwordHash: passwordHash as string,
                },
                select: { id: true },
              });

          await tx.profile.upsert({
            where: { userId: targetUser.id },
            // Joining an organization must not rewrite an existing login identity.
            // Legacy accounts may share a phone; touching it triggers uniqueness checks.
            update: {},
            create: {
              userId: targetUser.id,
              fullName: fullName.trim(),
              phoneNumber: normalizePhoneNumber(phone),
            },
          });

          const member = await tx.organizationMember.create({
            data: {
              userId: targetUser.id,
              organizationId,
              role: targetRole,
              capabilities: normalizedCapabilities,
              department: cleanOptionalText(department),
              isActive: true,
            },
          });

          return { userId: targetUser.id, memberId: member.id };
        },
      );

      return res.status(201).json({
        memberId: result.memberId,
        userId: result.userId,
        email: normalizedEmail,
        fullName: fullName.trim(),
        role: targetRole,
        roleLabel: ROLE_LABEL[targetRole],
        department: cleanOptionalText(department),
        capabilities: normalizedCapabilities,
      });
    } catch (error) {
      console.error("add org member error", error);
      if (isPhoneNumberConflict(error)) {
        return res.status(409).json({
          message:
            "Утас, имэйл эсвэл хэрэглэгчийн бүртгэл давхардсан байна. Одоо байгаа хэрэглэгчийг хайж сонгоно уу.",
        });
      }
      return res.status(500).json({ message: "Ажилтан нэмэхэд алдаа гарлаа" });
    }
  },
);

// ───────────────────────────────────────────────────────────────────────────
// PATCH /org/members/:memberId/role — change a member's role
// ───────────────────────────────────────────────────────────────────────────
router.patch("/org/members/:memberId/role", requireAuth, async (req, res) => {
  const user = (req as any).user as AuthPayload;
  const { memberId } = req.params;
  const { role: newRole } = req.body as { role?: string };

  if (!isAssignableRole(newRole)) {
    return res
      .status(400)
      .json({ message: "Зөв role оруулна уу (ADMIN, STAFF, VIEWER)" });
  }

  try {
    const targetMember = await prisma.organizationMember.findUnique({
      where: { id: memberId },
      select: {
        id: true,
        role: true,
        organizationId: true,
        userId: true,
        isPrimary: true,
      },
    });
    if (!targetMember) {
      return res.status(404).json({ message: "Гишүүн олдсонгүй" });
    }

    // Resolve caller's role
    const callerRole = await getCallerOrgRole(
      user.userId,
      targetMember.organizationId,
    );
    if (!callerRole) {
      return res
        .status(403)
        .json({ message: "Энэ байгууллагад хандах эрхгүй" });
    }
    if (callerRole !== "OWNER") {
      return res.status(403).json({
        message: "Ажилтны эрхийг зөвхөн дэлгүүрийн эзэмшигч өөрчилнө",
      });
    }

    // Cannot change own role
    if (targetMember.userId === user.userId) {
      return res
        .status(403)
        .json({ message: "Өөрийн эрхийг өөрчлөх боломжгүй" });
    }

    // Cannot change role of someone at same or higher level
    if (ROLE_LEVEL[targetMember.role as OrgRole] <= ROLE_LEVEL[callerRole]) {
      return res
        .status(403)
        .json({ message: "Өөрөөсөө дээд эрхтэй хүний role солих боломжгүй" });
    }

    // Cannot assign role equal or higher than own
    if (ROLE_LEVEL[newRole as OrgRole] <= ROLE_LEVEL[callerRole]) {
      return res
        .status(403)
        .json({ message: "Өөрөөсөө дээд эрх оноох боломжгүй" });
    }

    // Cannot change OWNER's role (OWNER is set by system admin only)
    if (targetMember.role === "OWNER") {
      return res
        .status(403)
        .json({ message: "Эзэмшигчийн эрхийг өөрчлөх боломжгүй" });
    }

    const updated = await prisma.organizationMember.update({
      where: { id: memberId },
      data: {
        role: newRole,
        ...(newRole === "VIEWER" ? { capabilities: [] } : {}),
      },
      select: { id: true, role: true },
    });

    return res.json({
      id: updated.id,
      role: updated.role,
      roleLabel: ROLE_LABEL[updated.role as OrgRole],
    });
  } catch (error) {
    console.error("change member role error", error);
    return res.status(500).json({ message: "Эрх өөрчлөхөд алдаа гарлаа" });
  }
});

// ───────────────────────────────────────────────────────────────────────────
// DELETE /org/members/:memberId — remove a member from organization
// ───────────────────────────────────────────────────────────────────────────
router.delete("/org/members/:memberId", requireAuth, async (req, res) => {
  const user = (req as any).user as AuthPayload;
  const { memberId } = req.params;

  try {
    const targetMember = await prisma.organizationMember.findUnique({
      where: { id: memberId },
      select: {
        id: true,
        role: true,
        organizationId: true,
        userId: true,
        isPrimary: true,
      },
    });
    if (!targetMember) {
      return res.status(404).json({ message: "Гишүүн олдсонгүй" });
    }

    // Cannot remove self
    if (targetMember.userId === user.userId) {
      return res.status(403).json({ message: "Өөрийгөө хасах боломжгүй" });
    }

    // Cannot remove OWNER
    if (targetMember.role === "OWNER") {
      return res.status(403).json({ message: "Эзэмшигчийг хасах боломжгүй" });
    }

    // Resolve caller's role
    const callerRole = await getCallerOrgRole(
      user.userId,
      targetMember.organizationId,
    );
    if (!callerRole) {
      return res
        .status(403)
        .json({ message: "Энэ байгууллагад хандах эрхгүй" });
    }
    if (callerRole !== "OWNER") {
      return res
        .status(403)
        .json({ message: "Ажилтныг зөвхөн дэлгүүрийн эзэмшигч хасна" });
    }

    // Can only remove people at lower level
    if (ROLE_LEVEL[targetMember.role as OrgRole] <= ROLE_LEVEL[callerRole]) {
      return res
        .status(403)
        .json({ message: "Өөрөөсөө дээд эрхтэй хүнийг хасах боломжгүй" });
    }

    await prisma.organizationMember.delete({ where: { id: memberId } });

    return res.json({ success: true });
  } catch (error) {
    console.error("remove org member error", error);
    return res.status(500).json({ message: "Гишүүн хасахад алдаа гарлаа" });
  }
});

// ───────────────────────────────────────────────────────────────────────────
// PATCH /org/members/:memberId/toggle — toggle active/inactive
// ───────────────────────────────────────────────────────────────────────────
router.patch("/org/members/:memberId/toggle", requireAuth, async (req, res) => {
  const user = (req as any).user as AuthPayload;
  const { memberId } = req.params;

  try {
    const targetMember = await prisma.organizationMember.findUnique({
      where: { id: memberId },
      select: {
        id: true,
        role: true,
        organizationId: true,
        userId: true,
        isActive: true,
      },
    });
    if (!targetMember) {
      return res.status(404).json({ message: "Гишүүн олдсонгүй" });
    }

    if (targetMember.userId === user.userId) {
      return res
        .status(403)
        .json({ message: "Өөрийгөө идэвхгүй болгох боломжгүй" });
    }

    if (targetMember.role === "OWNER") {
      return res
        .status(403)
        .json({ message: "Эзэмшигчийг идэвхгүй болгох боломжгүй" });
    }

    const callerRole = await getCallerOrgRole(
      user.userId,
      targetMember.organizationId,
    );
    if (!callerRole) {
      return res
        .status(403)
        .json({ message: "Энэ байгууллагад хандах эрхгүй" });
    }
    if (ROLE_LEVEL[targetMember.role as OrgRole] <= ROLE_LEVEL[callerRole]) {
      return res.status(403).json({ message: "Эрх хүрэлцэхгүй" });
    }

    if (callerRole !== "OWNER") {
      return res
        .status(403)
        .json({
          message: "Ажилтны төлөвийг зөвхөн дэлгүүрийн эзэмшигч өөрчилнө",
        });
    }

    if (!targetMember.isActive) {
      const organization = await prisma.organization.findUnique({
        where: { id: targetMember.organizationId },
        select: { maxMembers: true },
      });
      if (!organization) {
        return res.status(404).json({ message: "Байгууллага олдсонгүй" });
      }
      const activeMemberCount = await prisma.organizationMember.count({
        where: { organizationId: targetMember.organizationId, isActive: true },
      });
      if (activeMemberCount >= organization.maxMembers) {
        return res.status(409).json({
          message: `Идэвхтэй ажилтны хязгаар (${organization.maxMembers}) хүрсэн байна`,
        });
      }
    }

    const updated = await prisma.organizationMember.update({
      where: { id: memberId },
      data: { isActive: !targetMember.isActive },
      select: { id: true, isActive: true },
    });

    return res.json(updated);
  } catch (error) {
    console.error("toggle org member error", error);
    return res.status(500).json({ message: "Төлөв өөрчлөхөд алдаа гарлаа" });
  }
});

// ───────────────────────────────────────────────────────────────────────────
// PATCH /org/members/:memberId — update member profile metadata
// ───────────────────────────────────────────────────────────────────────────
router.patch("/org/members/:memberId", requireAuth, async (req, res) => {
  const user = (req as any).user as AuthPayload;
  const { memberId } = req.params;
  const { fullName, phone, department, capabilities } = req.body as {
    fullName?: string | null;
    phone?: string | null;
    department?: string | null;
    capabilities?: string[];
  };

  try {
    const targetMember = await prisma.organizationMember.findUnique({
      where: { id: memberId },
      select: {
        id: true,
        userId: true,
        organizationId: true,
        role: true,
        department: true,
        capabilities: true,
        isActive: true,
        isPrimary: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            email: true,
            profile: {
              select: { fullName: true, phoneNumber: true, avatarUrl: true },
            },
          },
        },
      },
    });

    if (!targetMember) {
      return res.status(404).json({ message: "Гишүүн олдсонгүй" });
    }

    const callerRole = await getCallerOrgRole(
      user.userId,
      targetMember.organizationId,
    );
    if (!callerRole) {
      return res
        .status(403)
        .json({ message: "Энэ байгууллагад хандах эрхгүй" });
    }

    const isSelf = targetMember.userId === user.userId;
    if (callerRole !== "OWNER" && !isSelf) {
      return res.status(403).json({
        message: "Ажилтны мэдээллийг зөвхөн дэлгүүрийн эзэмшигч засна",
      });
    }
    const canManageTarget =
      ROLE_LEVEL[targetMember.role as OrgRole] > ROLE_LEVEL[callerRole];
    if (!isSelf && !canManageTarget) {
      return res
        .status(403)
        .json({ message: "Ажилтны мэдээлэл засах эрх хүрэлцэхгүй" });
    }

    if (capabilities !== undefined) {
      if (!canManageTarget) {
        return res.status(403).json({
          message: "Ажилтны тусгай эрх өөрчлөх эрх хүрэлцэхгүй",
        });
      }
      if (
        !Array.isArray(capabilities) ||
        capabilities.some(
          (item) => !Object.values(Capability).includes(item as Capability),
        )
      ) {
        return res
          .status(400)
          .json({ message: "Тусгай эрхийн утга буруу байна" });
      }
      if (targetMember.role === "VIEWER" && capabilities.length > 0) {
        return res.status(400).json({
          message: "Ажиглагчид тусгай ажлын эрх олгох боломжгүй",
        });
      }
      if (
        capabilities.includes("KITCHEN_CHEF") &&
        (targetMember.role !== "STAFF" || capabilities.length !== 1)
      ) {
        return res.status(400).json({
          message: "Тогооч нь зөвхөн гал тогооны эрхтэй ажилтан байна",
        });
      }
      const features = await getOrganizationAppFeatures(
        targetMember.organizationId,
      );
      if (
        !features ||
        blockedCapabilityGrants(
          capabilities as Capability[],
          targetMember.capabilities,
          features,
        ).length > 0
      ) {
        return res.status(409).json({
          message:
            "Admin-аас нээгээгүй аппын эрх оноох боломжгүй. Ажлын эрхийн жагсаалтаа шинэчилнэ үү.",
        });
      }
    }

    if (fullName !== undefined && !cleanOptionalText(fullName)) {
      return res.status(400).json({ message: "Нэр хоосон байж болохгүй" });
    }

    const updated = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        if (fullName !== undefined || phone !== undefined) {
          await tx.profile.upsert({
            where: { userId: targetMember.userId },
            update: {
              ...(fullName !== undefined && {
                fullName: cleanOptionalText(fullName) ?? "",
              }),
              ...(phone !== undefined && {
                phoneNumber: cleanOptionalText(phone),
              }),
            },
            create: {
              userId: targetMember.userId,
              fullName:
                cleanOptionalText(fullName) ??
                targetMember.user.profile?.fullName ??
                "",
              phoneNumber: cleanOptionalText(phone),
            },
          });
        }

        if (canManageTarget && department !== undefined) {
          await tx.organizationMember.update({
            where: { id: memberId },
            data: { department: cleanOptionalText(department) },
          });
        }

        if (canManageTarget && capabilities !== undefined) {
          await tx.organizationMember.update({
            where: { id: memberId },
            data: { capabilities: capabilities as Capability[] },
          });
        }

        return tx.organizationMember.findUniqueOrThrow({
          where: { id: memberId },
          select: {
            id: true,
            userId: true,
            role: true,
            department: true,
            capabilities: true,
            isActive: true,
            isPrimary: true,
            createdAt: true,
            user: {
              select: {
                id: true,
                email: true,
                profile: {
                  select: {
                    fullName: true,
                    phoneNumber: true,
                    avatarUrl: true,
                  },
                },
              },
            },
          },
        });
      },
    );

    return res.json({
      id: updated.id,
      userId: updated.userId,
      email: updated.user.email,
      fullName: updated.user.profile?.fullName || "",
      phone: updated.user.profile?.phoneNumber || null,
      avatarUrl: updated.user.profile?.avatarUrl || null,
      role: updated.role,
      roleLabel: ROLE_LABEL[updated.role as OrgRole] ?? updated.role,
      department: updated.department,
      capabilities: updated.capabilities,
      isActive: updated.isActive,
      isPrimary: updated.isPrimary,
      createdAt: updated.createdAt,
    });
  } catch (error) {
    console.error("update org member error", error);
    return res
      .status(500)
      .json({ message: "Ажилтны мэдээлэл хадгалахад алдаа гарлаа" });
  }
});

export default router;
