import { parseSupplyMonth, type SupplyMonthResponse } from "@mgl/types";
import { API, authFetch } from "@/lib/api";
import { supplyDraftData, type MaterialDraft } from "./supply-draft";

export function supplyMonthEndpoint(organizationId: string, month: string) {
  return `${API}/restaurant/supply-month?${new URLSearchParams({ organizationId, month })}`;
}

export async function readSupplyResponse<T>(response: Response): Promise<T> {
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      data &&
        typeof data === "object" &&
        "message" in data &&
        typeof data.message === "string"
        ? data.message
        : "Хангамжийн мэдээлэл авч чадсангүй",
    );
  return data as T;
}

// Append to the latest month through the same versioned save as the stock sheet.
export async function createRecipeMaterial(
  organizationId: string,
  month: string,
  draft: MaterialDraft,
) {
  const endpoint = supplyMonthEndpoint(organizationId, month);
  const current = await authFetch(endpoint, { cache: "no-store" }).then(
    readSupplyResponse<SupplyMonthResponse>,
  );
  const parsed = parseSupplyMonth(month, {
    ...current.data,
    materials: [
      ...current.data.materials,
      ...supplyDraftData([draft]).materials,
    ],
  });
  if (!parsed.ok) throw new Error(parsed.message);
  const saved = await authFetch(endpoint, {
    method: "PUT",
    body: JSON.stringify({
      expectedVersion: current.version,
      data: parsed.value,
    }),
  }).then(readSupplyResponse<SupplyMonthResponse>);
  const material = saved.data.materials.find((item) => item.id === draft.id);
  if (!material) throw new Error("Түүхий эдийн бүртгэл олдсонгүй.");
  return { material, saved };
}
