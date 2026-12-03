ALTER TABLE "SohAssociation" ADD COLUMN "serviceTemplates" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "SohCharge" ADD COLUMN "serviceItems" JSONB NOT NULL DEFAULT '[]';
