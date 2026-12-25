-- Owner requested only MGL-320's 54 non-conflicting keyboard-layout repairs.
-- Freeze product IDs and old/new values; leave the 16 duplicate products untouched.
-- Original product records are preserved in AuditLog before the atomic update.
DO $repair$
DECLARE
  target_org CONSTANT text := '69cb8591-78e2-4c8e-b534-55dd0c262639';
  changed_count integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Organization" WHERE id = target_org) THEN RETURN; END IF;
  SET LOCAL lock_timeout = '5s';
  LOCK TABLE "Product" IN SHARE ROW EXCLUSIVE MODE;

  CREATE TEMP TABLE "_mgl320_barcode_repair" ON COMMIT DROP AS
  SELECT * FROM jsonb_to_recordset($barcode_plan$
[
  {
    "id": "0457c63d-5c92-4d07-af89-ce8cb9667ac8",
    "old_barcode": ",%\".№₮₮₮,-%,,",
    "new_barcode": "8936144482988"
  },
  {
    "id": "0ae9ce6f-2bb5-4112-9145-3873b498674b",
    "old_barcode": "₮.?:₮.\"??..%_",
    "new_barcode": "4605463006697"
  },
  {
    "id": "0b7c1692-787e-450f-bd5b-f4b557bbe543",
    "old_barcode": "₮.?\"__₮:-_\"?.",
    "new_barcode": "4603774527306"
  },
  {
    "id": "0d40e102-e314-48a8-8a98-fbf2fbc8a1f1",
    "old_barcode": "₮.:??.-__?_₮.",
    "new_barcode": "4650062770746"
  },
  {
    "id": "115a59ba-b368-4dfc-b700-e27ec96c6a41",
    "old_barcode": "₮.?\"_\":-.:%,,",
    "new_barcode": "4603735265988"
  },
  {
    "id": "1d5c5b38-5ef8-4d50-adee-2f878291f571",
    "old_barcode": "₮,\"\"??:,%\":₮.",
    "new_barcode": "4833005893546"
  },
  {
    "id": "1e90c931-f758-4eac-95ca-f94d331c7a02",
    "old_barcode": ",,?№?.-.\".\":,",
    "new_barcode": "8801062636358"
  },
  {
    "id": "210bc0e8-c761-4c3a-9ddd-fc20d6baf474",
    "old_barcode": ",.:.?-№:._№\"-",
    "new_barcode": "8656021567132"
  },
  {
    "id": "22cf3208-792b-48ce-85ce-a1defac8666d",
    "old_barcode": "₮,№??._?,:№%:",
    "new_barcode": "4810067085195"
  },
  {
    "id": "242684b7-2f67-4b50-ad0a-30c0db983723",
    "old_barcode": "₮.?.-_\"??-%?%",
    "new_barcode": "4606273002909"
  },
  {
    "id": "28df80d8-4f39-4fda-bfc0-e274cedc11b0",
    "old_barcode": "₮.?_%\"₮₮_№%-,",
    "new_barcode": "4607934471928"
  },
  {
    "id": "33f656ab-5177-498d-9053-cd4322d477d9",
    "old_barcode": ",.:.?-?_₮:,№₮",
    "new_barcode": "8656020745814"
  },
  {
    "id": "393eff8e-0474-4fe3-9799-edfae4316de3",
    "old_barcode": "₮.?:₮.\"??₮№₮\"",
    "new_barcode": "4605463004143"
  },
  {
    "id": "3ceba134-7ea1-4438-89fe-90d6ee17744a",
    "old_barcode": "₮.?_№₮_.?№:₮%",
    "new_barcode": "4607147601549"
  },
  {
    "id": "3e9c4ab0-9569-4e68-80ba-19cb6be473a6",
    "old_barcode": "₮.?_%\"₮₮_№..%",
    "new_barcode": "4607934471669"
  },
  {
    "id": "440f16c6-242c-4edd-9311-d8199a36e144",
    "old_barcode": "₮.?_№_:₮,:.?%",
    "new_barcode": "4607175485609"
  },
  {
    "id": "4bbe40aa-11d6-4962-a521-5ac3bf4022da",
    "old_barcode": "₮.?_??.№?_\"№№",
    "new_barcode": "4607006107311"
  },
  {
    "id": "59410ca4-b247-4dcd-88f7-55db3545ddd0",
    "old_barcode": "₮.?_№\"₮\",:,№?",
    "new_barcode": "4607134385810"
  },
  {
    "id": "61df1461-3da0-4a63-b1b4-11397e745ff8",
    "old_barcode": ".%-?-\",?№№№№,",
    "new_barcode": "6920238011118"
  },
  {
    "id": "67c3b636-6afd-468d-a1fd-9b9ac7394fff",
    "old_barcode": ",.:₮???%,₮:,№",
    "new_barcode": "8654000984581"
  },
  {
    "id": "6b04e30f-457c-44df-aaa2-34c8c100435d",
    "old_barcode": ",.:.?-?_₮:.,:",
    "new_barcode": "8656020745685"
  },
  {
    "id": "6ceaa6d9-c7de-4bce-97d6-8ca7327d18af",
    "old_barcode": ",.:.???,%?\"?:",
    "new_barcode": "8656000890305"
  },
  {
    "id": "71370159-35c6-4706-b5bb-86bb386eed98",
    "old_barcode": "₮.?_?₮.№--_%₮",
    "new_barcode": "4607046122794"
  },
  {
    "id": "7a05de35-f3d4-4d4e-8839-65cb97dd7db5",
    "old_barcode": ",.:.???№%.№\"№",
    "new_barcode": "8656000196131"
  },
  {
    "id": "7ab0ca6a-0d4d-42a4-80d3-3b5b8326a1df",
    "old_barcode": ",.:.???№%.,%.",
    "new_barcode": "8656000196896"
  },
  {
    "id": "7c851ed8-6e0f-48bb-a9c9-4dad640dffdc",
    "old_barcode": "₮.?_№₮_.?№%_.",
    "new_barcode": "4607147601976"
  },
  {
    "id": "7da56edc-94ea-4490-96f2-d9cdfe13e0dd",
    "old_barcode": ",.:.?-№:._№-:",
    "new_barcode": "8656021567125"
  },
  {
    "id": "7f33be28-c737-4947-909b-f8dbf772e233",
    "old_barcode": "₮.,??₮?₮№-,.\"",
    "new_barcode": "4680040412863"
  },
  {
    "id": "816a141a-4008-4007-a576-713e83693d35",
    "old_barcode": "₮.?-?%,??.\"%%",
    "new_barcode": "4602098006399"
  },
  {
    "id": "94b967e7-96ef-4140-bcee-17aea68f60e8",
    "old_barcode": ",.:.?-?%,.№₮%",
    "new_barcode": "8656020986149"
  },
  {
    "id": "98d3b712-b77a-49bd-bc7a-0f64afad56d1",
    "old_barcode": ",.:.?-?_.№?-%",
    "new_barcode": "8656020761029"
  },
  {
    "id": "9e88110c-d5c8-4530-b976-a56853729928",
    "old_barcode": ".%_:_₮,:_??%%",
    "new_barcode": "6975748570099"
  },
  {
    "id": "a0911efc-a438-4d55-8eda-1b22743fc6f1",
    "old_barcode": "₮_,??.,,:\"_,-",
    "new_barcode": "4780068853782"
  },
  {
    "id": "a6b7f9f7-11eb-49b3-9147-610380b4235a",
    "old_barcode": "₮.?_№\"₮\",:,%.",
    "new_barcode": "4607134385896"
  },
  {
    "id": "a9d517f1-2070-4973-8d8a-49a3f467ec65",
    "old_barcode": "₮,%_№№-:.-№₮.",
    "new_barcode": "4897112562146"
  },
  {
    "id": "b28144c9-c197-45c9-b04c-e525aebd157a",
    "old_barcode": "₮.?:₮.\"??._№?",
    "new_barcode": "4605463006710"
  },
  {
    "id": "b38b5d92-e502-434b-8254-12f903a39085",
    "old_barcode": "₮.,??₮?₮№\",₮.",
    "new_barcode": "4680040413846"
  },
  {
    "id": "b7a54343-a1cc-4d4f-a185-950775cf7f25",
    "old_barcode": "₮,\"\"??:,%\"?\"₮",
    "new_barcode": "4833005893034"
  },
  {
    "id": "b852ede0-660f-4e40-8b1b-503470667e0a",
    "old_barcode": ".%-?-\",?,-?№%",
    "new_barcode": "6920238082019"
  },
  {
    "id": "c386fc94-dbbd-45e5-93ae-3bf16c8242df",
    "old_barcode": ",%\".№₮₮₮,\"?\"%",
    "new_barcode": "8936144483039"
  },
  {
    "id": "c4604268-ed32-4625-a7b5-8ba30375a188",
    "old_barcode": "₮.?_№\"₮\",:%\"\"",
    "new_barcode": "4607134385933"
  },
  {
    "id": "ca0ac6ce-394b-44ce-b04b-ff6956ce9fb9",
    "old_barcode": ".%₮,,?:\"№-\"№₮",
    "new_barcode": "6948805312314"
  },
  {
    "id": "cfce9012-dd36-4250-a8cf-7bd8e9156e1c",
    "old_barcode": "₮\"№№:%.₮№?,-,",
    "new_barcode": "4311596410828"
  },
  {
    "id": "d20c5fb4-2b26-4533-988d-e8a6e1aec044",
    "old_barcode": "₮.?_№:_\"%\"№.,",
    "new_barcode": "4607157393168"
  },
  {
    "id": "d32669df-181c-46bf-af21-2f9fb045ba36",
    "old_barcode": "₮.?_?₮.№-\"%?.",
    "new_barcode": "4607046123906"
  },
  {
    "id": "d8955cbb-0da7-462c-8192-b2eb13de4d0d",
    "old_barcode": "₮.?_%\"₮₮_?_\"?",
    "new_barcode": "4607934470730"
  },
  {
    "id": "d8bd1193-f93d-4b7a-a8b2-684d490e16e7",
    "old_barcode": "₮.?_№\"₮\",:%№%",
    "new_barcode": "4607134385919"
  },
  {
    "id": "e63dff3b-34cd-4f59-abe1-33600607c885",
    "old_barcode": "₮,\"\"??:,%\"№-.",
    "new_barcode": "4833005893126"
  },
  {
    "id": "e6b81d65-31c9-44b1-9f2c-337f5df0b017",
    "old_barcode": "₮.₮??№%₮%-:.-",
    "new_barcode": "4640019492562"
  },
  {
    "id": "eb32034c-78a0-4f11-8f67-466e38603bca",
    "old_barcode": "₮.:??.-__%₮\":",
    "new_barcode": "4650062779435"
  },
  {
    "id": "eb572f5c-7ade-4ee4-9c02-0906b85c9ee4",
    "old_barcode": "₮,\"\"??:,%\"?₮№",
    "new_barcode": "4833005893041"
  },
  {
    "id": "f24dec9a-8772-4e89-803d-eec60b5fbd98",
    "old_barcode": "₮.?_№\"₮\",:%?-",
    "new_barcode": "4607134385902"
  },
  {
    "id": "fbc2456f-42b6-4da4-97f2-79f37fc2e96c",
    "old_barcode": ",.:.?-?_.№\"?-",
    "new_barcode": "8656020761302"
  },
  {
    "id": "fdcb1b85-c1d0-4a1c-8aab-51cc4e692f1a",
    "old_barcode": ",.:₮???%,₮...",
    "new_barcode": "8654000984666"
  }
]
$barcode_plan$::jsonb) AS plan(id text, old_barcode text, new_barcode text);

  IF (SELECT count(*) FROM "_mgl320_barcode_repair") <> 54
    OR (SELECT count(DISTINCT id) FROM "_mgl320_barcode_repair") <> 54
    OR (SELECT count(DISTINCT new_barcode) FROM "_mgl320_barcode_repair") <> 54
    OR EXISTS (
      SELECT 1 FROM "_mgl320_barcode_repair" plan
      WHERE plan.new_barcode !~ '^[0-9]{13}$'
        OR translate(plan.old_barcode, '№-"₮:._,%?', '1234567890') <> plan.new_barcode
        OR (SELECT sum(substr(plan.new_barcode, i, 1)::int *
          CASE WHEN i % 2 = 0 THEN 3 ELSE 1 END) FROM generate_series(1, 13) i) % 10 <> 0
    )
  THEN RAISE EXCEPTION 'MGL-320 barcode repair manifest is invalid'; END IF;

  IF EXISTS (
    SELECT 1 FROM "_mgl320_barcode_repair" plan LEFT JOIN "Product" p ON p.id = plan.id
    WHERE p.id IS NULL OR p."organizationId" IS DISTINCT FROM target_org
      OR p."deletedAt" IS NOT NULL
      OR (p.barcode IS DISTINCT FROM plan.old_barcode AND p.barcode IS DISTINCT FROM plan.new_barcode)
  ) THEN RAISE EXCEPTION 'MGL-320 barcode repair no longer matches the approved products'; END IF;

  IF EXISTS (
    SELECT 1 FROM "_mgl320_barcode_repair" plan JOIN "Product" other
      ON other."organizationId" = target_org AND other."deletedAt" IS NULL
      AND other.id <> plan.id
      AND (other.barcode = plan.new_barcode OR plan.new_barcode = ANY(other."barcodeAliases"))
  ) THEN RAISE EXCEPTION 'MGL-320 replacement barcode is already in use'; END IF;

  INSERT INTO "AuditLog" (id, action, "userAgent", meta, "createdAt")
  SELECT '8579aa32-7996-4bd4-bd6e-0c4df145675f', 'MERCHANT_CONFIGURATION_CHANGED',
    'Owner-requested MGL-320 barcode keyboard repair 2026-12-24',
    jsonb_build_object('event', 'MGL320_BARCODE_KEYBOARD_REPAIR', 'organizationId', target_org,
      'productsBefore', jsonb_agg(to_jsonb(p) ORDER BY p.id),
      'changes', jsonb_agg(to_jsonb(plan) ORDER BY p.id)), now()
  FROM "_mgl320_barcode_repair" plan JOIN "Product" p ON p.id = plan.id
  WHERE p.barcode = plan.old_barcode
  HAVING count(*) > 0;

  UPDATE "Product" p SET barcode = plan.new_barcode, "updatedAt" = now()
  FROM "_mgl320_barcode_repair" plan
  WHERE p.id = plan.id AND p."organizationId" = target_org AND p.barcode = plan.old_barcode;
  GET DIAGNOSTICS changed_count = ROW_COUNT;
  RAISE NOTICE 'MGL-320 barcode repair updated % products', changed_count;
  DROP TABLE "_mgl320_barcode_repair";
END $repair$;

