import { randomUUID } from "node:crypto";
import type { Prisma } from "@mgl/database";
import {
  analyzePosRecipeConsumption,
  parseSupplyMonth,
  summarizeSupplyMonth,
} from "@mgl/types";
import {
  ensureSupplyMonth,
  supplyMonthJson,
} from "./supply-month-carry.service";
import { readSupplyPosSources } from "./supply-pos-consumption.service";

export class SupplyAdjustmentConflict extends Error {}

export async function resetNegativeSupplyStock(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    month: string;
    expectedVersion: number;
    actorId: string;
    materialId?: string;
  },
) {
  const { organizationId, month } = input;
  await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
  const current = await ensureSupplyMonth(tx, organizationId, month);
  if ((current?.version ?? 0) !== input.expectedVersion)
    throw new SupplyAdjustmentConflict(
      "Мэдээлэл шинэчлэгдсэн байна. Дахин ачаалаад тэглэнэ үү.",
    );
  const parsed = parseSupplyMonth(month, current?.data ?? { materials: [] });
  if (!parsed.ok) throw new SupplyAdjustmentConflict(parsed.message);
  const data = parsed.value;
  if (
    input.materialId &&
    !data.materials.some((item) => item.id === input.materialId)
  )
    throw new SupplyAdjustmentConflict(
      "Түүхий эд олдсонгүй. Дахин ачаална уу.",
    );
  const pos = await readSupplyPosSources(tx, organizationId, month);
  const analysis = analyzePosRecipeConsumption(
    data.materials,
    data.posBindings ?? [],
    pos.posSources,
  );
  const summary = new Map(
    summarizeSupplyMonth(data, analysis.consumptions).map((row) => [
      row.id,
      row,
    ]),
  );
  let resetCount = 0;
  for (const item of data.materials) {
    const remaining = summary.get(item.id)?.remainingQuantity ?? 0;
    if (remaining >= 0 || (input.materialId && input.materialId !== item.id))
      continue;
    item.adjustments = [
      ...(item.adjustments ?? []),
      {
        id: randomUUID(),
        quantity: -remaining,
        createdAt: new Date().toISOString(),
        createdById: input.actorId,
        reason: "NEGATIVE_BALANCE_RESET",
      },
    ];
    resetCount++;
  }
  const valid = parseSupplyMonth(month, data);
  if (!valid.ok) throw new SupplyAdjustmentConflict(valid.message);
  const stored = resetCount
    ? await tx.restaurantSupplyMonth.upsert({
        where: { organizationId_month: { organizationId, month } },
        create: { organizationId, month, data: supplyMonthJson(valid.value) },
        update: {
          data: supplyMonthJson(valid.value),
          version: { increment: 1 },
        },
      })
    : current;
  return { data: valid.value, stored, pos, resetCount };
}
