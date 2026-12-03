CREATE TYPE "SohAgreementRole" AS ENUM ('OWNER', 'TENANT', 'RESIDENT');

CREATE TABLE "SohAgreement" (
    "id" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "residentUserId" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "role" "SohAgreementRole" NOT NULL,
    "title" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "acceptanceText" TEXT NOT NULL,
    "associationName" TEXT NOT NULL,
    "building" TEXT NOT NULL,
    "entrance" TEXT NOT NULL,
    "unitNumber" TEXT NOT NULL,
    "residentName" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "acceptedEmailVerifiedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    CONSTRAINT "SohAgreement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SohAgreement_decision_check" CHECK (
        ("acceptedAt" IS NULL) = ("acceptedEmailVerifiedAt" IS NULL)
        AND ("revokedAt" IS NULL) = ("revokedById" IS NULL)
        AND ("acceptedAt" IS NULL OR "revokedAt" IS NULL)
    )
);

CREATE INDEX "SohAgreement_buildingId_issuedAt_idx" ON "SohAgreement"("buildingId", "issuedAt");
CREATE INDEX "SohAgreement_householdId_idx" ON "SohAgreement"("householdId");
CREATE INDEX "SohAgreement_residentUserId_issuedAt_idx" ON "SohAgreement"("residentUserId", "issuedAt");
CREATE UNIQUE INDEX "SohAgreement_one_pending_recipient_unit_key"
    ON "SohAgreement"("householdId", "residentUserId")
    WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;

ALTER TABLE "SohAgreement"
    ADD CONSTRAINT "SohAgreement_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "SohBuilding"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "SohAgreement_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "SohHousehold"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "SohAgreement_residentUserId_fkey" FOREIGN KEY ("residentUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "SohAgreement_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "SohAgreement_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
