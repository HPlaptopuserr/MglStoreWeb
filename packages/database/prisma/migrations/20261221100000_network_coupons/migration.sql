BEGIN;

-- CreateTable
CREATE TABLE "NetworkCouponCampaign" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "terms" TEXT NOT NULL,
    "validThrough" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NetworkCouponCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkCouponTier" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "percent" INTEGER NOT NULL CHECK ("percent" BETWEEN 1 AND 100),
    "quantity" INTEGER NOT NULL CHECK ("quantity" BETWEEN 1 AND 10000),

    CONSTRAINT "NetworkCouponTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkCouponVoucher" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "tierId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL CHECK ("ordinal" > 0),
    "issueRequestId" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redeemedAt" TIMESTAMP(3),
    "redeemedById" TEXT,
    "redeemedAtOrganizationId" TEXT,
    "redeemRequestId" TEXT,
    "eligibleAmount" INTEGER,
    "discountAmount" INTEGER,

    CONSTRAINT "NetworkCouponVoucher_redemption_check" CHECK (
        (num_nonnulls("redeemedAt", "redeemedById", "redeemedAtOrganizationId", "redeemRequestId", "eligibleAmount", "discountAmount") = 0)
        OR (num_nonnulls("redeemedAt", "redeemedById", "redeemedAtOrganizationId", "redeemRequestId", "eligibleAmount", "discountAmount") = 6
            AND "eligibleAmount" > 0 AND "discountAmount" BETWEEN 0 AND "eligibleAmount")
    ),
    CONSTRAINT "NetworkCouponVoucher_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NetworkCouponCampaign_createdAt_id_idx" ON "NetworkCouponCampaign"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkCouponCampaign_organizationId_requestId_key" ON "NetworkCouponCampaign"("organizationId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkCouponTier_campaignId_percent_key" ON "NetworkCouponTier"("campaignId", "percent");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkCouponVoucher_code_key" ON "NetworkCouponVoucher"("code");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkCouponVoucher_tierId_ordinal_key" ON "NetworkCouponVoucher"("tierId", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkCouponVoucher_tierId_issueRequestId_key" ON "NetworkCouponVoucher"("tierId", "issueRequestId");

-- AddForeignKey
ALTER TABLE "NetworkCouponCampaign" ADD CONSTRAINT "NetworkCouponCampaign_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkCouponTier" ADD CONSTRAINT "NetworkCouponTier_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "NetworkCouponCampaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkCouponVoucher" ADD CONSTRAINT "NetworkCouponVoucher_tierId_fkey" FOREIGN KEY ("tierId") REFERENCES "NetworkCouponTier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkCouponVoucher" ADD CONSTRAINT "NetworkCouponVoucher_redeemedAtOrganizationId_fkey" FOREIGN KEY ("redeemedAtOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
