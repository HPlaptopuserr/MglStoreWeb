ALTER TABLE "CafeRegularCustomer" ADD COLUMN "employeeAtCost" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "PosEmployeePriceQuote" (
  "id" TEXT PRIMARY KEY,
  "registerId" TEXT,
  "shiftId" TEXT,
  "ticketId" TEXT REFERENCES "RestaurantTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "customerId" TEXT NOT NULL REFERENCES "CafeRegularCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "discountPercent" DECIMAL(5, 2),
  "lines" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "PosEmployeePriceQuote_ticketId_idx" ON "PosEmployeePriceQuote"("ticketId");
CREATE INDEX "PosEmployeePriceQuote_customerId_idx" ON "PosEmployeePriceQuote"("customerId");
