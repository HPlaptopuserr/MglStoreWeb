CREATE TABLE "SohBuilding" (
    "id" TEXT NOT NULL,
    "associationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "floors" INTEGER,
    "entranceCount" INTEGER,
    "unitCount" INTEGER,
    CONSTRAINT "SohBuilding_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SohBuilding_associationId_name_key" ON "SohBuilding"("associationId", "name");

ALTER TABLE "SohBuilding" ADD CONSTRAINT "SohBuilding_associationId_fkey"
    FOREIGN KEY ("associationId") REFERENCES "SohAssociation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "SohBuilding" ("id", "associationId", "name")
SELECT gen_random_uuid()::text, "associationId", "building"
FROM "SohHousehold"
GROUP BY "associationId", "building";

ALTER TABLE "SohHousehold" ADD COLUMN "floor" INTEGER;

ALTER TABLE "SohHousehold" ADD CONSTRAINT "SohHousehold_associationId_building_fkey"
    FOREIGN KEY ("associationId", "building") REFERENCES "SohBuilding"("associationId", "name") ON DELETE RESTRICT ON UPDATE CASCADE;
