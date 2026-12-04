BEGIN;

CREATE TABLE "SohHouseholdMember" (
    "householdId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SohHouseholdMember_pkey" PRIMARY KEY ("householdId", "userId"),
    CONSTRAINT "SohHouseholdMember_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "SohHousehold"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SohHouseholdMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SohHouseholdMember_userId_idx" ON "SohHouseholdMember"("userId");

COMMIT;
