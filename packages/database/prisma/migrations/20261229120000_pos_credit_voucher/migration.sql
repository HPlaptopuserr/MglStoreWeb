BEGIN;

CREATE TABLE "PosCreditVoucher" (
  "id" TEXT PRIMARY KEY,
  "codeHash" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "borrowerUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amount" DECIMAL(18,2) NOT NULL CHECK ("amount" > 0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PosCreditVoucher_codeHash_key" ON "PosCreditVoucher"("codeHash");
CREATE INDEX "PosCreditVoucher_organizationId_idx" ON "PosCreditVoucher"("organizationId");
CREATE INDEX "PosCreditVoucher_borrowerUserId_idx" ON "PosCreditVoucher"("borrowerUserId");

ALTER TABLE "PosCreditSale" ADD COLUMN "voucherId" TEXT
  REFERENCES "PosCreditVoucher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "PosCreditSale_voucherId_idx" ON "PosCreditSale"("voucherId");

-- Issue one New Year gift only in the store with the verified borrower account.
INSERT INTO "PosCreditVoucher" ("id", "codeHash", "organizationId", "borrowerUserId", "amount")
SELECT DISTINCT '98c1dd1c-0312-446d-b248-b67e75c20a61', '9865816fcbc66f3c0828ef637e1ee46b32211572d02912a6137d02d2355a048b', o.id, u.id, 150000
FROM "Organization" o
JOIN "PosCreditCustomer" c ON c."organizationId" = o.id AND c."targetType" = 'CUSTOMER'
JOIN "User" u ON u.id = c."borrowerUserId"
JOIN "Profile" p ON p."userId" = u.id
WHERE o.name = 'MGL-001' AND o.status = 'ACTIVE' AND o."deletedAt" IS NULL
  AND u."isActive" AND u."deletedAt" IS NULL AND c."mergedIntoId" IS NULL
  AND encode(sha256(convert_to(o.id || ':' || u.id || ':' || canonical_profile_phone_number(p."phoneNumber"), 'UTF8')), 'hex')
      = '2cc19602939b405d0776c3c37d6b76d06c28614ae2811630322ab7dd81290371';

COMMIT;
