export type StoreLocation = {
  lat: number;
  lng: number;
  address: string;
  publishConsent: boolean;
};
export type EditableStore = {
  id: string;
  name: string;
  number: string;
  location: StoreLocation | null;
  editToken: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function isLocation(value: unknown): value is StoreLocation {
  return (
    isRecord(value) &&
    typeof value.lat === "number" &&
    Number.isFinite(value.lat) &&
    typeof value.lng === "number" &&
    Number.isFinite(value.lng) &&
    typeof value.address === "string" &&
    typeof value.publishConsent === "boolean"
  );
}
export function isEditableStore(value: unknown): value is EditableStore {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.number === "string" &&
    typeof value.editToken === "string" &&
    (value.location === null || isLocation(value.location))
  );
}
