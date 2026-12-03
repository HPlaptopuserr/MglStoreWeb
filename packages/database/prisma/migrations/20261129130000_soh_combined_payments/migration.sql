CREATE TABLE "SohPaymentCharge" (
    "paymentId" TEXT NOT NULL REFERENCES "SohPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "chargeId" TEXT NOT NULL REFERENCES "SohCharge"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "releasedAt" TIMESTAMP(3),
    CONSTRAINT "SohPaymentCharge_pkey" PRIMARY KEY ("paymentId", "chargeId")
);

-- An invoice belongs to at most one payable or settled QR. Keep released links for reconciliation.
CREATE UNIQUE INDEX "SohPaymentCharge_active_charge_key"
    ON "SohPaymentCharge"("chargeId") WHERE "releasedAt" IS NULL;
CREATE INDEX "SohPaymentCharge_chargeId_releasedAt_idx" ON "SohPaymentCharge"("chargeId", "releasedAt");

INSERT INTO "SohPaymentCharge" ("paymentId", "chargeId")
SELECT "id", "chargeId" FROM "SohPayment";

DROP INDEX "SohPayment_chargeId_key";
CREATE INDEX "SohPayment_chargeId_idx" ON "SohPayment"("chargeId");
