ALTER TABLE "SohHousehold"
    ADD COLUMN "residentLinkedAt" TIMESTAMP(3),
    ADD COLUMN "archivedAt" TIMESTAMP(3);

-- An older assignment has no reliable date. Never infer another resident's payment history.
UPDATE "SohHousehold"
SET "residentLinkedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
WHERE "residentUserId" IS NOT NULL;

ALTER TABLE "SohCharge"
    ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'monthly',
    ADD COLUMN "title" TEXT,
    ADD COLUMN "oneOffRequestId" TEXT,
    ADD COLUMN "voidedAt" TIMESTAMP(3),
    ADD COLUMN "voidedById" TEXT,
    ADD COLUMN "voidReason" TEXT,
    ADD COLUMN "manualPaymentMethod" TEXT,
    ADD COLUMN "manualPaymentNote" TEXT,
    ADD COLUMN "manualPaidById" TEXT,
    ADD COLUMN "manualRecordedAt" TIMESTAMP(3),
    ADD CONSTRAINT "SohCharge_kind_check" CHECK ("kind" IN ('monthly', 'one_off'));

CREATE UNIQUE INDEX "SohCharge_monthly_household_period_key"
    ON "SohCharge"("householdId", "period") WHERE "kind" = 'monthly';
CREATE UNIQUE INDEX "SohCharge_householdId_oneOffRequestId_key"
    ON "SohCharge"("householdId", "oneOffRequestId");
CREATE INDEX "SohCharge_householdId_period_idx" ON "SohCharge"("householdId", "period");
DROP INDEX "SohCharge_householdId_period_key";
