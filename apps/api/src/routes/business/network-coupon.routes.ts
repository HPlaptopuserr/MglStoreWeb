import {
  Router,
  type Request,
  type Response,
  type NextFunction,
  type Router as ExpressRouter,
} from "express";
import { prisma, type Prisma } from "@mgl/database";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import {
  bodyObject,
  campaignInput,
  CouponError,
  purchaseInput,
  requestKey,
} from "../../services/network-coupon-input";
import {
  checkVoucher,
  couponScope,
  createCampaign,
  issueVoucher,
  listCampaigns,
  listIssued,
  type CouponScope,
} from "../../services/network-coupons";

const router: ExpressRouter = Router({ mergeParams: true });
router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, requireAuth);

function handle<T>(
  access: "read" | "manage" | "redeem",
  run: (
    req: Request,
    db: Prisma.TransactionClient,
    scope: CouponScope,
  ) => Promise<T>,
  status = 200,
) {
  return async (req: Request, res: Response) => {
    const actor = (req as Request & { user: AuthPayload }).user;
    const org = req.params.organizationId;
    if (!org || actor.organizationId !== org)
      throw new CouponError(403, "Сонгосон байгууллага зөрж байна.");
    const result = await prisma.$transaction(
      async (db) =>
        run(req, db, await couponScope(db, actor.userId, org, access)),
      {
        isolationLevel: access === "read" ? "RepeatableRead" : "ReadCommitted",
      },
    );
    res.status(status).json(result);
  };
}

function cursor(req: Request): string | undefined {
  const value = req.query.cursor;
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[\da-f-]{36}$/i.test(value))
    throw new CouponError(400, "Хуудасны заагч буруу байна.");
  return value;
}

router.get(
  "/",
  handle("read", (req, db, scope) =>
    listCampaigns(db, scope, req.query.mine === "true", cursor(req)),
  ),
);
router.post(
  "/",
  handle(
    "manage",
    (req, db, scope) => createCampaign(db, scope, campaignInput(req.body)),
    201,
  ),
);
router.get(
  "/tiers/:tierId/vouchers",
  handle("manage", (req, db, scope) =>
    listIssued(db, scope, req.params.tierId, cursor(req)),
  ),
);
router.post(
  "/tiers/:tierId/vouchers",
  handle(
    "manage",
    (req, db, scope) =>
      issueVoucher(
        db,
        scope,
        req.params.tierId,
        requestKey(bodyObject(req.body).requestId),
      ),
    201,
  ),
);
router.post(
  "/preview",
  handle("redeem", (req, db, scope) =>
    checkVoucher(db, scope, purchaseInput(req.body)),
  ),
);
router.post(
  "/redeem",
  handle("redeem", (req, db, scope) =>
    checkVoucher(
      db,
      scope,
      purchaseInput(req.body),
      requestKey(bodyObject(req.body).requestId),
    ),
  ),
);

router.use(
  (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof CouponError)
      return res.status(err.status).json({ message: err.message });
    console.error(
      "Network coupon request failed",
      err instanceof Error ? err.name : "UnknownError",
    );
    return res
      .status(500)
      .json({ message: "Купоны хүсэлтийг боловсруулж чадсангүй." });
  },
);
export default router;
