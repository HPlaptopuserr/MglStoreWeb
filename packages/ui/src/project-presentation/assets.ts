import type { ProjectPresentationAssets } from "./types";

/** Resolve the same saved image on the public site and in the owner preview. */
export function resolveProjectImageUrl(
  url: string,
  assets: ProjectPresentationAssets = {},
): string {
  if (!url.startsWith("/") || url.startsWith("//")) return url;
  const origin = url.startsWith("/api/")
    ? assets.apiOrigin
    : assets.assetOrigin;
  return origin ? `${origin.replace(/\/+$/, "")}${url}` : url;
}
