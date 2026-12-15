import { prisma, type Prisma } from "@mgl/database";
import {
  isMglClubPosMembership,
  MGL_CLUB_POS_TIERS,
  type MglClubPosMembership,
} from "@mgl/types";
import { getClubWebsiteAccess } from "./mgl-club-website-access";

type Client = Pick<
  Prisma.TransactionClient,
  "siteSetting" | "formResponse" | "qPayInvoice"
>;
export const CLUB_POS_GRANT_PREFIX = "mgl-club-pos-membership:";
export const clubPosStoreKey = (organizationId: string) =>
  `mgl-club-pos-enabled-${organizationId}`;
export const HYPERMARKET_ORGANIZATION_ID =
  "8fa7b6a8-d709-42d0-b9f9-3b70f83b59d3";

export function readClubPosGrant(
  value: string | undefined,
): MglClubPosMembership | null {
  try {
    const parsed: unknown = JSON.parse(value || "null");
    // Dedicated admin endpoints own these private, audited membership grants.
    return isMglClubPosMembership(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function isClubPosStoreEnabled(
  organizationId: string,
  client: Client = prisma,
) {
  const setting = await client.siteSetting.findUnique({
    where: { key: clubPosStoreKey(organizationId) },
  });
  return setting?.value === "true";
}

/** Contact metadata or featured logos cannot activate a paid benefit. */
export async function resolveClubPosMembership(
  phone: string,
  client: Client = prisma,
  now = new Date(),
): Promise<MglClubPosMembership | null> {
  const setting = await client.siteSetting.findUnique({
    where: { key: `${CLUB_POS_GRANT_PREFIX}${phone}` },
  });
  const grant = readClubPosGrant(setting?.value);
  let result =
    grant?.phone === phone && Date.parse(grant.expiresAt) > now.getTime()
      ? grant
      : null;
  const companies = await client.formResponse.findMany({
    where: {
      form: { slug: "mgl-club", isActive: true },
      data: { path: ["phone"], equals: phone },
    },
    select: { id: true, data: true },
  });
  for (const company of companies) {
    const data = company.data;
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      data.isDemo === true
    )
      continue;
    const access = await getClubWebsiteAccess(company.id, client, now);
    if (!access.eligible || !access.expiresAt) continue;
    const gold: MglClubPosMembership = {
      phone,
      name: typeof data.name === "string" ? data.name : "Алтан гишүүн",
      tier: "GOLD",
      expiresAt: access.expiresAt,
    };
    if (
      !result ||
      MGL_CLUB_POS_TIERS[result.tier].percent < 25 ||
      Date.parse(gold.expiresAt) > Date.parse(result.expiresAt)
    )
      result = gold;
  }
  return result;
}
