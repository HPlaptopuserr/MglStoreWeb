ALTER TABLE "OrganizationTask" ADD COLUMN "calendarVisibility" TEXT NOT NULL DEFAULT 'LEGACY', ADD COLUMN "blocksTime" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrganizationTask" ADD CONSTRAINT "OrganizationTask_calendar_visibility_check" CHECK ("calendarVisibility" IN ('LEGACY', 'ORGANIZATION', 'PRIVATE'));
CREATE TABLE "TaskWorkingSlot" (
 "id" TEXT NOT NULL PRIMARY KEY, "taskId" TEXT NOT NULL REFERENCES "OrganizationTask"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "startAt" TIMESTAMP(3) NOT NULL, "endAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "TaskWorkingSlot_time_check" CHECK ("endAt" > "startAt")
);
CREATE UNIQUE INDEX "TaskWorkingSlot_taskId_userId_startAt_endAt_key" ON "TaskWorkingSlot"("taskId", "userId", "startAt", "endAt");
CREATE INDEX "TaskWorkingSlot_userId_startAt_endAt_idx" ON "TaskWorkingSlot"("userId", "startAt", "endAt");
CREATE TABLE "ScheduleRequest" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "requesterId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "recipientId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "requesterOrganizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "recipientOrganizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "groupId" TEXT REFERENCES "OrganizationGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "clientRequestId" TEXT NOT NULL, "fingerprint" TEXT NOT NULL,
 "title" TEXT NOT NULL, "description" TEXT NOT NULL, "materialUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
 "requestedDueAt" TIMESTAMP(3) NOT NULL, "agreedDueAt" TIMESTAMP(3), "proposedDueAt" TIMESTAMP(3) NOT NULL,
 "proposedSlots" JSONB NOT NULL, "proposedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "status" TEXT NOT NULL DEFAULT 'PENDING', "version" INTEGER NOT NULL DEFAULT 0,
 "taskId" TEXT UNIQUE REFERENCES "OrganizationTask"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "ScheduleRequest_status_check" CHECK ("status" IN ('PENDING','PROPOSED','CONFIRMED','CHANGE_PROPOSED','REJECTED','CANCELLED'))
);
CREATE UNIQUE INDEX "ScheduleRequest_requesterId_requesterOrganizationId_clientR_key" ON "ScheduleRequest"("requesterId", "requesterOrganizationId", "clientRequestId");
CREATE INDEX "ScheduleRequest_recipientOrganizationId_recipientId_created_idx" ON "ScheduleRequest"("recipientOrganizationId", "recipientId", "createdAt");
CREATE INDEX "ScheduleRequest_requesterOrganizationId_requesterId_created_idx" ON "ScheduleRequest"("requesterOrganizationId", "requesterId", "createdAt");

ALTER TABLE "OrganizationTask" ADD COLUMN "selfPlanKey" TEXT, ADD COLUMN "selfPlanFingerprint" TEXT;
CREATE UNIQUE INDEX "OrganizationTask_organizationId_createdById_selfPlanKey_key" ON "OrganizationTask"("organizationId", "createdById", "selfPlanKey");
