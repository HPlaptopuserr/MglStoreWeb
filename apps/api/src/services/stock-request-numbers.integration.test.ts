import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma, prisma } from "@mgl/database";
import { allocateStockRequestNumbers } from "./stock-request-numbers";

const enabled =
  process.env.STOCK_REQUEST_NUMBERS_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(
    new URL(process.env.DATABASE_URL || "http://disabled").hostname,
  );

test(
  "stock request numbers survive gaps, overflow, concurrency and rollbacks",
  { skip: !enabled },
  async () => {
    const schema = Prisma.raw(
      `"stock_numbers_${randomUUID().replaceAll("-", "")}"`,
    );
    const now = new Date(2026, 11, 3, 12);
    const inSchema = <T>(
      action: (tx: Prisma.TransactionClient) => Promise<T>,
    ) =>
      prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL search_path TO ${schema}`;
          return action(tx);
        },
        { timeout: 15000, maxWait: 15000 },
      );

    await prisma.$executeRaw`CREATE SCHEMA ${schema}`;
    try {
      await inSchema(async (tx) => {
        await tx.$executeRaw`CREATE TABLE "WarehouseStockRequest" ("requestNumber" text UNIQUE)`;
        await tx.$executeRaw`CREATE TABLE "StockRequestPayment" ("invoiceNumber" text UNIQUE)`;
        assert.deepEqual(await allocateStockRequestNumbers(tx, now), {
          requestNumber: "WSR-2026-0001",
          invoiceNumber: "INV-2612030001",
        });
        // Deleted records leave gaps, and five-digit suffixes sort before 9999 as text.
        await tx.$executeRaw`INSERT INTO "WarehouseStockRequest" VALUES
        ('WSR-2026-0001'), ('WSR-2026-9999'), ('WSR-2026-10000'),
        ('WSR-2025-99999'), ('WSR-2026-invalid')`;
        await tx.$executeRaw`INSERT INTO "StockRequestPayment" VALUES
        ('INV-2601010001'), ('INV-2612029999'), ('INV-26120210000'),
        ('INV-25120399999'), ('INV-261203invalid')`;
      });

      const numbers = await Promise.all(
        Array.from({ length: 12 }, () =>
          inSchema(async (tx) => {
            const result = await allocateStockRequestNumbers(tx, now);
            await tx.$executeRaw`INSERT INTO "WarehouseStockRequest" VALUES (${result.requestNumber})`;
            await tx.$executeRaw`INSERT INTO "StockRequestPayment" VALUES (${result.invoiceNumber})`;
            return result;
          }),
        ),
      );
      assert.deepEqual(
        numbers.map((row) => row.requestNumber).sort(),
        Array.from({ length: 12 }, (_, i) => `WSR-2026-${10001 + i}`),
      );
      assert.deepEqual(
        numbers.map((row) => row.invoiceNumber).sort(),
        Array.from({ length: 12 }, (_, i) => `INV-261203${10001 + i}`),
      );

      await assert.rejects(
        inSchema(async (tx) => {
          const result = await allocateStockRequestNumbers(tx, now);
          await tx.$executeRaw`INSERT INTO "WarehouseStockRequest" VALUES (${result.requestNumber})`;
          throw new Error("rollback fixture");
        }),
        /rollback fixture/,
      );
      assert.deepEqual(
        await inSchema((tx) => allocateStockRequestNumbers(tx, now)),
        {
          requestNumber: "WSR-2026-10013",
          invoiceNumber: "INV-26120310013",
        },
      );
      assert.deepEqual(
        await inSchema((tx) =>
          allocateStockRequestNumbers(tx, new Date(2027, 0, 1)),
        ),
        {
          requestNumber: "WSR-2027-0001",
          invoiceNumber: "INV-2701010001",
        },
      );
    } finally {
      await prisma.$executeRaw`DROP SCHEMA ${schema} CASCADE`;
      await prisma.$disconnect();
    }
  },
);
