import { businessSameOrigin } from "@/shared/server/request-origin";

const backendOrigin = "https://mgl-office-mail-dev.mglstore.chatgpt.site";
const apiPrefix = "/api/officemail/";
const upstreamCookie = "__Host-mgl-office-session";
const localCookie = "mgl-office-session";
const maxCookieSeconds = 3600;
const maxRequestBytes = 128 * 1024;
const maxResponseBytes = 1024 * 1024;

const simpleSegment = /^[a-zA-Z0-9_+=-]{1,768}$/;
const userIdSegment = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const cookieToken = /^[a-f0-9]{64}$/;

interface OfficeMailProxyConfig {
  backendUrl?: string;
  backendToken?: string;
  production: boolean;
}

interface Runtime {
  config: OfficeMailProxyConfig;
  fetcher: typeof fetch;
  sameOrigin: (request: Request) => boolean;
}

type Route = "read" | "list" | "login" | "logout" | "provision" | "send" | "update" | "remove" | "lookup" | "body";

function routeFor(request: Request, path: string[], url: URL): Route | null {
  if (!url.pathname.startsWith(apiPrefix) || path.some((part) => !simpleSegment.test(part))) return null;

  const parts = url.pathname.slice(apiPrefix.length).split("/");
  if (parts.length !== path.length) return null;
  try {
    if (parts.some((part, index) => decodeURIComponent(part) !== path[index])) return null;
  } catch {
    return null;
  }

  const target = path.join("/");
  if (request.method === "GET") {
    if (target === "admin/users/lookup") return "lookup";
    if (target === "billing") return "read";
    if (target === "mail/messages") return "list";
    if (target === "session" || target === "admin/users") return "read";
    if (path.length === 3 && path[0] === "mail" && path[1] === "messages") return "read";
  }
  if (request.method === "PATCH" && target === "admin/users") return "update";
  if (request.method === "DELETE" && path.length === 3 && path[0] === "admin" &&
      path[1] === "users" && userIdSegment.test(path[2])) return "remove";
  if (request.method === "PATCH" && path.length === 3 && path[0] === "mail" && path[1] === "messages") return "body";
  if (request.method === "POST") {
    if (["admin/users/import", "billing/check", "admin/billing"].includes(target)) return "body";
    if (target === "billing") return "provision";
    if (target === "auth/login") return "login";
    if (target === "auth/logout") return "logout";
    if (target === "mail/send") return "send";
    if (path.length === 4 && path[0] === "admin" && path[1] === "users" &&
        userIdSegment.test(path[2]) && path[3] === "provision") return "provision";
  }
  return null;
}

function backendAccess(config: OfficeMailProxyConfig) {
  const token = config.backendToken?.trim();
  if (!token || !/^[\x21-\x7e]{1,4096}$/.test(token)) return null;
  try {
    const url = new URL(config.backendUrl?.trim() || backendOrigin);
    if (url.origin !== backendOrigin || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash) return null;
    return { origin: url.origin, token };
  } catch {
    return null;
  }
}

function isSecureBrowser(url: URL, production: boolean) {
  return production || url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

function incomingCookie(header: string | null, name: string) {
  const matches = header?.split(";").map((item) => item.trim())
    .filter((item) => item.startsWith(`${name}=`));
  if (matches?.length !== 1) return null;
  const value = matches[0].slice(name.length + 1);
  return cookieToken.test(value) ? `${upstreamCookie}=${value}` : null;
}

function rewriteSessionCookie(headers: Headers, secure: boolean, route: "login" | "logout") {
  const matches = headers.getSetCookie().filter((cookie) => cookie.startsWith(`${upstreamCookie}=`));
  if (matches.length !== 1) return null;
  const [pair, ...parts] = matches[0].split(";");
  const value = pair.slice(upstreamCookie.length + 1);
  const attrs = new Map<string, string>();
  for (const item of parts) {
    const [attribute, value = ""] = item.trim().split("=", 2);
    const name = attribute.toLowerCase();
    if (attrs.has(name)) return null;
    attrs.set(name, value.toLowerCase());
  }
  const ageValue = attrs.get("max-age") ?? "";
  if (attrs.has("domain") || attrs.get("path") !== "/" || attrs.get("samesite") !== "strict" ||
      attrs.get("secure") !== "" || attrs.get("httponly") !== "" || !/^\d{1,12}$/.test(ageValue)) return null;

  const age = Math.min(Number(ageValue), maxCookieSeconds);
  if (route === "login" ? !cookieToken.test(value) || age === 0 : value !== "" || age !== 0) return null;
  const name = secure ? upstreamCookie : localCookie;
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? "; Secure" : ""}`;
}

class BodyTooLarge extends Error {}

async function readText(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLarge();
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function isJson(contentType: string | null) {
  return contentType?.split(";")[0].trim().toLowerCase() === "application/json";
}

function jsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function responseHeaders() {
  return new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
}

function errorResponse(status: number, code: string, error: string) {
  return Response.json({ code, error }, { status, headers: responseHeaders() });
}

function unavailable(route: Route) {
  return route === "send"
    ? errorResponse(503, "MAIL_SEND_UNKNOWN", "Илгээсэн эсэхийг баталгаажуулж чадсангүй.")
    : errorResponse(503, "OFFICEMAIL_UNAVAILABLE", "Оффис мэйлтэй холбогдож чадсангүй.");
}

function defaultRuntime(): Runtime {
  return {
    config: {
      backendUrl: process.env.OFFICEMAIL_BACKEND_URL,
      backendToken: process.env.OFFICEMAIL_BACKEND_TOKEN,
      production: process.env.NODE_ENV === "production",
    },
    fetcher: fetch,
    sameOrigin: businessSameOrigin,
  };
}

export async function forwardOfficeMail(request: Request, path: string[], runtime = defaultRuntime()): Promise<Response> {
  const url = new URL(request.url);
  const route = routeFor(request, path, url);
  if (!route) return errorResponse(404, "NOT_FOUND", "Хуудас олдсонгүй.");
  if (request.method !== "GET" && !runtime.sameOrigin(request)) {
    return errorResponse(403, "ORIGIN_FORBIDDEN", "Хүсэлтийн эх сурвалж буруу байна.");
  }
  const backend = backendAccess(runtime.config);
  if (!backend) return unavailable("read");

  const target = new URL(`/api/${path.map(encodeURIComponent).join("/")}`, backend.origin);
  if (url.search) {
    const keys = [...url.searchParams.keys()];
    if ((route !== "list" && route !== "lookup") || url.search.length > 16 * 1024 || new Set(keys).size !== keys.length ||
        keys.some((key) => !(route === "lookup" ? ["phone"] : ["folder", "search", "cursor"]).includes(key))) {
      return errorResponse(400, "INVALID_QUERY", "Шүүлтүүрийн утгыг шалгана уу.");
    }
    target.search = url.search;
  }

  let body: string | undefined;
  const needsBody = route === "login" || route === "update" || route === "send" || route === "body";
  // Next.js can expose an empty POST as a non-null stream in production.
  if (!needsBody && request.body) {
    try {
      if (await readText(request.body, maxRequestBytes) !== "") {
        return errorResponse(400, "INVALID_INPUT", "Энэ хүсэлтэд өгөгдөл илгээх шаардлагагүй.");
      }
    } catch (error) {
      if (error instanceof BodyTooLarge) return errorResponse(413, "BODY_TOO_LARGE", "Хүсэлтийн хэмжээ хэтэрсэн байна.");
      return errorResponse(400, "INVALID_INPUT", "Хүсэлтийн өгөгдөл буруу байна.");
    }
  }
  if (needsBody) {
    if (!isJson(request.headers.get("Content-Type"))) {
      return errorResponse(415, "INVALID_CONTENT_TYPE", "JSON өгөгдөл илгээнэ үү.");
    }
    try {
      body = await readText(request.body, maxRequestBytes);
      const payload: unknown = JSON.parse(body);
      if (!jsonObject(payload)) return errorResponse(400, "INVALID_JSON", "Хүсэлтийн өгөгдөл буруу байна.");
    } catch (error) {
      if (error instanceof BodyTooLarge) return errorResponse(413, "BODY_TOO_LARGE", "Хүсэлтийн хэмжээ хэтэрсэн байна.");
      return errorResponse(400, "INVALID_JSON", "Хүсэлтийн өгөгдөл буруу байна.");
    }
  }

  const secure = isSecureBrowser(url, runtime.config.production);
  const headers = new Headers({
    Accept: "application/json",
    Origin: backend.origin,
    "OAI-Sites-Authorization": `Bearer ${backend.token}`,
  });
  const cookie = incomingCookie(request.headers.get("Cookie"), secure ? upstreamCookie : localCookie);
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  try {
    const upstream = await runtime.fetcher(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(route === "login" || route === "update" ? 45_000 : 25_000)]),
    });
    const output = responseHeaders();
    if (upstream.ok && (route === "login" || route === "logout")) {
      const setCookie = rewriteSessionCookie(upstream.headers, secure, route);
      if (!setCookie) {
        await upstream.body?.cancel().catch(() => undefined);
        return unavailable(route);
      }
      output.set("Set-Cookie", setCookie);
    }

    const retryAfter = upstream.headers.get("Retry-After");
    if (retryAfter && /^\d{1,10}$/.test(retryAfter)) {
      output.set("Retry-After", String(Math.min(Number(retryAfter), maxCookieSeconds)));
    }
    if (upstream.status === 204) return new Response(null, { status: 204, headers: output });
    if ((upstream.status >= 300 && upstream.status < 400) || !isJson(upstream.headers.get("Content-Type"))) {
      await upstream.body?.cancel().catch(() => undefined);
      return unavailable(route);
    }

    const result: unknown = JSON.parse(await readText(upstream.body, maxResponseBytes));
    if (!jsonObject(result)) return unavailable(route);
    return Response.json(result, { status: upstream.status, headers: output });
  } catch {
    return unavailable(route);
  }
}
