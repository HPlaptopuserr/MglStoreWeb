export const RESTAURANT_DELIVERY_ADDRESS_MAX_LENGTH = 500;

export type RestaurantQrFulfillment =
  | { orderMode: "DINE_IN"; deliveryAddress: null }
  | { orderMode: "DELIVERY"; deliveryAddress: string };

export type RestaurantQrOrderMode = RestaurantQrFulfillment["orderMode"];

/** Invoices created before delivery was introduced are dine-in orders. */
export function parseRestaurantQrFulfillment(
  mode: unknown,
  address: unknown,
): RestaurantQrFulfillment | null {
  if (mode === undefined || mode === "DINE_IN") {
    return { orderMode: "DINE_IN", deliveryAddress: null };
  }
  if (mode !== "DELIVERY" || typeof address !== "string") return null;
  const deliveryAddress = address.trim();
  if (
    !deliveryAddress ||
    deliveryAddress.length > RESTAURANT_DELIVERY_ADDRESS_MAX_LENGTH
  ) {
    return null;
  }
  return { orderMode: "DELIVERY", deliveryAddress };
}
