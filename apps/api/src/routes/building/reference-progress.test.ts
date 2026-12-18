import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { prisma } from "@mgl/database";
import {
  defaultProjectProgress,
  parseProjectProgressContent,
  type ProjectProgressState,
} from "@mgl/types";
import { createReferenceProgressRouter } from "./reference-progress";
import {
  canEditReferenceProgress,
  MGL_PLAZA_OWNER_ID,
  ProjectProgressConflict,
} from "../../services/building/reference-progress";
import { prepareWebsiteImage } from "../../services/website-image";
let server: Server,
  base: string,
  state: ProjectProgressState,
  stored: Buffer | null;
const photoUrl =
  "/api/forms/mgl-club/website-images/00000000-0000-4000-8000-000000000001.webp";
function token(userId = MGL_PLAZA_OWNER_ID, role = "CUSTOMER") {
  return jwt.sign(
    { userId, role, email: "test@example.test" },
    process.env.JWT_SECRET || "dev-secret-change-me",
  );
}
function headers(subject = token()) {
  return {
    Authorization: `Bearer ${subject}`,
    "Content-Type": "application/json",
  };
}
beforeEach(async () => {
  state = defaultProjectProgress();
  stored = null;
  const app = express();
  app.use(express.json());
  app.use(
    createReferenceProgressRouter({
      canEdit: async (id, slug) =>
        id === MGL_PLAZA_OWNER_ID && slug === "euro-plaza",
      read: async () => state,
      save: async (content, version) => {
        if (version !== state.version)
          throw new ProjectProgressConflict("conflict");
        state = {
          content,
          version: version + 1,
          updatedAt: new Date().toISOString(),
        };
        return state;
      },
      upload: async (bytes) => {
        stored = await prepareWebsiteImage(bytes);
        return photoUrl;
      },
      validImage: (url) => url === photoUrl,
    }),
  );
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/reference-projects`;
});
afterEach(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});
function save(
  content = state.content,
  version = state.version,
  subject = token(),
) {
  return fetch(`${base}/euro-plaza`, {
    method: "PATCH",
    headers: headers(subject),
    body: JSON.stringify({ content, version }),
  });
}
async function upload(bytes: Buffer, subject = token()) {
  const body = new FormData();
  body.append(
    "image",
    new Blob([new Uint8Array(bytes)], { type: "image/png" }),
    "test.png",
  );
  return fetch(`${base}/euro-plaza/images`, {
    method: "POST",
    headers: { Authorization: `Bearer ${subject}` },
    body,
  });
}
test("public content is readable; writes and project discovery require authentication", async () => {
  const response = await fetch(`${base}/euro-plaza`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), defaultProjectProgress());
  assert.equal((await fetch(`${base}/mine`)).status, 401);
  assert.equal(
    (
      await fetch(`${base}/euro-plaza`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: state.content, version: 0 }),
      })
    ).status,
    401,
  );
  assert.equal((await fetch(`${base}/unknown`)).status, 404);
});
test("ordinary owner can publish additions, edits, removals and reload them", async () => {
  const content = {
    ...state.content,
    title: "Шинэ гарчиг",
    facts: [],
    sections: [
      {
        id: "custom",
        title: "Шинэ хэсэг",
        body: "Бодит мэдээлэл",
        imageUrl: "",
        caption: "",
      },
    ],
  };
  assert.equal((await save(content)).status, 200);
  const read = await (await fetch(`${base}/euro-plaza`)).json();
  assert.equal(read.content.title, content.title);
  assert.equal(read.content.facts.length, 0);
  assert.equal(read.content.sections.length, 1);
  assert.equal(read.version, 1);
  assert.equal((await save({ ...content, sections: [] })).status, 200);
  assert.equal(state.content.sections.length, 0);
  const access = await (
    await fetch(`${base}/mine`, { headers: headers() })
  ).json();
  assert.equal(access.projects[0].role, "OWNER");
});
test("administrator role or claimed phone never grants ownership", async () => {
  const impostor = jwt.sign(
    { userId: "someone-else", role: "ADMIN", phoneNumber: "95114691" },
    process.env.JWT_SECRET || "dev-secret-change-me",
  );
  assert.equal((await save(state.content, 0, impostor)).status, 403);
  assert.equal((await upload(Buffer.from("bad"), impostor)).status, 403);
  assert.equal(stored, null);
  assert.deepEqual(
    await (await fetch(`${base}/mine`, { headers: headers(impostor) })).json(),
    { projects: [] },
  );
});
test("stale versions conflict without overwriting saved information", async () => {
  assert.equal(
    (await save({ ...state.content, title: "Saved" }, 0)).status,
    200,
  );
  assert.equal(
    (await save({ ...state.content, title: "Stale" }, 0)).status,
    409,
  );
  assert.equal(state.content.title, "Saved");
});
test("malformed content and untrusted image origins are rejected", async () => {
  assert.equal(
    parseProjectProgressContent({ ...state.content, showMasterplan: "yes" }),
    null,
  );
  assert.equal(
    (
      await save({
        ...state.content,
        sections: [{ id: "x", title: "", body: "", imageUrl: "", caption: "" }],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await save({
        ...state.content,
        heroImageUrl: "https://evil.test/image.png",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await save({
        ...state.content,
        photos: [
          {
            id: "00000000-0000-4000-8000-000000000002",
            imageUrl: photoUrl,
            caption: "",
            takenOn: "2026-02-30",
          },
        ],
      })
    ).status,
    400,
  );
  const foreign = photoUrl.replace(
    "/api/forms/mgl-club/website-images/",
    "https://untrusted.test/storage/v1/object/public/product-images/mgl-club/website/",
  );
  assert.equal(
    (await save({ ...state.content, heroImageUrl: foreign })).status,
    400,
  );
});
test("owner image uploads decode, bound dimensions and strip metadata", async () => {
  assert.equal((await upload(Buffer.from("invalid"))).status, 400);
  assert.equal(stored, null);
  const bytes = await sharp({
    create: { width: 2400, height: 1200, channels: 3, background: "#192b39" },
  })
    .withMetadata()
    .png()
    .toBuffer();
  assert.equal((await upload(bytes)).status, 201);
  assert.ok(stored);
  const meta = await sharp(stored).metadata();
  assert.equal(meta.width, 1920);
  assert.equal(meta.height, 960);
  assert.equal(meta.format, "webp");
  assert.equal(meta.exif, undefined);
  assert.equal(
    (
      await save({
        ...state.content,
        photos: [
          {
            id: "00000000-0000-4000-8000-000000000002",
            imageUrl: photoUrl,
            caption: "Үйл явц",
            takenOn: "2026-12-18",
          },
        ],
      })
    ).status,
    200,
  );
});
test("canonical owner must still be an active non-deleted user", async () => {
  const previous = Reflect.get(prisma.user, "findFirst");
  let calls = 0;
  try {
    Reflect.set(prisma.user, "findFirst", async (args: unknown) => {
      calls++;
      assert.deepEqual(args, {
        where: { id: MGL_PLAZA_OWNER_ID, isActive: true, deletedAt: null },
        select: { id: true },
      });
      return null;
    });
    assert.equal(await canEditReferenceProgress("other", "euro-plaza"), false);
    assert.equal(calls, 0);
    assert.equal(
      await canEditReferenceProgress(MGL_PLAZA_OWNER_ID, "other"),
      false,
    );
    assert.equal(
      await canEditReferenceProgress(MGL_PLAZA_OWNER_ID, "euro-plaza"),
      false,
    );
    Reflect.set(prisma.user, "findFirst", async () => ({
      id: MGL_PLAZA_OWNER_ID,
    }));
    assert.equal(
      await canEditReferenceProgress(MGL_PLAZA_OWNER_ID, "euro-plaza"),
      true,
    );
  } finally {
    Reflect.set(prisma.user, "findFirst", previous);
  }
});
