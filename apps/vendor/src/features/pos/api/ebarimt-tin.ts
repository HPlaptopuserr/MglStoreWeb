import type { RegisterConfig } from "../types/pos.types";

export type EbarimtTinLookupResult = {
  regNo: string;
  tin: string;
  name?: string | null;
};

export class EbarimtTinLookupUnavailableError extends Error {}
export class EbarimtTinNotFoundError extends Error {}

export const EBARIMT_TIN_LOOKUP_UNAVAILABLE_MESSAGE =
  "Улсын бүртгэлийн мэдээллийг eBarimt-ээс авч чадсангүй.";

const INFO_API = "https://api.ebarimt.mn/api/info/check";
const DEFAULT_LOCAL_BRIDGE_URL = "http://127.0.0.1:7420";
const BRIDGE_TIMEOUT_MS = 3_500;
const HTTPS_TIMEOUT_MS = 6_000;

export function ebarimtTinUrl(regNo: string) {
  return `${INFO_API}/getTinInfo?regNo=${encodeURIComponent(regNo)}`;
}

function validTin(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const tin = String(value).trim();
  return /^\d{11,14}$/.test(tin) ? tin : null;
}

function tinFromResponse(value: unknown): string | null {
  if (!value || typeof value !== "object" || !("status" in value) ||
      value.status !== 200 || !("data" in value)) return null;
  return validTin(value.data);
}

/** A cashier can paste the official response when the browser cannot read it. */
export function parsePastedEbarimtTin(text: string): string | null {
  const tin = validTin(text);
  if (tin) return tin;
  try {
    return tinFromResponse(JSON.parse(text));
  } catch {
    return null;
  }
}

function getTinLookupBridgeUrls(register?: RegisterConfig | null) {
  let stored = "";
  try {
    stored = localStorage.getItem("mgl_ebarimt_tin_bridge_url") ||
      localStorage.getItem("mgl_pos_bridge_url") || "";
  } catch {
    // A browser with storage disabled can still use the configured bridge.
  }
  const urls = [register?.terminalBridgeUrl, stored, DEFAULT_LOCAL_BRIDGE_URL];
  return new Set(urls.map(url => url?.trim().replace(/\/+$/, "")).filter(Boolean));
}

async function lookupFromBridge(
  regNo: string,
  register?: RegisterConfig | null,
): Promise<EbarimtTinLookupResult | null> {
  for (const bridgeUrl of getTinLookupBridgeUrls(register)) {
    let response: Response;
    let payload: Partial<EbarimtTinLookupResult> & { message?: string };
    try {
      response = await fetch(`${bridgeUrl}/ebarimt/tin?regNo=${regNo}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS),
      });
      if (response.status >= 500) continue;
      payload = await response.json();
    } catch {
      // A disconnected bridge or an older installation without this endpoint.
      continue;
    }

    if (!payload || typeof payload !== "object") continue;
    if (!response.ok) {
      if (response.status === 404 && !payload.message) continue;
      throw new Error(payload.message || "Байгууллагын мэдээлэл олдсонгүй.");
    }

    const tin = validTin(payload.tin);
    if (!tin || (payload.regNo && String(payload.regNo) !== regNo)) {
      throw new Error("Кассын лавлагааны мэдээлэл зөрүүтэй байна. Регистрээ шалгана уу.");
    }
    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    return { regNo, tin, name: name || null };
  }
  return null;
}

type InfoResponse = { status?: number; msg?: string; data?: unknown };

async function fetchInfo(url: string, signal: AbortSignal): Promise<InfoResponse> {
  let response: Response;
  let payload: InfoResponse;
  try {
    response = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal,
    });
    payload = await response.json();
  } catch {
    throw new EbarimtTinLookupUnavailableError("eBarimt-ийн лавлагааг автоматаар уншиж чадсангүй.");
  }

  if (response.status === 404 || (typeof payload?.msg === "string" && payload.msg.includes("олдсонгүй"))) {
    throw new EbarimtTinNotFoundError("Байгууллагын мэдээлэл олдсонгүй. Регистрээ шалгана уу.");
  }
  if (!response.ok || payload?.status !== 200) {
    throw new EbarimtTinLookupUnavailableError("eBarimt-ийн лавлагаа түр боломжгүй байна.");
  }
  return payload;
}

export async function fetchEbarimtCompany(regNo: string, signal: AbortSignal): Promise<EbarimtTinLookupResult> {
  const tin = tinFromResponse(await fetchInfo(ebarimtTinUrl(regNo), signal));
  if (!tin) throw new EbarimtTinLookupUnavailableError("eBarimt-аас ТТД дутуу ирлээ.");

  const { data } = await fetchInfo(`${INFO_API}/getInfo?tin=${tin}`, signal);
  if (data && typeof data === "object" && "found" in data && data.found === false) {
    throw new EbarimtTinNotFoundError("Татвар төлөгчийн мэдээлэл олдсонгүй.");
  }
  const name = data && typeof data === "object" && "name" in data && typeof data.name === "string"
    ? data.name.trim() : "";
  if (!name) throw new EbarimtTinLookupUnavailableError("eBarimt-аас байгууллагын нэр дутуу ирлээ.");
  return { regNo, tin, name };
}

async function lookupViaVendor(regNo: string): Promise<EbarimtTinLookupResult> {
  let response: Response;
  let payload: Partial<EbarimtTinLookupResult> & { message?: string };
  try {
    response = await fetch(`/api/ebarimt/tin?regNo=${regNo}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(11_000),
    });
    payload = await response.json();
  } catch {
    throw new EbarimtTinLookupUnavailableError(EBARIMT_TIN_LOOKUP_UNAVAILABLE_MESSAGE);
  }
  if (response.status === 404 && payload?.message) {
    throw new EbarimtTinNotFoundError(payload.message);
  }
  const tin = validTin(payload?.tin);
  const name = typeof payload?.name === "string" ? payload.name.trim() : "";
  if (!response.ok || !tin || !name || payload.regNo !== regNo) {
    throw new EbarimtTinLookupUnavailableError(EBARIMT_TIN_LOOKUP_UNAVAILABLE_MESSAGE);
  }
  return { regNo, tin, name };
}

export async function lookupEbarimtTin(
  regNo: string,
  register?: RegisterConfig | null,
): Promise<EbarimtTinLookupResult> {
  const normalized = regNo.trim();
  if (!/^\d{7}$/.test(normalized)) throw new Error("Байгууллагын регистр 7 оронтой байна.");
  if (typeof window === "undefined") {
    throw new EbarimtTinLookupUnavailableError("Байгууллагын мэдээллийг хөтчөөс шалгана уу.");
  }

  const local = await lookupFromBridge(normalized, register);
  if (local) return local;

  try {
    return await fetchEbarimtCompany(normalized, AbortSignal.timeout(HTTPS_TIMEOUT_MS));
  } catch (error: unknown) {
    // eBarimt can serve a valid response that the browser cannot read due to CORS.
    if (!(error instanceof EbarimtTinLookupUnavailableError)) throw error;
    return lookupViaVendor(normalized);
  }
}
