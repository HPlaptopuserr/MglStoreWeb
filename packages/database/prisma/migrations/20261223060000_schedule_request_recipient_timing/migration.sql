-- Work requests may be sent before the recipient chooses working times.
-- Preserve existing timed requests and confirmed task schedules.
ALTER TABLE "ScheduleRequest"
  ALTER COLUMN "requestedDueAt" DROP NOT NULL,
  ALTER COLUMN "proposedDueAt" DROP NOT NULL;
