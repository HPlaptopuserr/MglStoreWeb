import "../config/env";
import { prisma } from "@mgl/database";
import { isMglClubPosMembership, MGL_CLUB_POS_TIERS } from "@mgl/types";
import {
  clubPosDiscountAuditId,
  recordClubPosDiscount,
} from "../services/mgl-club-pos-discounts";

/** Only immutable sale responses identify historical membership; current phone rights are never inferred. */
export async function backfillClubPosDiscounts(apply = false) {
  let cursor: string | undefined;
  let eligible = 0,
    alreadyRecorded = 0,
    created = 0;
  for (;;) {
    const rows = await prisma.posSaleIdempotency.findMany({
      orderBy: { id: "asc" },
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, organizationId: true, response: true },
    });
    if (!rows.length) break;
    for (const row of rows) {
      const response = row.response;
      if (
        !response ||
        typeof response !== "object" ||
        Array.isArray(response) ||
        typeof response.id !== "string" ||
        !isMglClubPosMembership(response.clubMembership)
      )
        continue;
      const membership = response.clubMembership;
      const sale = await prisma.posSale.findFirst({
        where: { id: response.id, organizationId: row.organizationId },
        select: {
          id: true,
          receiptNo: true,
          organizationId: true,
          registerId: true,
          cashierId: true,
          createdAt: true,
          subtotal: true,
          discountTotal: true,
          grandTotal: true,
          organization: { select: { name: true } },
          branch: { select: { name: true } },
          cashier: { select: { email: true } },
        },
      });
      if (!sale || Number(sale.discountTotal) <= 0) continue;
      eligible += 1;
      const exists = await prisma.auditLog.findUnique({
        where: { id: clubPosDiscountAuditId(sale.id) },
        select: { id: true },
      });
      if (exists) {
        alreadyRecorded += 1;
        continue;
      }
      if (!apply) continue;
      await prisma.$transaction((tx) =>
        recordClubPosDiscount(tx, {
          saleId: sale.id,
          receiptNo: sale.receiptNo,
          organizationId: sale.organizationId,
          organizationName: sale.organization.name,
          branchName: sale.branch.name,
          registerId: sale.registerId,
          cashierId: sale.cashierId,
          cashierName: sale.cashier.email,
          membership,
          percent: MGL_CLUB_POS_TIERS[membership.tier].percent,
          subTotal: Number(sale.subtotal),
          discountTotal: Number(sale.discountTotal),
          grandTotal: Number(sale.grandTotal),
          createdAt: sale.createdAt.toISOString(),
        }),
      );
      created += 1;
    }
    cursor = rows[rows.length - 1]?.id;
    if (rows.length < 100) break;
  }
  return { dryRun: !apply, eligible, alreadyRecorded, created };
}

if (/backfill-mgl-club-pos-discounts\.(ts|js)$/.test(process.argv[1] || "")) {
  backfillClubPosDiscounts(process.argv.includes("--apply"))
    .then((result) => console.log(JSON.stringify(result)))
    .catch((cause: unknown) => {
      console.error(cause instanceof Error ? cause.message : "Backfill failed");
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
