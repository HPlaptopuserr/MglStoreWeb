import {
  Router,
  type Request,
  type Response,
  type NextFunction,
  type Router as ExpressRouter,
} from "express";
import { prisma, Prisma } from "@mgl/database";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import {
  ownerFinanceDate,
  ownerFinanceYear,
  parseOwnerPlan,
  readOwnerFinance,
  saveOwnerPlan,
} from "../../services/owner-finance";
import {
  FinanceInputError,
  readOrganizationFinance,
  parseFinanceUpdate,
  saveFinanceMonth,
} from "../../services/organization-finance";
const router: ExpressRouter = Router();
const actor = (r: Request) => (r as Request & { user: AuthPayload }).user;
const root = "/business/organizations/:organizationId/owner-finance/:year";
async function allowed(
  tx: Prisma.TransactionClient,
  req: Request,
  access: "read" | "write",
) {
  const user = actor(req),
    organizationId = req.params.organizationId;
  if (user.organizationId !== organizationId)
    throw new FinanceInputError(403, "Идэвхтэй байгууллагаа сонгоно уу.");
  const membership = await tx.organizationMember.findFirst({
    where: {
      organizationId,
      userId: user.userId,
      isActive: true,
      deletedAt: null,
      user: { isActive: true, deletedAt: null },
      organization: { status: "ACTIVE", deletedAt: null },
    },
    select: { role: true },
  });
  if (
    membership?.role !== "OWNER" &&
    !(access === "read" && membership?.role === "GENERAL_DIRECTOR")
  )
    throw new FinanceInputError(
      403,
      "Эзэмшигчийн санхүүгийн мэдээлэлд хандах эрхгүй.",
    );
}
router
  .route(root)
  .all(requireAuth, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  })
  .get(async (req, res) => {
    const year = ownerFinanceYear(req.params.year),
      date = ownerFinanceDate(req.query.date, year);
    const report = await prisma.$transaction(
      async (tx) => {
        await allowed(tx, req, "read");
        return readOwnerFinance(tx, req.params.organizationId, year, date);
      },
      { isolationLevel: "RepeatableRead" },
    );
    res.json(report);
  })
  .patch(async (req, res) => {
    const year = ownerFinanceYear(req.params.year),
      date = ownerFinanceDate(req.query.date, year),
      update = parseOwnerPlan(req.body, year);
    const report = await prisma.$transaction(
      async (tx) => {
        await allowed(tx, req, "write");
        await saveOwnerPlan(
          tx,
          req.params.organizationId,
          year,
          actor(req).userId,
          update,
        );
        return readOwnerFinance(tx, req.params.organizationId, year, date);
      },
      { isolationLevel: "RepeatableRead" },
    );
    res.json(report);
  });
router.put(`${root}/months/:month`, requireAuth, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const year = ownerFinanceYear(req.params.year);
  if (!new RegExp(`^${year}-(0[1-9]|1[0-2])$`).test(req.params.month))
    throw new FinanceInputError(400, "Зардлын сар сонгосон жилд багтах ёстой.");
  const body = req.body as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new FinanceInputError(400, "Сарын бүртгэл буруу байна.");
  await prisma.$transaction(
    async (tx) => {
      await allowed(tx, req, "write");
      const old = await readOrganizationFinance(
        tx,
        req.params.organizationId,
        req.params.month,
      );
      const update = parseFinanceUpdate({
        version: body.version,
        inputs: {
          amounts: body.amounts,
          salaries: old.inputs.salaries.map((s) => ({
            memberId: s.memberId,
            amount: s.amount,
          })),
        },
      });
      await saveFinanceMonth(
        tx,
        req.params.organizationId,
        req.params.month,
        actor(req).userId,
        update,
      );
    },
    { isolationLevel: "RepeatableRead" },
  );
  res.json({ ok: true });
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
          message: "Мэдээлэл зэрэг өөрчлөгдсөн байна. Дахин ачаална уу.",
        });
    console.error("Owner finance failed", error);
    return res
      .status(500)
      .json({ message: "Эзэмшигчийн тайланг боловсруулж чадсангүй." });
  },
);
export default router;
