BEGIN;

-- One-time operator-requested repair: open QR on existing approved, active tills
-- whose organization already has its own enabled merchant connection.
-- This neither creates merchant connections nor modifies payment evidence.
WITH eligible AS MATERIALIZED (
  SELECT r."id", r."organizationId", r."qpayEnabled" AS "previousEnabled",
         s."value" AS "previousOverride"
  FROM "PosRegister" r
  JOIN "Organization" o ON o."id" = r."organizationId"
  LEFT JOIN "SiteSetting" s ON s."key" = 'pos-register-qr-enabled-' || r."id"
  WHERE r."isActive" = true AND r."activationStatus" = 'APPROVED'
    AND r."deletedAt" IS NULL AND o."deletedAt" IS NULL
    AND o."qpayEnabled" = true AND NULLIF(BTRIM(o."qpayMerchantId"), '') IS NOT NULL
), updated AS (
  UPDATE "PosRegister" r SET "qpayEnabled" = true, "updatedAt" = CURRENT_TIMESTAMP
  FROM eligible e WHERE r."id" = e."id"
  RETURNING r."id", r."organizationId", e."previousEnabled", e."previousOverride"
), overrides AS (
  INSERT INTO "SiteSetting" ("key", "value", "updatedAt")
  SELECT 'pos-register-qr-enabled-' || "id", 'true', CURRENT_TIMESTAMP FROM updated
  ON CONFLICT ("key") DO UPDATE SET "value" = 'true', "updatedAt" = CURRENT_TIMESTAMP
  RETURNING "key"
)
INSERT INTO "AuditLog" ("id", "action", "meta", "createdAt")
SELECT gen_random_uuid()::text, 'POS_REGISTER_UPDATED',
       jsonb_build_object('event', 'CONNECTED_REGISTER_QR_REOPENED',
         'organizationId', "organizationId", 'registerId', "id",
         'previousEnabled', "previousEnabled", 'previousOverride', "previousOverride",
         'enabled', true, 'reason', 'OPERATOR_REQUEST_OPEN_ALL_CONNECTED_ACTIVE_REGISTERS'),
       CURRENT_TIMESTAMP
FROM updated;

COMMIT;
