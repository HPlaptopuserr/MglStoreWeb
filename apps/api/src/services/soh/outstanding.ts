import { Prisma, prisma } from "@mgl/database";

type HouseholdBalance = {
  id: string;
  building: string;
  entrance: string;
  unitNumber: string;
  residentName: string;
  current: string;
  previous: string;
  future: string;
  total: string;
  invoiceCount: number;
  overdueCount: number;
};

export async function outstandingBalances(associationId: string, period: string, now = new Date()) {
  const households = await prisma.$queryRaw<HouseholdBalance[]>`
    SELECT h.id, h.building, h.entrance, h."unitNumber", h."residentName",
      COALESCE(SUM(c.amount) FILTER (WHERE c.period = ${period}), 0)::text AS current,
      COALESCE(SUM(c.amount) FILTER (WHERE c.period < ${period}), 0)::text AS previous,
      COALESCE(SUM(c.amount) FILTER (WHERE c.period > ${period}), 0)::text AS future,
      SUM(c.amount)::text AS total,
      COUNT(*)::int AS "invoiceCount",
      COUNT(*) FILTER (
        WHERE c."dueAt" < (${now}::timestamptz AT TIME ZONE 'UTC')
      )::int AS "overdueCount"
    FROM "SohHousehold" h
    JOIN "SohCharge" c ON c."householdId" = h.id AND c."paidAt" IS NULL AND c."voidedAt" IS NULL
    WHERE h."associationId" = ${associationId}
    GROUP BY h.id
    ORDER BY MIN(c."dueAt") ASC, SUM(c.amount) DESC, h.id
  `;
  let total = new Prisma.Decimal(0);
  let previous = new Prisma.Decimal(0);
  let future = new Prisma.Decimal(0);
  let overdueHouseholds = 0;

  for (const household of households) {
    total = total.plus(household.total);
    previous = previous.plus(household.previous);
    future = future.plus(household.future);
    if (household.overdueCount > 0) overdueHouseholds++;
  }

  return {
    households,
    summary: {
      total: total.toFixed(2),
      previous: previous.toFixed(2),
      future: future.toFixed(2),
      overdueHouseholds,
    },
  };
}
