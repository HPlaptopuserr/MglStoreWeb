import assert from "node:assert/strict";
import { test } from "node:test";
import { isBusinessRequestOrigin } from "@/shared/server/request-origin";
import { forwardOfficeMail } from "./proxy";

const backend = "https://mgl-office-mail-dev.mglstore.chatgpt.site";
const productionOrigin = "https://mglbusiness.mn";
const localOrigin = "http://localhost:3005";
const workerToken = "fixture-worker-token";
const sessionToken = "a".repeat(64);
const cookieName = "__Host-mgl-office-session";
const cookie = `${cookieName}=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400`;

function mockRuntime(
  fetcher: typeof fetch,
  production = true,
  overrides: { backendToken?: string; backendUrl?: string } = {},
) {
  return {
    config: { production, backendToken: workerToken, ...overrides },
    fetcher,
    sameOrigin: (request: Request) => isBusinessRequestOrigin(request, { production }),
  };
}

function noBackend() {
  return mockRuntime(async () => assert.fail("This request must not reach the backend"));
}

function request(path: string, init?: RequestInit, origin = productionOrigin) {
  return new Request(`${origin}/api/officemail/${path}`, init);
}

function mutation(method: string, body?: string, origin = productionOrigin): RequestInit {
  return { method, body, headers: { Origin: origin, "Content-Type": "application/json" } };
}

async function assertCode(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal((await response.json()).code, code);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
}

test("only concrete Office Mail paths and methods are allowed", async () => {
  const blocked = [
    ["auth/login", ["auth", "login"], "GET"],
    ["auth/bootstrap", ["auth", "bootstrap"], "POST"],
    ["admin/users", ["admin", "users"], "POST"],
    ["admin/users", ["admin", "users"], "DELETE"],
    ["admin/users/unknown/provision", ["admin", "users", "unknown", "provision"], "POST"],
    ["mail/messages/a%2fb", ["mail", "messages", "a/b"], "GET"],
    ["mail/messages/a.b", ["mail", "messages", "a.b"], "GET"],
    ["mail/messages/%252f", ["mail", "messages", "%2f"], "GET"],
    ["mail/messages/a", ["mail", "messages", "b"], "GET"],
  ] as const;
  for (const [path, params, method] of blocked) {
    const result = await forwardOfficeMail(request(path, mutation(method)), [...params], noBackend());
    await assertCode(result, 404, "NOT_FOUND");
  }
});

test("Business origin policy rejects spoofed forwarded hosts before contacting the backend", async () => {
  for (const origin of [undefined, "null", "https://evil.example"]) {
    const supplied = request("auth/login", {
      method: "POST",
      headers: {
        ...(origin ? { Origin: origin } : {}),
        "X-Forwarded-Host": "mglbusiness.mn",
        "X-Forwarded-Proto": "https",
      },
    }, "http://0.0.0.0:10000");
    await assertCode(await forwardOfficeMail(supplied, ["auth", "login"], noBackend()), 403, "ORIGIN_FORBIDDEN");
  }
});

test("removal forwards only a same-origin, bodyless DELETE for one user", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const parts = ["admin", "users", id];
  const path = parts.join("/");
  const response = await forwardOfficeMail(request(path, mutation("DELETE")), parts, mockRuntime(async (url, init) => {
    assert.equal(String(url), `${backend}/api/${path}`);
    assert.equal(init?.method, "DELETE");
    assert.equal(init?.body, undefined);
    return new Response(null, { status: 204 });
  }));
  assert.equal(response.status, 204);
  await assertCode(await forwardOfficeMail(request(path, mutation("DELETE", "{}")), parts, noBackend()), 400, "INVALID_INPUT");
  await assertCode(await forwardOfficeMail(request(path, mutation("DELETE", undefined, "https://other.example")), parts, noBackend()), 403, "ORIGIN_FORBIDDEN");
  await assertCode(await forwardOfficeMail(request("admin/users/lookup", mutation("DELETE")), ["admin", "users", "lookup"], noBackend()), 404, "NOT_FOUND");
});

test("list requests forward only fixed headers and the dedicated Office Mail cookie", async () => {
  const input = request("mail/messages?folder=inbox&search=hello%20world", {
    headers: {
      Authorization: "Bearer untrusted-client",
      "OAI-Sites-Authorization": "Bearer untrusted-client",
      Cookie: `business-session=irrelevant; ${cookieName}=${sessionToken}; extra=irrelevant`,
      "X-Forwarded-Host": "evil.example",
    },
  });
  const response = await forwardOfficeMail(input, ["mail", "messages"], mockRuntime(async (url, init) => {
    assert.equal(String(url), `${backend}/api/mail/messages?folder=inbox&search=hello%20world`);
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.cache, "no-store");
    assert.deepEqual(Object.fromEntries(new Headers(init?.headers)), {
      accept: "application/json",
      cookie: `${cookieName}=${sessionToken}`,
      origin: backend,
      "oai-sites-authorization": `Bearer ${workerToken}`,
    });
    return Response.json({ messages: [], nextCursor: null }, {
      headers: { "Set-Cookie": "other=secret; Path=/", "X-Internal": "secret" },
    });
  }));
  assert.deepEqual(await response.json(), { messages: [], nextCursor: null });
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.equal(response.headers.get("X-Internal"), null);
});

test("invalid or missing backend configuration fails closed", async () => {
  for (const config of [
    { backendToken: undefined },
    { backendToken: "contains spaces" },
    { backendUrl: `${backend}.evil.example` },
    { backendUrl: `${backend}/other` },
    { backendUrl: backend.replace("https:", "http:") },
  ]) {
    const result = await forwardOfficeMail(request("session"), ["session"], mockRuntime(
      async () => assert.fail("Invalid setup made a network request"), true, config,
    ));
    await assertCode(result, 503, "OFFICEMAIL_UNAVAILABLE");
  }
});

test("production preserves a bounded host-only cookie over Render's internal HTTP URL", async () => {
  const body = JSON.stringify({ phone: "99123456", password: "test-fixture-password" });
  const input = request("auth/login", mutation("POST", body), "http://0.0.0.0:10000");
  const response = await forwardOfficeMail(input, ["auth", "login"], mockRuntime(async (url, init) => {
    assert.equal(String(url), `${backend}/api/auth/login`);
    assert.equal(init?.body, body);
    const headers = new Headers({ "Set-Cookie": cookie });
    headers.append("Set-Cookie", "other=secret; Path=/");
    return Response.json({ user: { id: "fixture" }, mailConfigured: true, mailReady: false }, { headers });
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers.getSetCookie(), [
    `${cookieName}=${sessionToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600; Secure`,
  ]);
  assert.ok(!(await response.text()).includes(workerToken));

  for (const invalidCookie of [undefined, `${cookie}; Domain=mglbusiness.mn`, cookie.replace("Path=/", "Path=/api")]) {
    const invalid = await forwardOfficeMail(request("auth/login", mutation("POST", "{}")), ["auth", "login"],
      mockRuntime(async () => Response.json({ user: {} }, {
        headers: invalidCookie ? { "Set-Cookie": invalidCookie } : {},
      })));
    assert.equal(invalid.headers.get("Set-Cookie"), null);
    await assertCode(invalid, 503, "OFFICEMAIL_UNAVAILABLE");
  }
});

test("logout accepts the empty POST stream exposed by Next.js and expires the production cookie", async () => {
  const input = request("auth/logout", mutation("POST", ""));
  assert.notEqual(input.body, null);
  const response = await forwardOfficeMail(input, ["auth", "logout"], mockRuntime(async (_url, init) => {
    assert.equal(init?.body, undefined);
    return new Response(null, {
      status: 204,
      headers: { "Set-Cookie": `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` },
    });
  }));
  assert.equal(response.status, 204);
  assert.match(response.headers.get("Set-Cookie") ?? "", /Max-Age=0; Secure/);
  await assertCode(await forwardOfficeMail(request("auth/logout", mutation("POST", "{}")),
    ["auth", "logout"], noBackend()), 400, "INVALID_INPUT");
});

test("loopback translates the cookie alias in both directions and preserves logout 204", async () => {
  const input = request("auth/logout", {
    method: "POST",
    headers: { Origin: localOrigin, Cookie: `mgl-office-session=${sessionToken}; other=secret` },
  }, localOrigin);
  const response = await forwardOfficeMail(input, ["auth", "logout"], mockRuntime(async (_url, init) => {
    assert.equal(new Headers(init?.headers).get("Cookie"), `${cookieName}=${sessionToken}`);
    return new Response(null, {
      status: 204,
      headers: { "Set-Cookie": `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` },
    });
  }, false));
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("Set-Cookie"), "mgl-office-session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
});

test("rejects unsafe request bodies and duplicate or unknown query keys", async () => {
  const parts = ["mail", "send"];
  const malformed = await forwardOfficeMail(request("mail/send", mutation("POST", "[]")), parts, noBackend());
  await assertCode(malformed, 400, "INVALID_JSON");
  const tooLarge = await forwardOfficeMail(
    request("mail/send", mutation("POST", JSON.stringify({ body: "x".repeat(128 * 1024) }))), parts, noBackend(),
  );
  await assertCode(tooLarge, 413, "BODY_TOO_LARGE");
  for (const query of ["folder=sent&folder=inbox", "backend=https://evil.example"]) {
    const invalid = await forwardOfficeMail(request(`mail/messages?${query}`), ["mail", "messages"], noBackend());
    await assertCode(invalid, 400, "INVALID_QUERY");
  }
});

test("upstream redirects and oversized bodies fail closed; typed errors keep retry metadata", async () => {
  const redirect = await forwardOfficeMail(request("session"), ["session"], mockRuntime(async (_url, init) => {
    assert.equal(init?.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://evil.example" } });
  }));
  assert.equal(redirect.headers.get("Location"), null);
  await assertCode(redirect, 503, "OFFICEMAIL_UNAVAILABLE");
  const oversized = await forwardOfficeMail(request("session"), ["session"], mockRuntime(
    async () => Response.json({ body: "x".repeat(1024 * 1024) }),
  ));
  await assertCode(oversized, 503, "OFFICEMAIL_UNAVAILABLE");
  const throttled = await forwardOfficeMail(request("session"), ["session"], mockRuntime(
    async () => Response.json({ code: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": "60" } }),
  ));
  assert.equal(throttled.headers.get("Retry-After"), "60");
  await assertCode(throttled, 429, "RATE_LIMITED");
});

test("send is attempted once when its upstream response is uncertain", async () => {
  let count = 0;
  const result = await forwardOfficeMail(request("mail/send", mutation("POST", "{}")), ["mail", "send"], mockRuntime(
    async () => {
      count++;
      throw new Error("private connection detail");
    },
  ));
  await assertCode(result, 503, "MAIL_SEND_UNKNOWN");
  assert.equal(count, 1);
});

test("directory and billing expose only explicit server routes and queries", async () => {
 const response = await forwardOfficeMail(request("admin/users/lookup?phone=99112233"), ["admin","users","lookup"], mockRuntime(async (url) => {
  assert.equal(String(url), `${backend}/api/admin/users/lookup?phone=99112233`);
  return Response.json({user:{name:"Test",phone:"99112233"}});
 }));
 assert.equal(response.status,200);
 await assertCode(await forwardOfficeMail(request("admin/users/lookup?search=9911"),["admin","users","lookup"],noBackend()),400,"INVALID_QUERY");
 await assertCode(await forwardOfficeMail(request("billing?userId=other"),["billing"],noBackend()),400,"INVALID_QUERY");
 await assertCode(await forwardOfficeMail(request("billing/check",mutation("POST",'{}',"https://evil.example")),["billing","check"],noBackend()),403,"ORIGIN_FORBIDDEN");
});
