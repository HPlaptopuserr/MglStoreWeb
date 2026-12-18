import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { getSupabase, ORG_IMAGES_BUCKET } from "../lib/supabase";

export const websiteImageDirectory = path.resolve(
  process.cwd(),
  "uploads/mgl-club-website",
);
export class WebsiteImageInputError extends Error {}

export async function prepareWebsiteImage(bytes: Buffer): Promise<Buffer> {
  try {
    const image = sharp(bytes, {
      limitInputPixels: 24_000_000,
      animated: false,
    });
    const metadata = await image.metadata();
    if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format))
      throw new Error("JPG, PNG эсвэл WebP зураг сонгоно уу.");
    return await image
      .rotate()
      .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    throw new WebsiteImageInputError("JPG, PNG эсвэл WebP зураг сонгоно уу.");
  }
}

export async function storeWebsiteImage(
  name: string,
  bytes: Buffer,
): Promise<string> {
  if (!/^[0-9a-f-]{36}\.webp$/i.test(name))
    throw new Error("Invalid image name");
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    const bucket = getSupabase().storage.from(ORG_IMAGES_BUCKET),
      key = `mgl-club/website/${name}`;
    const { error } = await bucket.upload(key, bytes, {
      contentType: "image/webp",
      upsert: false,
    });
    if (error) throw error;
    return bucket.getPublicUrl(key).data.publicUrl;
  }
  if (process.env.NODE_ENV === "production")
    throw new Error("Image storage unavailable");
  await mkdir(websiteImageDirectory, { recursive: true });
  await writeFile(path.join(websiteImageDirectory, name), bytes, {
    flag: "wx",
  });
  return `/api/forms/mgl-club/website-images/${name}`;
}

export async function uploadWebsiteImage(bytes: Buffer): Promise<string> {
  return storeWebsiteImage(
    `${randomUUID()}.webp`,
    await prepareWebsiteImage(bytes),
  );
}

export function isStoredWebsiteImage(url: string): boolean {
  if (
    process.env.NODE_ENV !== "production" &&
    /^\/api\/forms\/mgl-club\/website-images\/[0-9a-f-]{36}\.webp$/i.test(url)
  )
    return true;
  try {
    if (!process.env.SUPABASE_URL) return false;
    const image = new URL(url),
      origin = new URL(process.env.SUPABASE_URL);
    return (
      image.origin === origin.origin &&
      image.protocol === "https:" &&
      !image.search &&
      !image.hash &&
      /^\/storage\/v1\/object\/public\/product-images\/mgl-club\/website\/[0-9a-f-]{36}\.webp$/i.test(
        image.pathname,
      )
    );
  } catch {
    return false;
  }
}
