CREATE TABLE "EmployeePayrollSettings" (
  "memberId" TEXT NOT NULL,
  "data" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedById" TEXT NOT NULL,
  CONSTRAINT "EmployeePayrollSettings_pkey" PRIMARY KEY ("memberId"),
  CONSTRAINT "EmployeePayrollSettings_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "OrganizationMember"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "EmployeePayrollRecord" (
  "organizationId" TEXT NOT NULL,
  "employeeUserId" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "employeeName" TEXT NOT NULL,
  "salary" DECIMAL(18,2) NOT NULL,
  "contractBonus" DECIMAL(18,2) NOT NULL,
  "additionalBonus" DECIMAL(18,2) NOT NULL,
  "insuranceBase" DECIMAL(18,2) NOT NULL,
  "ratePercent" DECIMAL(5,2) NOT NULL,
  "employerInsurance" DECIMAL(18,2) NOT NULL,
  "totalCost" DECIMAL(18,2) NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "sourceSnapshot" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdById" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedById" TEXT NOT NULL,
  CONSTRAINT "EmployeePayrollRecord_pkey" PRIMARY KEY ("organizationId", "employeeUserId", "month"),
  CONSTRAINT "EmployeePayrollRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "EmployeePayrollRecord_organizationId_month_idx" ON "EmployeePayrollRecord"("organizationId", "month");
CREATE TABLE "PrivatePayrollAudit" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "employeeUserId" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "month" TEXT,
  "action" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrivatePayrollAudit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrivatePayrollAudit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PrivatePayrollAudit_organizationId_employeeUserId_createdAt_idx" ON "PrivatePayrollAudit"("organizationId", "employeeUserId", "createdAt");
