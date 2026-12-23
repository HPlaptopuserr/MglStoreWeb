import { NextResponse } from "next/server";
import { WORKFORCE_SESSION_COOKIE } from "@/shared/server/session-cookies";
import { officeRuntime, type OfficeRuntime } from "../runtime";
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export const officeJson = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
function setSession(response: NextResponse, token: string, maxAge = 86400) {
  response.cookies.set(WORKFORCE_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge,
  });
  return response;
}
export async function handleOfficeSession(
  request: Request,
  runtime: OfficeRuntime = officeRuntime,
) {
  if (request.method !== "GET" && !runtime.sameOrigin(request))
    return officeJson({ message: "Хүсэлтийн эх сурвалж буруу." }, 403);
  if (request.method === "DELETE")
    return setSession(officeJson({ ok: true }), "", 0);
  try {
    let token = await runtime.token();
    if (request.method !== "GET") {
      const body: unknown = await request.json().catch(() => null);
      if (!object(body)) return officeJson({ message: "Мэдээлэл буруу." }, 400);
      let url: string;
      let payload: Record<string, string>;
      if (request.method === "POST") {
        if (
          typeof body.email !== "string" ||
          typeof body.password !== "string" ||
          !body.email ||
          !body.password ||
          body.email.length > 254 ||
          body.password.length > 1024
        )
          return officeJson({ message: "Нэвтрэх мэдээллээ шалгана уу." }, 400);
        url = "/auth/login";
        payload = { email: body.email, password: body.password };
      } else if (request.method === "PATCH") {
        if (!token) return officeJson({ message: "Нэвтэрнэ үү." }, 401);
        if (
          typeof body.organizationId !== "string" ||
          !/^[a-zA-Z0-9-]{1,100}$/.test(body.organizationId)
        )
          return officeJson({ message: "Байгууллага сонгоно уу." }, 400);
        // Check office eligibility before replacing the shared session.
        const current = await runtime.fetcher(
          `${runtime.apiBase}/api/office/session`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
            signal: AbortSignal.timeout(15000),
          },
        );
        const session: unknown = await current.json();
        if (!current.ok) return officeJson(session, current.status);
        if (
          !object(session) ||
          !Array.isArray(session.organizations) ||
          !session.organizations.some(
            (org: unknown) => object(org) && org.id === body.organizationId,
          )
        )
          return officeJson(
            { message: "Энэ байгууллагад хандах эрхгүй байна." },
            403,
          );
        url = "/auth/vendor/switch-organization";
        payload = { organizationId: body.organizationId };
      } else return officeJson({ message: "Хүсэлт буруу." }, 405);
      const auth = await runtime.fetcher(`${runtime.apiBase}${url}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const result: unknown = await auth.json();
      if (!auth.ok || !object(result) || typeof result.accessToken !== "string")
        return officeJson(
          {
            message:
              object(result) && typeof result.message === "string"
                ? result.message
                : "Нэвтэрч чадсангүй.",
          },
          auth.ok ? 401 : auth.status,
        );
      token = result.accessToken;
    }
    if (!token) return officeJson({ message: "Нэвтэрнэ үү." }, 401);
    const upstream = await runtime.fetcher(
      `${runtime.apiBase}/api/office/session`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      },
    );
    const result: unknown = await upstream.json();
    const response = officeJson(result, upstream.status);
    return upstream.ok && request.method !== "GET"
      ? setSession(response, token)
      : response;
  } catch {
    return officeJson(
      { message: "Сервертэй холбогдож чадсангүй. Дахин оролдоно уу." },
      503,
    );
  }
}
