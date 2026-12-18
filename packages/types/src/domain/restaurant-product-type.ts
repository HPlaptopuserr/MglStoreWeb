export const RESTAURANT_PRODUCT_TYPES = [
  "RESALE",
  "PREPARED",
  "SERVICE",
] as const;
export type RestaurantProductType = (typeof RESTAURANT_PRODUCT_TYPES)[number];
export const RESTAURANT_PRODUCT_TYPE_LABELS: Record<
  RestaurantProductType,
  string
> = {
  RESALE: "Шууд борлуулах бараа",
  PREPARED: "Орцоор бэлтгэдэг бүтээгдэхүүн",
  SERVICE: "Үйлчилгээ / нэмэлт төлбөр",
};
export function isRestaurantProductType(
  value: unknown,
): value is RestaurantProductType {
  return RESTAURANT_PRODUCT_TYPES.some((type) => type === value);
}
