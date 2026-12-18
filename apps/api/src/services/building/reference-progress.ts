import { prisma } from "@mgl/database";
import {
  defaultProjectProgress,
  parseProjectProgressState,
  REFERENCE_PROJECT_SLUG,
  type ProjectProgressContent,
  type ProjectProgressState,
} from "@mgl/types";

export const REFERENCE_PROJECT_SETTINGS_PREFIX = "building-reference:";
/** The existing 95114691 account, resolved from the production user record. */
export const MGL_PLAZA_OWNER_ID = "887d46dc-05bc-42f3-af01-46fea7f0e5f7";
const key = `${REFERENCE_PROJECT_SETTINGS_PREFIX}${REFERENCE_PROJECT_SLUG}`;

export class ProjectProgressConflict extends Error {}

function read(value: string | undefined): ProjectProgressState {
  if (value === undefined) return defaultProjectProgress();
  const parsed: unknown = JSON.parse(value);
  const state = parseProjectProgressState(parsed);
  if (!state) throw new Error("Stored project content is invalid");
  return state;
}

export async function canEditReferenceProgress(
  userId: string,
  slug: string,
): Promise<boolean> {
  if (slug !== REFERENCE_PROJECT_SLUG || userId !== MGL_PLAZA_OWNER_ID)
    return false;
  return Boolean(
    await prisma.user.findFirst({
      where: { id: userId, isActive: true, deletedAt: null },
      select: { id: true },
    }),
  );
}

export async function readReferenceProgress(): Promise<ProjectProgressState> {
  const row = await prisma.siteSetting.findUnique({ where: { key } });
  return read(row?.value);
}

export async function saveReferenceProgress(
  content: ProjectProgressContent,
  version: number,
): Promise<ProjectProgressState> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${key}))`;
    const current = read(
      (await tx.siteSetting.findUnique({ where: { key } }))?.value,
    );
    if (current.version !== version)
      throw new ProjectProgressConflict(
        "Өөр цонхноос шинэчилсэн байна. Мэдээллээ дахин ачаалж өөрчлөлтөө нэгтгэнэ үү.",
      );
    const state: ProjectProgressState = {
      content,
      version: version + 1,
      updatedAt: new Date().toISOString(),
    };
    await tx.siteSetting.upsert({
      where: { key },
      create: { key, value: JSON.stringify(state) },
      update: { value: JSON.stringify(state) },
    });
    return state;
  });
}
