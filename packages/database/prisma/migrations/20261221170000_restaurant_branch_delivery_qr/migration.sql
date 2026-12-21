ALTER TABLE "Branch" ADD COLUMN "deliveryQrToken" VARCHAR(64);
ALTER TABLE "RestaurantTicket" ADD COLUMN "deliveryAddress" VARCHAR(500);

CREATE UNIQUE INDEX "Branch_deliveryQrToken_key" ON "Branch"("deliveryQrToken");
CREATE INDEX "RestaurantTicket_branchId_orderMode_openedAt_idx"
    ON "RestaurantTicket"("branchId", "orderMode", "openedAt");
