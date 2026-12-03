import type { Prisma } from "@mgl/database";

/** Allocate inside the creation transaction; hold the lock until both inserts commit. */
export async function allocateStockRequestNumbers(
  tx: Prisma.TransactionClient,
  now = new Date(),
): Promise<{ requestNumber: string; invoiceNumber: string }> {
  const year = String(now.getFullYear());
  const shortYear = year.slice(-2);
  const date = `${shortYear}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('stock-request-numbers', 0))`;
  // COUNT + 1 reuses existing numbers after deletions. Numeric MAX also handles
  // gaps and sequences beyond 9999, where text ordering gives the wrong result.
  const [sequence] = await tx.$queryRaw<
    { requestSequence: string; invoiceSequence: string }[]
  >`SELECT
    (SELECT COALESCE(MAX(substring("requestNumber" FROM ${`^WSR-${year}-([0-9]+)$`})::numeric), 0) + 1
      FROM "WarehouseStockRequest")::text AS "requestSequence",
    (SELECT COALESCE(MAX(substring("invoiceNumber" FROM ${`^INV-${shortYear}[0-9]{4}([0-9]+)$`})::numeric), 0) + 1
      FROM "StockRequestPayment")::text AS "invoiceSequence"`;

  return {
    requestNumber: `WSR-${year}-${sequence.requestSequence.padStart(4, "0")}`,
    invoiceNumber: `INV-${date}${sequence.invoiceSequence.padStart(4, "0")}`,
  };
}
