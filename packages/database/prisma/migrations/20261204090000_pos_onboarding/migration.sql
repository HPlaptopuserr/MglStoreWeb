-- CreateTable
CREATE TABLE "PosDeviceEnrollment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "registerId" TEXT NOT NULL,
    "deviceId" TEXT,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "credentialSalt" TEXT,
    "softwareVersion" TEXT,
    "lastSequence" INTEGER NOT NULL DEFAULT 0,
    "lastSeenAt" TIMESTAMP(3),
    "enrolledAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosDeviceEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosDeviceReport" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence" JSONB NOT NULL,

    CONSTRAINT "PosDeviceReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosDeviceIssue" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "healthyCount" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "PosDeviceIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosDeviceEnrollment_registerId_key" ON "PosDeviceEnrollment"("registerId");

-- CreateIndex
CREATE UNIQUE INDEX "PosDeviceEnrollment_codeHash_key" ON "PosDeviceEnrollment"("codeHash");

-- CreateIndex
CREATE INDEX "PosDeviceEnrollment_organizationId_status_idx" ON "PosDeviceEnrollment"("organizationId", "status");

-- CreateIndex
CREATE INDEX "PosDeviceReport_enrollmentId_receivedAt_idx" ON "PosDeviceReport"("enrollmentId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PosDeviceReport_enrollmentId_generation_sequence_key" ON "PosDeviceReport"("enrollmentId", "generation", "sequence");

-- CreateIndex
CREATE INDEX "PosDeviceIssue_status_lastSeenAt_idx" ON "PosDeviceIssue"("status", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "PosDeviceIssue_enrollmentId_service_code_key" ON "PosDeviceIssue"("enrollmentId", "service", "code");

-- AddForeignKey
ALTER TABLE "PosDeviceEnrollment" ADD CONSTRAINT "PosDeviceEnrollment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosDeviceEnrollment" ADD CONSTRAINT "PosDeviceEnrollment_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "PosRegister"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosDeviceReport" ADD CONSTRAINT "PosDeviceReport_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "PosDeviceEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosDeviceIssue" ADD CONSTRAINT "PosDeviceIssue_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "PosDeviceEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
