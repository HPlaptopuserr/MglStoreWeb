CREATE TYPE "EmploymentContractKind" AS ENUM ('PROBATION', 'INDEFINITE');
CREATE TYPE "EmploymentContractState" AS ENUM ('DRAFT', 'AWAITING_EMPLOYEE', 'ACCEPTED', 'DECLINED', 'WITHDRAWN');

CREATE TABLE "EmploymentContract" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "employeeUserId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "state" "EmploymentContractState" NOT NULL DEFAULT 'DRAFT',
    "kind" "EmploymentContractKind" NOT NULL,
    "organizationName" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "representativeName" TEXT NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "monthlySalary" DECIMAL(16,2) NOT NULL CHECK ("monthlySalary" > 0),
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "terms" JSONB NOT NULL,
    "paragraphs" TEXT[] NOT NULL,
    "contentHash" TEXT NOT NULL,
    "document" BYTEA NOT NULL,
    "signedPdf" BYTEA,
    "employerSignature" JSONB,
    "employeeSignature" JSONB,
    "employerSignedAt" TIMESTAMP(3),
    "employeeSignedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ("createdById" <> "employeeUserId"),
    CHECK (("kind" = 'INDEFINITE' AND "endsOn" IS NULL) OR
           ("kind" = 'PROBATION' AND "endsOn" IS NOT NULL AND "endsOn" >= "startsOn")),
    CHECK ("state" <> 'ACCEPTED' OR ("signedPdf" IS NOT NULL AND "employerSignedAt" IS NOT NULL AND "employeeSignedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "EmploymentContract_organizationId_createdById_requestKey_key" ON "EmploymentContract"("organizationId","createdById","requestKey");
CREATE INDEX "EmploymentContract_organizationId_employeeUserId_createdAt_idx" ON "EmploymentContract"("organizationId","employeeUserId","createdAt");
CREATE INDEX "EmploymentContract_employee_rate_idx" ON "EmploymentContract"("organizationId","employeeUserId","state","startsOn");
CREATE UNIQUE INDEX "EmploymentContract_one_open_per_employee" ON "EmploymentContract"("organizationId","employeeUserId") WHERE "state" IN ('DRAFT','AWAITING_EMPLOYEE');
ALTER TABLE "WorkforceRequest"
  ADD COLUMN "leaveCategory" TEXT CHECK ("leaveCategory" IN ('ANNUAL','SICK','PERSONAL','FAMILY','OTHER')),
  ADD COLUMN "leavePay" TEXT CHECK ("leavePay" IN ('PAID','UNPAID'));
