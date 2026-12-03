import type { Prisma } from "@mgl/database";

/** Apply before pagination so blocked authors cannot leak through later pages. */
export function reelViewerAccess(viewerId?: string): Prisma.ReelWhereInput {
  return viewerId
    ? {
        OR: [
          { authorId: null },
          { author: { reelBlockedBy: { none: { blockerId: viewerId } } } },
        ],
      }
    : {};
}
