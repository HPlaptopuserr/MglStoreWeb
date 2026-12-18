CREATE TYPE "RestaurantProductType" AS ENUM ('RESALE', 'PREPARED', 'SERVICE');
ALTER TABLE "Product" ADD COLUMN "restaurantProductType" "RestaurantProductType";

-- Existing recipes establish preparation explicitly. Other organizations' unclassified
-- products remain unclassified until their owner chooses how stock is tracked.
UPDATE "Product" p SET "restaurantProductType" = 'PREPARED'
WHERE EXISTS (SELECT 1 FROM "ProductRecipe" r WHERE r."productId" = p.id);

-- Cheers Lounge: reviewed against the live catalog and requested by its operator.
-- Only classify records; retain every product, sale, receipt and recipe snapshot.
UPDATE "Product" SET "restaurantProductType" = CASE
  WHEN id IN ('1cc7b4c3-c19c-4929-8801-1aacd30ad86f', '4654cb3a-5fb7-4594-95c2-be605efcbdc1', 'fb2eb27a-c879-4107-8293-d4f94261d567', 'b6594846-ed78-4d41-bc0b-7c1438f9c458') THEN 'SERVICE'::"RestaurantProductType"
  WHEN id IN ('d89b2743-2bf4-4620-8310-2cc2a9e91c05', '915dac67-c19f-40dd-bc47-72526af897bf', 'b65803ee-424d-4fa3-82dc-933c50332429', '7eba8fc9-5b1e-4752-9cd1-ec8d339fb01a') THEN 'RESALE'::"RestaurantProductType"
  WHEN "menuCategory" = 'CUSTOM_A6A930B9F3507076' THEN 'RESALE'::"RestaurantProductType"
  WHEN "menuCategory" = 'DESSERT' AND id <> 'a4540171-cdb8-47f8-9de1-18c0bf24533b' THEN 'RESALE'::"RestaurantProductType"
  WHEN "menuCategory" IN ('COFFEE', 'COLD_DRINK', 'LIGHT_MEAL', 'CUSTOM_582B4E1F9BB089F7', 'DESSERT') THEN 'PREPARED'::"RestaurantProductType"
  ELSE "restaurantProductType"
END
WHERE "organizationId" = 'c62a1071-9f21-4576-a0c8-1450bd7095d5'
  AND "deletedAt" IS NULL AND "restaurantProductType" IS NULL
  AND id <> '013706b3-7f68-4fe5-b535-8ac5a960dd29';
