CREATE TABLE "StoreCheckoutRequest" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "customerId" TEXT NOT NULL,
 "checkoutKey" TEXT NOT NULL,
 "payloadHash" TEXT NOT NULL,
 "orderIds" TEXT[] NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "StoreCheckoutRequest_customerId_checkoutKey_key" ON "StoreCheckoutRequest"("customerId", "checkoutKey");
CREATE TABLE "ReelUserBlock" (
 "blockerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "blockedUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("blockerId", "blockedUserId"),
 CONSTRAINT "ReelUserBlock_no_self_block" CHECK ("blockerId" <> "blockedUserId")
);
CREATE INDEX "ReelUserBlock_blockedUserId_idx" ON "ReelUserBlock"("blockedUserId");
CREATE TABLE "ReelContentReport" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "reporterId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "reelId" TEXT NOT NULL REFERENCES "Reel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "commentId" TEXT,
 "targetKey" TEXT NOT NULL,
 "reason" TEXT NOT NULL,
 "details" TEXT NOT NULL,
 "contentSnapshot" JSONB NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'OPEN',
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "reviewedAt" TIMESTAMP(3),
 "reviewedById" TEXT,
 CONSTRAINT "ReelContentReport_status_check" CHECK ("status" IN ('OPEN', 'RESOLVED', 'DISMISSED')),
 CONSTRAINT "ReelContentReport_reason_check" CHECK ("reason" IN ('SPAM', 'HARASSMENT', 'VIOLENCE', 'SEXUAL_CONTENT', 'OTHER'))
);
CREATE UNIQUE INDEX "ReelContentReport_reporterId_targetKey_key" ON "ReelContentReport"("reporterId", "targetKey");
CREATE INDEX "ReelContentReport_status_createdAt_idx" ON "ReelContentReport"("status", "createdAt");
CREATE INDEX "ReelContentReport_reelId_idx" ON "ReelContentReport"("reelId");
