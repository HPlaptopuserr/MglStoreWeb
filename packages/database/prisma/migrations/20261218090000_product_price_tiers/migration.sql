CREATE TYPE "ProductPriceTier" AS ENUM ('A_PLUS', 'A', 'B', 'C', 'D', 'F');

ALTER TABLE "Product" ADD COLUMN "priceTier" "ProductPriceTier";
