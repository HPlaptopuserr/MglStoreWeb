import { type Prisma } from "@mgl/database";

/** Shared by both legacy finance editors and employee payroll posting. */
export async function lockPayrollMonth(
  tx: Prisma.TransactionClient,
  organizationId: string,
  month: string,
) {
  const key = `payroll-month:${organizationId}:${month}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}
