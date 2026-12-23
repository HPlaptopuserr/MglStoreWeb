import { NextResponse } from "next/server";
import { officeRuntime, type OfficeRuntime } from "../runtime";
import { officeJson } from "./session";
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const id = "[a-zA-Z0-9-]{1,100}";
const taskAction = new RegExp(
  `^tasks/(${id})/(status|comments|submit-completion|approve|subtasks/${id})$`,
);
const finance = /^finance\/(20\d\d)(?:\/months\/(20\d\d-(?:0[1-9]|1[0-2])))?$/;
const evidence = /^evidence\/([a-zA-Z0-9-]+\.(?:jpg|jpeg|png|webp))$/i;
const maxUploadBytes = 34 * 1024 * 1024;
class UploadTooLarge extends Error {}
async function uploadForm(request: Request): Promise<FormData> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing upload");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxUploadBytes) {
        await reader.cancel();
        throw new UploadTooLarge();
      }
      chunks.push(new Uint8Array(chunk.value));
    }
  } finally {
    reader.releaseLock();
  }
  return new Request(request.url, {
    method: "POST",
    headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    body: new Blob(chunks),
  }).formData();
}
/** A small allowlist keeps existing task/finance services authoritative. */
export async function forwardOffice(
  request: Request,
  parts: string[],
  runtime: OfficeRuntime = officeRuntime,
) {
  const path = parts.join("/");
  if (
    parts.some(
      (p) =>
        !p || p.includes("/") || p.includes("%") || p === "." || p === "..",
    )
  )
    return officeJson({ message: "Хуудас олдсонгүй." }, 404);
  const action = path.match(taskAction),
    financePath = path.match(finance),
    image = path.match(evidence);
  const method = request.method;
  const allowed =
    (method === "GET" &&
      (path === "tasks" ||
        path === "members" ||
        !!image ||
        (!!financePath && !financePath[2]))) ||
    (method === "POST" &&
      (path === "tasks" ||
        action?.[2] === "comments" ||
        action?.[2] === "submit-completion")) ||
    (method === "PATCH" &&
      ((!!financePath && !financePath[2]) ||
        (!!action &&
          (action[2] === "status" ||
            action[2] === "approve" ||
            action[2].startsWith("subtasks/"))))) ||
    (method === "PUT" && !!financePath?.[2]);
  if (!allowed) return officeJson({ message: "Хуудас олдсонгүй." }, 404);
  if (method !== "GET" && !runtime.sameOrigin(request))
    return officeJson({ message: "Хүсэлтийн эх сурвалж буруу." }, 403);
  const query = new URL(request.url).searchParams;
  const organizationId = query.get("organizationId");
  if (!organizationId || !new RegExp(`^${id}$`).test(organizationId))
    return officeJson({ message: "Байгууллага сонгоно уу." }, 400);
  const token = await runtime.token();
  if (!token) return officeJson({ message: "Нэвтэрнэ үү." }, 401);
  const headers = { Authorization: `Bearer ${token}` };
  const upstream = (url: string, init: RequestInit = {}) =>
    runtime.fetcher(`${runtime.apiBase}${url}`, {
      ...init,
      headers: { ...headers, ...init.headers },
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  try {
    const check = await upstream("/api/office/session");
    const session: unknown = await check.json();
    if (!check.ok) return officeJson(session, check.status);
    if (!record(session) || !Array.isArray(session.organizations))
      throw new Error("Invalid office session");
    const organization = session.organizations.find(
      (o: unknown) => record(o) && o.id === organizationId,
    ) as Record<string, unknown> | undefined;
    if (!organization)
      return officeJson(
        { message: "Энэ байгууллагад хандах эрхгүй байна." },
        403,
      );
    if (!financePath && organization.canUseTasks !== true)
      return officeJson(
        { message: "Ажлын даалгаврын үйлчилгээ идэвхгүй байна." },
        403,
      );
    const manage = organization.canManageTasks === true;
    if (
      (path === "members" ||
        (method === "POST" && path === "tasks") ||
        action?.[2] === "approve") &&
      !manage
    )
      return officeJson({ message: "Даалгавар удирдах эрхгүй байна." }, 403);
    if (
      financePath &&
      (organization.canViewFinance !== true || organization.role !== "OWNER")
    )
      return officeJson(
        { message: "Эзэмшигчийн санхүүгийн мэдээлэлд хандах эрхгүй." },
        403,
      );
    if (financePath && session.organizationId !== organizationId)
      return officeJson(
        { message: "Санхүү харахын өмнө байгууллагаа дахин сонгоно уу." },
        403,
      );
    const scope =
      manage && ["all", "created"].includes(query.get("scope") ?? "")
        ? query.get("scope")!
        : "assigned";
    const scoped = `organizationId=${encodeURIComponent(organizationId)}`;
    const taskUrl = action
      ? `/api/office/tasks/${action[1]}?${scoped}&scope=${manage ? "all" : "assigned"}`
      : null;
    // A task-ID mutation must also belong to the selected organization.
    if (taskUrl) {
      const task = await upstream(taskUrl);
      if (!task.ok)
        return officeJson((await task.json()) as unknown, task.status);
    }
    if (image) {
      const access = await upstream(
        `/api/office/evidence/${image[1]}?${scoped}`,
      );
      if (!access.ok)
        return officeJson((await access.json()) as unknown, access.status);
    }
    let url: string;
    if (financePath) {
      const date = query.get("date");
      url =
        `/api/business/organizations/${organizationId}/owner-finance/${financePath[1]}` +
        (financePath[2]
          ? `/months/${financePath[2]}`
          : `?date=${encodeURIComponent(date ?? "")}`);
    } else if (image) url = `/api/org/tasks/evidence/uploads/${image[1]}`;
    else if (path === "tasks" && method === "GET")
      url = `/api/office/tasks?${scoped}&scope=${scope}`;
    else if (path === "members") url = `/api/office/members?${scoped}`;
    else url = `/api/org/${path}`;
    let body: BodyInit | undefined;
    let contentType: string | undefined;
    if (method !== "GET") {
      if (action?.[2] === "submit-completion") {
        if (
          !request.headers
            .get("content-type")
            ?.startsWith("multipart/form-data")
        )
          return officeJson({ message: "Зураг хавсаргана уу." }, 400);
        const declaredSize = Number(
          request.headers.get("content-length") ?? "0",
        );
        if (declaredSize > maxUploadBytes)
          return officeJson({ message: "Зургийн хэмжээ хэтэрсэн." }, 413);
        const form = await uploadForm(request);
        const images = form.getAll("images");
        if (
          images.length < 1 ||
          images.length > 4 ||
          images.some(
            (file) =>
              typeof file === "string" ||
              !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
              file.size === 0 ||
              file.size > 8 * 1024 * 1024,
          )
        )
          return officeJson(
            {
              message:
                "1–4 ширхэг JPG, PNG эсвэл WebP зураг (тус бүр 8MB хүртэл) оруулна уу.",
            },
            400,
          );
        const clean = new FormData();
        for (const file of images) {
          if (typeof file === "string") continue;
          const extension =
            file.type === "image/png"
              ? "png"
              : file.type === "image/webp"
                ? "webp"
                : "jpg";
          clean.append("images", file, `evidence.${extension}`);
        }
        body = clean;
      } else {
        const parsed: unknown = await request.json().catch(() => null);
        if (!record(parsed))
          return officeJson({ message: "Мэдээлэл буруу." }, 400);
        if (path === "tasks") {
          if (parsed.organizationId !== organizationId)
            return officeJson(
              { message: "Байгууллага тохирохгүй байна." },
              400,
            );
          // Expose the simple assignment flow only; advanced schedules stay in their existing screen.
          body = JSON.stringify({
            organizationId,
            title: parsed.title,
            description: parsed.description,
            priority: parsed.priority,
            dueAt: parsed.dueAt,
            assigneeIds: parsed.assigneeIds,
            subTasks: parsed.subTasks,
          });
        } else {
          if (
            action?.[2].startsWith("subtasks/") &&
            typeof parsed.isCompleted !== "boolean"
          )
            return officeJson({ message: "Дэд ажлын төлөв буруу." }, 400);
          body = JSON.stringify(parsed);
        }
        contentType = "application/json";
      }
    }
    const result = await upstream(url, {
      method,
      body,
      ...(contentType ? { headers: { "Content-Type": contentType } } : {}),
    });
    if (image && result.ok)
      return new NextResponse(await result.arrayBuffer(), {
        headers: {
          "Content-Type":
            result.headers.get("content-type") ?? "application/octet-stream",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    const value: unknown = await result.json();
    if (!result.ok) return officeJson(value, result.status);
    // Never return the legacy task payload containing peer phone numbers/evidence.
    if (taskUrl) {
      const fresh = await upstream(taskUrl);
      return officeJson((await fresh.json()) as unknown, fresh.status);
    }
    if (path === "tasks" && method === "POST") {
      if (!record(value) || typeof value.id !== "string")
        throw new Error("Invalid created task");
      const fresh = await upstream(
        `/api/office/tasks/${encodeURIComponent(value.id)}?${scoped}&scope=all`,
      );
      return officeJson(
        (await fresh.json()) as unknown,
        fresh.ok ? result.status : fresh.status,
      );
    }
    return officeJson(value, result.status);
  } catch (error: unknown) {
    if (error instanceof UploadTooLarge)
      return officeJson({ message: "Зургийн хэмжээ хэтэрсэн." }, 413);
    return officeJson(
      { message: "Сервертэй холбогдож чадсангүй. Дахин оролдоно уу." },
      503,
    );
  }
}
