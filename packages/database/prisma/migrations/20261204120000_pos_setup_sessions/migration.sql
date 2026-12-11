-- API-01: partner POS onboarding sessions and idempotency ledger.
-- Additive only: no existing table or column is changed.
CREATE TABLE "PosSetupSession" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "branchId" TEXT REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE,
 "registerId" TEXT REFERENCES "PosRegister"("id") ON DELETE SET NULL ON UPDATE CASCADE,
 "activeRegisterId" TEXT,
 "deviceId" TEXT,
 "mode" TEXT NOT NULL DEFAULT 'RETAIL',
 "status" TEXT NOT NULL DEFAULT 'DRAFT',
 "revision" INTEGER NOT NULL DEFAULT 0,
 "currentStep" TEXT NOT NULL DEFAULT 'BUSINESS',
 "steps" JSONB NOT NULL,
 "services" JSONB NOT NULL,
 "facts" JSONB NOT NULL DEFAULT '{}',
 "createdById" TEXT NOT NULL,
 "updatedById" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 "readyAt" TIMESTAMP(3),
 "cancelledAt" TIMESTAMP(3),
 "cancelReason" TEXT,
 CONSTRAINT "PosSetupSession_mode_check" CHECK ("mode" IN ('RETAIL', 'RESTAURANT')),
 CONSTRAINT "PosSetupSession_status_check" CHECK ("status" IN ('DRAFT', 'IN_PROGRESS', 'WAITING_USER', 'BLOCKED', 'READY', 'CANCELLED')),
 CONSTRAINT "PosSetupSession_revision_check" CHECK ("revision" >= 0),
 CONSTRAINT "PosSetupSession_active_register_check" CHECK ("activeRegisterId" IS NULL OR "activeRegisterId" = "registerId")
);
CREATE UNIQUE INDEX "PosSetupSession_activeRegisterId_key" ON "PosSetupSession"("activeRegisterId");
CREATE INDEX "PosSetupSession_organizationId_status_idx" ON "PosSetupSession"("organizationId", "status");
CREATE INDEX "PosSetupSession_registerId_idx" ON "PosSetupSession"("registerId");

CREATE TABLE "PosSetupOperation" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "organizationId" TEXT NOT NULL,
 "sessionId" TEXT NOT NULL REFERENCES "PosSetupSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "operation" TEXT NOT NULL,
 "idempotencyKey" TEXT NOT NULL,
 "payloadHash" TEXT NOT NULL,
 "resultRef" JSONB NOT NULL,
 "createdById" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PosSetupOperation_organizationId_idempotencyKey_key" ON "PosSetupOperation"("organizationId", "idempotencyKey");
CREATE INDEX "PosSetupOperation_sessionId_idx" ON "PosSetupOperation"("sessionId");
CREATE INDEX "PosSetupOperation_createdAt_idx" ON "PosSetupOperation"("createdAt");
