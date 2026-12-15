CREATE TABLE "DailyMealResponse" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "willEat" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DailyMealResponse_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DailyMealResponse_organizationId_userId_date_key" ON "DailyMealResponse"("organizationId", "userId", "date");
CREATE INDEX "DailyMealResponse_organizationId_date_willEat_idx" ON "DailyMealResponse"("organizationId", "date", "willEat");
ALTER TABLE "DailyMealResponse" ADD CONSTRAINT "DailyMealResponse_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DailyMealResponse" ADD CONSTRAINT "DailyMealResponse_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
