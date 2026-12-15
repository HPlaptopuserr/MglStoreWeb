import { normalizePhoneNumber } from "../../utils/phone-number";

export const STORE_REGISTRATION_SLUG = "ii8jbLVL";
export const STORE_FIELDS = {
  name: "5f19c1e9-78c5-404a-b80c-3c93aaee3cc8",
  phone: "1a27f382-05c8-4839-9835-8234076ab817",
  number: "b0f44a67-ac30-4a6c-992b-934ea628a026",
} as const;

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export type StoreLocation = {
  lat: number;
  lng: number;
  address: string;
  publishConsent: boolean;
};

export function parseStoreLocation(value: unknown): StoreLocation | null {
  if (!record(value)) return null;
  const { lat, lng, address, publishConsent } = value;
  if (
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    lat < 41.5 ||
    lat > 52.2 ||
    typeof lng !== "number" ||
    !Number.isFinite(lng) ||
    lng < 87.5 ||
    lng > 120 ||
    typeof address !== "string" ||
    !address.trim() ||
    address.trim().length > 500 ||
    typeof publishConsent !== "boolean"
  )
    return null;
  return { lat, lng, address: address.trim(), publishConsent };
}

export function registrationPhone(data: unknown) {
  if (!record(data)) return null;
  const phone = data[STORE_FIELDS.phone];
  return typeof phone === "string" ? normalizePhoneNumber(phone) : null;
}

export function storeSummary(id: string, data: unknown) {
  if (!record(data)) return null;
  const nameValue = data[STORE_FIELDS.name];
  const numberValue = data[STORE_FIELDS.number];
  const name = typeof nameValue === "string" ? nameValue.trim() : "";
  const number = typeof numberValue === "string" ? numberValue.trim() : "";
  if (!name && !number) return null;
  return {
    id,
    name: name || number,
    number,
    location: parseStoreLocation(data.storeLocation),
  };
}

export function withoutUnverifiedLocation(data: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(data).filter(([key]) => key !== "storeLocation"),
  );
}
