import { randomBytes } from "node:crypto";
import { type Prisma } from "@mgl/database";
import {
  CouponError,
  couponAmounts,
  dateLabel,
  isExpired,
  voucherCode,
  type CouponCampaignInput,
} from "./network-coupon-input";

type Db = Prisma.TransactionClient;
type Access = "read" | "manage" | "redeem";
export interface CouponScope {
  organizationId: string;
  userId: string;
  canManage: boolean;
  canRedeem: boolean;
}

const activeOrganization = { status: "ACTIVE", deletedAt: null } as const;
const pageSize = 25;

export async function couponScope(
  db: Db,
  userId: string,
  organizationId: string,
  access: Access,
): Promise<CouponScope> {
  const member = await db.organizationMember.findFirst({
    where: {
      userId,
      organizationId,
      isActive: true,
      deletedAt: null,
      user: { isActive: true, deletedAt: null },
      organization: activeOrganization,
    },
    select: { role: true },
  });
  if (!member)
    throw new CouponError(
      403,
      "Идэвхтэй байгууллагын гишүүн байх шаардлагатай.",
    );
  const canManage = ["OWNER", "GENERAL_DIRECTOR", "ADMIN"].includes(
    member.role,
  );
  const canRedeem = member.role !== "VIEWER";
  if (access === "manage" && !canManage)
    throw new CouponError(
      403,
      "Купон үүсгэх, олгох эрх менежер болон түүнээс дээш албан тушаалтай хэрэглэгчид байна.",
    );
  if (access === "redeem" && !canRedeem)
    throw new CouponError(403, "Купон баталгаажуулах эрхгүй байна.");
  return { organizationId, userId, canManage, canRedeem };
}

export async function listCampaigns(
  db: Db,
  scope: CouponScope,
  mine: boolean,
  cursor?: string,
) {
  const campaigns = await db.networkCouponCampaign.findMany({
    where: {
      organization: activeOrganization,
      ...(mine ? { organizationId: scope.organizationId } : {}),
    },
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
    include: {
      organization: { select: { name: true } },
      tiers: { orderBy: { percent: "asc" } },
    },
  });
  const page = campaigns.slice(0, pageSize);
  const counts = await db.networkCouponVoucher.groupBy({
    by: ["tierId"],
    where: { tierId: { in: page.flatMap((c) => c.tiers.map((t) => t.id)) } },
    _count: { _all: true, redeemedAt: true },
  });
  const byTier = new Map(counts.map((c) => [c.tierId, c._count]));
  return {
    organizationId: scope.organizationId,
    canManage: scope.canManage,
    canRedeem: scope.canRedeem,
    items: page.map((c) => ({
      id: c.id,
      organizationId: c.organizationId,
      organizationName: c.organization.name,
      title: c.title,
      terms: c.terms,
      validThrough: dateLabel(c.validThrough),
      expired: isExpired(c.validThrough),
      tiers: c.tiers.map((t) => ({
        id: t.id,
        percent: t.percent,
        quantity: t.quantity,
        issued: byTier.get(t.id)?._all ?? 0,
        used: byTier.get(t.id)?.redeemedAt ?? 0,
      })),
    })),
    nextCursor: campaigns.length > pageSize ? page[page.length - 1].id : null,
  };
}

export async function createCampaign(
  db: Db,
  scope: CouponScope,
  input: CouponCampaignInput,
) {
  const { requestId, tiers, title, terms, validThrough } = input;
  const { organizationId, userId } = scope;
  // INSERT ... ON CONFLICT waits for a competing request with the same key.
  const inserted = await db.networkCouponCampaign.createMany({
    data: [
      {
        organizationId,
        createdById: userId,
        requestId,
        title,
        terms,
        validThrough,
      },
    ],
    skipDuplicates: true,
  });
  const saved = await db.networkCouponCampaign.findUniqueOrThrow({
    where: { organizationId_requestId: { organizationId, requestId } },
    include: { tiers: { orderBy: { percent: "asc" } } },
  });
  if (inserted.count) {
    if (isExpired(validThrough))
      throw new CouponError(400, "Дуусах өдөр өнгөрсөн байна.");
    await db.networkCouponTier.createMany({
      data: tiers.map((t) => ({ ...t, campaignId: saved.id })),
    });
  } else if (
    saved.createdById !== userId ||
    saved.title !== title ||
    saved.terms !== terms ||
    dateLabel(saved.validThrough) !== dateLabel(validThrough) ||
    saved.tiers.length !== tiers.length ||
    saved.tiers.some(
      (t, i) =>
        t.percent !== tiers[i].percent || t.quantity !== tiers[i].quantity,
    )
  ) {
    throw new CouponError(409, "Энэ хүсэлт өөр купонд ашиглагдсан байна.");
  }
  return { id: saved.id };
}

const voucherFields = {
  id: true,
  code: true,
  ordinal: true,
  redeemedAt: true,
} as const;

export async function listIssued(
  db: Db,
  scope: CouponScope,
  tierId: string,
  before?: string,
) {
  const tier = await db.networkCouponTier.findFirst({
    where: { id: tierId, campaign: { organizationId: scope.organizationId } },
    select: { id: true },
  });
  if (!tier) throw new CouponError(404, "Купон олдсонгүй.");
  const rows = await db.networkCouponVoucher.findMany({
    where: { tierId },
    ...(before ? { cursor: { id: before }, skip: 1 } : {}),
    select: voucherFields,
    orderBy: { ordinal: "desc" },
    take: pageSize + 1,
  });
  return {
    items: rows.slice(0, pageSize),
    nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
  };
}

export async function issueVoucher(
  db: Db,
  scope: CouponScope,
  tierId: string,
  key: string,
) {
  // Serialize allocations only within this tier so the final slot cannot be issued twice.
  const locked = await db.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM "NetworkCouponTier" t
    JOIN "NetworkCouponCampaign" c ON c.id = t."campaignId"
    WHERE t.id = ${tierId} AND c."organizationId" = ${scope.organizationId} FOR UPDATE OF t`;
  if (!locked.length) throw new CouponError(404, "Купон олдсонгүй.");
  const prior = await db.networkCouponVoucher.findUnique({
    where: { tierId_issueRequestId: { tierId, issueRequestId: key } },
    select: { ...voucherFields, issuedById: true },
  });
  if (prior) {
    if (prior.issuedById !== scope.userId)
      throw new CouponError(409, "Олголтын дугаар давхардсан байна.");
    return {
      id: prior.id,
      code: prior.code,
      ordinal: prior.ordinal,
      redeemedAt: prior.redeemedAt,
    };
  }
  const tier = await db.networkCouponTier.findUniqueOrThrow({
    where: { id: tierId },
    include: {
      campaign: { select: { validThrough: true } },
      _count: { select: { vouchers: true } },
    },
  });
  if (isExpired(tier.campaign.validThrough))
    throw new CouponError(409, "Купоны хугацаа дууссан.");
  if (tier._count.vouchers >= tier.quantity)
    throw new CouponError(409, "Энэ хувийн бүх купоныг олгосон байна.");
  return db.networkCouponVoucher.create({
    data: {
      tierId,
      ordinal: tier._count.vouchers + 1,
      issueRequestId: key,
      issuedById: scope.userId,
      code: voucherCode("MGL" + randomBytes(10).toString("hex")),
    },
    select: voucherFields,
  });
}

const unavailable = () => new CouponError(409, "Энэ купоныг ашигласан байна.");

export async function checkVoucher(
  db: Db,
  scope: CouponScope,
  purchase: { code: string; eligibleAmount: number },
  redeemKey?: string,
) {
  const voucher = await db.networkCouponVoucher.findUnique({
    where: { code: purchase.code },
    include: {
      tier: {
        include: {
          campaign: {
            include: {
              organization: {
                select: { name: true, status: true, deletedAt: true },
              },
            },
          },
        },
      },
    },
  });
  if (!voucher) throw new CouponError(404, "Ийм кодтой купон олдсонгүй.");
  const { tier } = voucher;
  const campaign = tier.campaign;
  const summary = {
    title: campaign.title,
    terms: campaign.terms,
    issuer: campaign.organization.name,
    percent: tier.percent,
    ordinal: voucher.ordinal,
    quantity: tier.quantity,
    validThrough: dateLabel(campaign.validThrough),
    ...couponAmounts(purchase.eligibleAmount, tier.percent),
  };
  const matchesReceipt = (
    row: Pick<
      typeof voucher,
      | "redeemedById"
      | "redeemedAtOrganizationId"
      | "redeemRequestId"
      | "eligibleAmount"
    >,
  ) =>
    redeemKey !== undefined &&
    row.redeemRequestId === redeemKey &&
    row.redeemedById === scope.userId &&
    row.redeemedAtOrganizationId === scope.organizationId &&
    row.eligibleAmount === purchase.eligibleAmount;
  if (voucher.redeemedAt) {
    if (matchesReceipt(voucher))
      return { ...summary, redeemedAt: voucher.redeemedAt };
    throw unavailable();
  }
  if (
    campaign.organization.deletedAt ||
    campaign.organization.status !== "ACTIVE"
  )
    throw new CouponError(409, "Купон гаргасан байгууллага идэвхгүй байна.");
  if (isExpired(campaign.validThrough))
    throw new CouponError(409, "Купоны хугацаа дууссан.");
  if (redeemKey === undefined) return { ...summary, redeemedAt: null };
  const redeemedAt = new Date();
  const saved = await db.networkCouponVoucher.updateMany({
    where: { id: voucher.id, redeemedAt: null },
    data: {
      redeemedAt,
      redeemedById: scope.userId,
      redeemedAtOrganizationId: scope.organizationId,
      redeemRequestId: redeemKey,
      eligibleAmount: purchase.eligibleAmount,
      discountAmount: summary.discountAmount,
    },
  });
  if (saved.count) return { ...summary, redeemedAt };
  // A parallel confirmation won the row. Only its exact retry can see the receipt.
  const receipt = await db.networkCouponVoucher.findUniqueOrThrow({
    where: { id: voucher.id },
  });
  if (matchesReceipt(receipt))
    return { ...summary, redeemedAt: receipt.redeemedAt };
  throw unavailable();
}
