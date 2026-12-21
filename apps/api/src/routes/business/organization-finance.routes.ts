import {
  Router,
  type NextFunction,
  type Request,
  type Response,
  type Router as ExpressRouter,
} from "express";
import { Prisma, prisma } from "@mgl/database";
import { isSupplyMonth } from "@mgl/types";
import {
  requireAuth,
  requireRole,
  type AuthPayload,
} from "../../middleware/auth";
import {
  FinanceInputError,
  parseFinanceUpdate,
  readFinanceEditor,
  readOrganizationFinance,
  saveFinanceMonth,
} from "../../services/organization-finance";

const router: ExpressRouter = Router();
const actor = (req: Request) => (req as Request & { user: AuthPayload }).user;
const adminPath = "/admin/organizations/:organizationId/monthly-finance/:month";

router.param("month", (_req, res, next, month: string) => {
  res.set("Cache-Control", "private, no-store");
  if (!isSupplyMonth(month))
    return res
      .status(400)
      .json({ message: "Сарыг YYYY-MM хэлбэрээр сонгоно уу." });
  next();
});

router.get(
  "/business/organizations/:organizationId/monthly-finance/:month",
  requireAuth,
  async (req, res) => {
    const { organizationId, month } = req.params;
    const user = actor(req);
    if (user.organizationId !== organizationId)
      throw new FinanceInputError(403, "Идэвхтэй байгууллагаа сонгоно уу.");
    const report = await prisma.$transaction(
      async (tx) => {
        const member = await tx.organizationMember.findFirst({
          where: {
            organizationId,
            userId: user.userId,
            isActive: true,
            deletedAt: null,
            user: { isActive: true },
            organization: { deletedAt: null },
          },
          select: { role: true },
        });
        // The CEO is the OWNER membership. Never fall back to another company
        // or authorize salary access from a role cached in a token.
        if (member?.role !== "OWNER" && member?.role !== "GENERAL_DIRECTOR")
          throw new FinanceInputError(
            403,
            "Санхүүгийн тайлан харах эрхгүй байна.",
          );
        return (await readOrganizationFinance(tx, organizationId, month))
          .report;
      },
      { isolationLevel: "RepeatableRead" },
    );
    res.json(report);
  },
);

router
  .route(adminPath)
  .all(
    requireAuth,
    requireRole("ADMIN", "SUPER_ADMIN", "FINANCE_ADMIN"),
    async (req, _res, next) => {
      const org = await prisma.organization.findFirst({
        where: { id: req.params.organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!org) throw new FinanceInputError(404, "Байгууллага олдсонгүй.");
      next();
    },
  )
  .get(async (req, res) => {
    const { organizationId, month } = req.params;
    res.json(
      await prisma.$transaction(
        (tx) => readFinanceEditor(tx, organizationId, month),
        { isolationLevel: "RepeatableRead" },
      ),
    );
  })
  .put(async (req, res) => {
    const { organizationId, month } = req.params;
    const update = parseFinanceUpdate(req.body);
    const saved = await prisma.$transaction(
      async (tx) => {
        await saveFinanceMonth(
          tx,
          organizationId,
          month,
          actor(req).userId,
          update,
        );
        return readFinanceEditor(tx, organizationId, month);
      },
      { isolationLevel: "RepeatableRead" },
    );
    res.json(saved);
  });

router.use(
  (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof FinanceInputError)
      return res.status(error.status).json({ message: error.message });
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    )
      return res
        .status(409)
        .json({
          message: "Сарын бүртгэл зэрэг өөрчлөгдсөн байна. Дахин ачаална уу.",
        });
    console.error("Organization monthly finance failed", error);
    return res
      .status(500)
      .json({ message: "Сарын санхүүгийн мэдээллийг боловсруулж чадсангүй." });
  },
);

export default router;
