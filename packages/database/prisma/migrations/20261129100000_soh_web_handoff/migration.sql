CREATE TABLE "SohWebHandoff" (
    "sessionId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SohWebHandoff_pkey" PRIMARY KEY ("sessionId")
);

CREATE UNIQUE INDEX "SohWebHandoff_codeHash_key" ON "SohWebHandoff"("codeHash");

ALTER TABLE "SohWebHandoff" ADD CONSTRAINT "SohWebHandoff_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "UserSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
