CREATE TABLE "OrganizationFinancePlan" (
  "organizationId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "data" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedById" TEXT NOT NULL,
  CONSTRAINT "OrganizationFinancePlan_pkey" PRIMARY KEY ("organizationId", "year"),
  CONSTRAINT "OrganizationFinancePlan_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
