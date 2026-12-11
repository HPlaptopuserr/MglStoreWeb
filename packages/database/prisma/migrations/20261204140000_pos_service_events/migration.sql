-- CreateTable
CREATE TABLE "PosServiceEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "registerId" TEXT,
    "service" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'HTTP_OBSERVATION',
    "correlationId" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "windowKey" TEXT NOT NULL,

    CONSTRAINT "PosServiceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosServiceEvent_windowKey_key" ON "PosServiceEvent"("windowKey");

-- CreateIndex
CREATE INDEX "PosServiceEvent_organizationId_service_observedAt_idx" ON "PosServiceEvent"("organizationId", "service", "observedAt");

-- CreateIndex
CREATE INDEX "PosServiceEvent_organizationId_observedAt_idx" ON "PosServiceEvent"("organizationId", "observedAt");
