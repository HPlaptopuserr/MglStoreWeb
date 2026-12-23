import assert from "node:assert/strict";
import test from "node:test";
import { forwardOffice } from "./proxy";
import { handleOfficeSession } from "./session";
import type { OfficeRuntime } from "../runtime";
const base = "https://api.example";
const origin = "http://localhost:3005";
function session(role = "STAFF", selected = "orgA") {
  return {
    user: { id: "actor", name: "Actor" },
    organizationId: selected,
    organizations: ["orgA", "orgB"].map((id) => ({
      id,
      name: id,
      role,
      canUseTasks: true,
      canManageTasks: role !== "STAFF",
      canViewFinance: role === "OWNER",
      canOpenAttendance: false,
    })),
  };
}
function runtime(
  fetcher: typeof fetch,
  token: string | undefined = "secret",
): OfficeRuntime {
  return {
    apiBase: base,
    fetcher,
    token: async () => token,
    sameOrigin: (req) => req.headers.get("origin") === origin,
  };
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
function request(path: string, method = "GET", body?: unknown, site = origin) {
  return new Request(`${origin}/api/office/${path}?organizationId=orgA`, {
    method,
    headers: { Origin: site, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
test("office proxy rejects unknown paths, methods, CSRF and missing sessions before upstream", async () => {
  const noFetch = runtime(async () => assert.fail("must not fetch"));
  for (const [path, method] of [
    ["admin/users", "GET"],
    ["tasks/t/delete", "DELETE"],
    ["tasks/t/status", "POST"],
    ["../auth", "GET"],
  ]) {
    assert.equal(
      (await forwardOffice(request(path, method), path.split("/"), noFetch))
        .status,
      404,
    );
  }
  assert.equal(
    (
      await forwardOffice(
        request("tasks", "POST", {}, "https://evil.example"),
        ["tasks"],
        noFetch,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await forwardOffice(request("tasks"), ["tasks"], {
        ...noFetch,
        token: async () => undefined,
      })
    ).status,
    401,
  );
});
test("staff scope is forced assigned and manager and finance operations stay denied", async () => {
  const seen: string[] = [];
  const rt = runtime(async (url, init) => {
    seen.push(String(url));
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer secret",
    );
    if (String(url).endsWith("/office/session")) return json(session());
    assert.equal(
      String(url),
      `${base}/api/office/tasks?organizationId=orgA&scope=assigned`,
    );
    return json([]);
  });
  const req = new Request(
    `${origin}/api/office/tasks?organizationId=orgA&scope=all`,
  );
  const result = await forwardOffice(req, ["tasks"], rt);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  for (const [path, method] of [
    ["members", "GET"],
    ["tasks", "POST"],
    ["tasks/task/approve", "PATCH"],
    ["finance/2026", "GET"],
  ]) {
    assert.equal(
      (
        await forwardOffice(
          request(path, method, method === "GET" ? undefined : {}),
          path.split("/"),
          rt,
        )
      ).status,
      403,
    );
  }
  assert.equal(
    seen.filter((url) => !url.endsWith("/office/session")).length,
    1,
  );
});
test("task-ID cross-company lookup fails before mutation even for multi-company owner", async () => {
  const calls: string[] = [];
  const rt = runtime(async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith("/office/session")) return json(session("OWNER"));
    assert.equal(init?.method, undefined);
    assert.equal(
      String(url),
      `${base}/api/office/tasks/taskB?organizationId=orgA&scope=all`,
    );
    return json({ message: "not in selected company" }, 404);
  });
  assert.equal(
    (
      await forwardOffice(
        request("tasks/taskB/status", "PATCH", { status: "IN_PROGRESS" }),
        ["tasks", "taskB", "status"],
        rt,
      )
    ).status,
    404,
  );
  assert.equal(calls.length, 2);
});
test("finance rejects ADMIN and requires OWNER selected token organization", async () => {
  for (const value of [session("ADMIN"), session("OWNER", "orgB")]) {
    const rt = runtime(async (url) => {
      assert.equal(String(url), `${base}/api/office/session`);
      return json(value);
    });
    assert.equal(
      (await forwardOffice(request("finance/2026"), ["finance", "2026"], rt))
        .status,
      403,
    );
  }
  const rt = runtime(async (url) =>
    String(url).endsWith("/office/session")
      ? json(session("OWNER"))
      : (assert.equal(
          String(url),
          `${base}/api/business/organizations/orgA/owner-finance/2026?date=2026-12-23`,
        ),
        json({ annual: {} })),
  );
  assert.equal(
    (
      await forwardOffice(
        new Request(
          `${origin}/api/office/finance/2026?organizationId=orgA&date=2026-12-23`,
        ),
        ["finance", "2026"],
        rt,
      )
    ).status,
    200,
  );
});
test("successful mutation returns fresh sanitized Office payload, never raw legacy contacts", async () => {
  let lookups = 0;
  const rt = runtime(async (url, init) => {
    if (String(url).endsWith("/office/session")) return json(session());
    if (String(url).includes("/api/office/tasks/")) {
      lookups++;
      return json({ id: "task", assignees: [{ userId: "actor" }] });
    }
    assert.equal(init?.method, "PATCH");
    return json({
      id: "task",
      assignees: [{ phone: "private-phone", userId: "peer" }],
    });
  });
  const result = await forwardOffice(
    request("tasks/task/status", "PATCH", { status: "IN_PROGRESS" }),
    ["tasks", "task", "status"],
    rt,
  );
  assert.equal(result.status, 200);
  assert.equal(lookups, 2);
  assert.equal((await result.text()).includes("private-phone"), false);
});
test("revoked session cannot reach task or image forwarding", async () => {
  const rt = runtime(async (url) => {
    assert.equal(String(url), `${base}/api/office/session`);
    return json({ message: "revoked" }, 403);
  });
  assert.equal(
    (
      await forwardOffice(
        request("evidence/test.jpg"),
        ["evidence", "test.jpg"],
        rt,
      )
    ).status,
    403,
  );
});
test("office login and organization switch reuse auth credentials, cookie and never expose accessToken", async () => {
  const calls: string[] = [];
  const rt = runtime(async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith("/auth/login")) {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        email: "user@example.test",
        password: "password",
      });
      return json({ accessToken: "new-token" });
    }
    if (String(url).endsWith("/auth/vendor/switch-organization")) {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        organizationId: "orgB",
      });
      return json({ accessToken: "switched-token" });
    }
    return json(
      session(
        "OWNER",
        new Headers(init?.headers).get("authorization") ===
          "Bearer switched-token"
          ? "orgB"
          : "orgA",
      ),
    );
  });
  const login = await handleOfficeSession(
    new Request(`${origin}/api/office-session`, {
      method: "POST",
      headers: { Origin: origin },
      body: JSON.stringify({
        email: "user@example.test",
        password: "password",
      }),
    }),
    rt,
  );
  assert.equal(login.status, 200);
  assert.match(
    login.headers.get("set-cookie") ?? "",
    /mgl_workforce_session=new-token/,
  );
  assert.match(login.headers.get("set-cookie") ?? "", /HttpOnly/i);
  assert.equal((await login.text()).includes("new-token"), false);
  const switched = await handleOfficeSession(
    new Request(`${origin}/api/office-session`, {
      method: "PATCH",
      headers: { Origin: origin },
      body: JSON.stringify({ organizationId: "orgB" }),
    }),
    rt,
  );
  assert.equal(switched.status, 200);
  assert.match(
    switched.headers.get("set-cookie") ?? "",
    /mgl_workforce_session=switched-token/,
  );
  assert.equal((await switched.json()).organizationId, "orgB");
  assert.ok(
    calls.some((url) => url.endsWith("/auth/vendor/switch-organization")),
  );
});
test("completion forwards only validated bounded image uploads to existing lifecycle", async () => {
  let mutations = 0;
  const rt = runtime(async (url, init) => {
    if (String(url).endsWith("/office/session")) return json(session());
    if (String(url).includes("/api/office/tasks/"))
      return json({ id: "task", assignees: [{ userId: "actor" }] });
    assert.equal(String(url), `${base}/api/org/tasks/task/submit-completion`);
    assert.equal(init?.method, "POST");
    assert.ok(init?.body instanceof FormData);
    const files = init.body.getAll("images");
    assert.equal(files.length, 1);
    const file = files[0];
    assert.ok(typeof file !== "string");
    assert.equal(file.name, "evidence.jpg");
    assert.equal(file.type, "image/jpeg");
    mutations++;
    return json({ id: "task" });
  });
  const form = new FormData();
  form.append(
    "images",
    new Blob(["test image"], { type: "image/jpeg" }),
    "original.jfif",
  );
  form.append("ignored", "discarded");
  const response = await forwardOffice(
    new Request(
      `${origin}/api/office/tasks/task/submit-completion?organizationId=orgA`,
      {
        method: "POST",
        headers: { Origin: origin },
        body: form,
      },
    ),
    ["tasks", "task", "submit-completion"],
    rt,
  );
  assert.equal(response.status, 200);
  const invalid = new FormData();
  invalid.append("images", "not an image");
  assert.equal(
    (
      await forwardOffice(
        new Request(
          `${origin}/api/office/tasks/task/submit-completion?organizationId=orgA`,
          {
            method: "POST",
            headers: { Origin: origin },
            body: invalid,
          },
        ),
        ["tasks", "task", "submit-completion"],
        rt,
      )
    ).status,
    400,
  );
  assert.equal(mutations, 1);
});
test("image authorization stays selected-company scoped before any binary fetch", async () => {
  let accessChecks = 0;
  const rt = runtime(async (url) => {
    if (String(url).endsWith("/office/session")) return json(session());
    assert.equal(
      String(url),
      `${base}/api/office/evidence/peer.jpg?organizationId=orgA`,
    );
    accessChecks++;
    return json({ message: "not your evidence" }, 404);
  });
  assert.equal(
    (
      await forwardOffice(
        request("evidence/peer.jpg"),
        ["evidence", "peer.jpg"],
        rt,
      )
    ).status,
    404,
  );
  assert.equal(accessChecks, 1);
});

test("OWNER finance stays available independently of disabled task service", async () => {
  const value = session("OWNER");
  for (const organization of value.organizations) {
    organization.canUseTasks = false;
    organization.canManageTasks = false;
  }
  const rt = runtime(async (url) => {
    if (String(url).endsWith("/office/session")) return json(value);
    assert.ok(String(url).includes("/owner-finance/"));
    return json({ annual: {} });
  });
  assert.equal(
    (
      await forwardOffice(
        new Request(
          `${origin}/api/office/finance/2026?organizationId=orgA&date=2026-12-23`,
        ),
        ["finance", "2026"],
        rt,
      )
    ).status,
    200,
  );
  for (const path of ["tasks", "members", "evidence/test.jpg"])
    assert.equal(
      (await forwardOffice(request(path), path.split("/"), rt)).status,
      403,
    );
});
