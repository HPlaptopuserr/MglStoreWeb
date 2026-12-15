import { prisma, type Prisma } from "@mgl/database";
import {
  isMglClubPosDiscountSnapshot,
  type MglClubPosDiscountRecord,
  type MglClubPosDiscountSnapshot,
} from "@mgl/types";

export const CLUB_POS_DISCOUNT_EVENT = "MGL_CLUB_POS_DISCOUNT_APPLIED";
export const clubPosDiscountAuditId = (saleId: string) =>
  `club-pos-discount:${saleId}`;

/** The caller must use the sale transaction: a discount without its record cannot commit. */
export async function recordClubPosDiscount(
  tx: Pick<Prisma.TransactionClient, "auditLog">,
  snapshot: MglClubPosDiscountSnapshot,
) {
  if (!isMglClubPosDiscountSnapshot(snapshot))
    throw new Error("Invalid MGL Club discount snapshot");
  const id = clubPosDiscountAuditId(snapshot.saleId);
  await tx.auditLog.upsert({
    where: { id },
    create: {
      id,
      userId: snapshot.cashierId,
      action: "POS_SALE_CREATED",
      createdAt: new Date(snapshot.createdAt),
      meta: {
        event: CLUB_POS_DISCOUNT_EVENT,
        ...snapshot,
        membership: { ...snapshot.membership },
      },
    },
    // Sale retries and historical backfills preserve the original financial snapshot.
    update: {},
  });
}

export async function listClubPosDiscounts(input: {
  phone?: string;
  organizationId?: string;
  cursor?: string;
}) {
  const filters: Prisma.AuditLogWhereInput[] = [
    { meta: { path: ["event"], equals: CLUB_POS_DISCOUNT_EVENT } },
    ...(input.phone
      ? [{ meta: { path: ["membership", "phone"], equals: input.phone } }]
      : []),
    ...(input.organizationId
      ? [{ meta: { path: ["organizationId"], equals: input.organizationId } }]
      : []),
  ];
  const logs = await prisma.auditLog.findMany({
    where: { action: "POS_SALE_CREATED", AND: filters },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 101,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    select: { id: true, meta: true },
  });
  const page = logs.slice(0, 100);
  const snapshots = page.flatMap((row) => {
    const value: unknown = row.meta;
    return isMglClubPosDiscountSnapshot(value)
      ? [{ id: row.id, snapshot: value }]
      : [];
  });
  const sales = snapshots.length
    ? await prisma.posSale.findMany({
        where: { id: { in: snapshots.map((row) => row.snapshot.saleId) } },
        select: {
          id: true,
          organizationId: true,
          status: true,
          voidedAt: true,
        },
      })
    : [];
  const salesById = new Map(sales.map((sale) => [sale.id, sale]));
  const records: MglClubPosDiscountRecord[] = snapshots.map(
    ({ id, snapshot }) => {
      const sale = salesById.get(snapshot.saleId);
      return {
        ...snapshot,
        id,
        status:
          sale?.organizationId === snapshot.organizationId
            ? sale.status
            : "UNKNOWN",
        voidedAt: sale?.voidedAt?.toISOString() ?? null,
      };
    },
  );
  return {
    records,
    nextCursor: logs.length > 100 ? (page[page.length - 1]?.id ?? null) : null,
  };
}
