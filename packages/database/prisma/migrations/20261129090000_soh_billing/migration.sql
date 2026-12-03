-- CreateTable
CREATE TABLE "SohAssociation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "merchantCode" TEXT,
    "merchantCredentials" TEXT,
    "autoBilling" BOOLEAN NOT NULL DEFAULT false,
    "billingDay" INTEGER NOT NULL DEFAULT 1,
    "dueDay" INTEGER NOT NULL DEFAULT 20,
    "reminderDay" INTEGER NOT NULL DEFAULT 15,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SohAssociation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SohHousehold" (
    "id" TEXT NOT NULL,
    "associationId" TEXT NOT NULL,
    "building" TEXT NOT NULL,
    "entrance" TEXT NOT NULL DEFAULT '',
    "unitNumber" TEXT NOT NULL,
    "residentName" TEXT NOT NULL,
    "phone" TEXT,
    "monthlyFee" DECIMAL(14,2) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "residentUserId" TEXT,
    "inviteHash" TEXT,
    "inviteExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SohHousehold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SohCharge" (
    "id" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "remindAt" TIMESTAMP(3) NOT NULL,
    "reminderStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "reminderSentAt" TIMESTAMP(3),
    "reminderEmail" TEXT,
    "reminderUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SohCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SohPayment" (
    "id" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "initiatedById" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "merchantCode" TEXT NOT NULL,
    "merchantCredentials" TEXT NOT NULL,
    "providerInvoiceId" TEXT,
    "qrText" TEXT,
    "bankLinks" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'CREATING',
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SohPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SohEmailVerification" (
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "verifiedAt" TIMESTAMP(3),

    CONSTRAINT "SohEmailVerification_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SohAssociation_organizationId_key" ON "SohAssociation"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "SohHousehold_inviteHash_key" ON "SohHousehold"("inviteHash");

-- CreateIndex
CREATE INDEX "SohHousehold_residentUserId_idx" ON "SohHousehold"("residentUserId");

-- CreateIndex
CREATE INDEX "SohHousehold_associationId_isActive_idx" ON "SohHousehold"("associationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "SohHousehold_associationId_building_entrance_unitNumber_key" ON "SohHousehold"("associationId", "building", "entrance", "unitNumber");

-- CreateIndex
CREATE INDEX "SohCharge_paidAt_dueAt_idx" ON "SohCharge"("paidAt", "dueAt");

-- CreateIndex
CREATE INDEX "SohCharge_reminderStatus_remindAt_idx" ON "SohCharge"("reminderStatus", "remindAt");

-- CreateIndex
CREATE UNIQUE INDEX "SohCharge_householdId_period_key" ON "SohCharge"("householdId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "SohPayment_chargeId_key" ON "SohPayment"("chargeId");

-- CreateIndex
CREATE UNIQUE INDEX "SohPayment_providerInvoiceId_key" ON "SohPayment"("providerInvoiceId");

-- CreateIndex
CREATE INDEX "SohPayment_status_updatedAt_idx" ON "SohPayment"("status", "updatedAt");

-- AddForeignKey
ALTER TABLE "SohAssociation" ADD CONSTRAINT "SohAssociation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SohHousehold" ADD CONSTRAINT "SohHousehold_associationId_fkey" FOREIGN KEY ("associationId") REFERENCES "SohAssociation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SohHousehold" ADD CONSTRAINT "SohHousehold_residentUserId_fkey" FOREIGN KEY ("residentUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SohCharge" ADD CONSTRAINT "SohCharge_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "SohHousehold"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SohPayment" ADD CONSTRAINT "SohPayment_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "SohCharge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SohPayment" ADD CONSTRAINT "SohPayment_initiatedById_fkey" FOREIGN KEY ("initiatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SohEmailVerification" ADD CONSTRAINT "SohEmailVerification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
