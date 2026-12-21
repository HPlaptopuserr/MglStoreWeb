import { randomBytes } from "node:crypto";
import { prisma, type Prisma } from "@mgl/database";

export type RestaurantQrMenuKind = "TABLE" | "DELIVERY";
const deliveryPrefix = "delivery_";

export async function ensureBranchDeliveryQr(
  branchId: string,
  organizationId: string,
) {
  const where = {
    id: branchId,
    organizationId,
    deletedAt: null,
    organization: { deletedAt: null, status: "ACTIVE" as const },
  };
  return prisma.$transaction(async (tx) => {
    // Only the first request can fill the empty slot, including across API instances.
    await tx.branch.updateMany({
      where: { ...where, deliveryQrToken: null },
      data: {
        deliveryQrToken: deliveryPrefix + randomBytes(24).toString("base64url"),
      },
    });
    const branch = await tx.branch.findFirst({
      where,
      select: {
        deliveryQrToken: true,
        name: true,
        organization: { select: { name: true } },
      },
    });
    if (!branch?.deliveryQrToken) return null;
    return {
      qrToken: branch.deliveryQrToken,
      branchName: branch.name,
      organizationName: branch.organization.name,
    };
  });
}

export async function resolveRestaurantQrMenu(qrToken: string) {
  if (qrToken.startsWith(deliveryPrefix)) {
    const branch = await prisma.branch.findUnique({
      where: {
        deliveryQrToken: qrToken,
        deletedAt: null,
        organization: { deletedAt: null, status: "ACTIVE" },
      },
      select: {
        id: true,
        name: true,
        organization: { select: { id: true, name: true } },
      },
    });
    if (branch)
      return {
        menuKind: "DELIVERY" as const,
        table: null,
        organization: branch.organization,
        branch: { id: branch.id, name: branch.name },
      };
  }
  const table = await prisma.restaurantTable.findUnique({
    where: { qrToken },
    select: {
      id: true,
      code: true,
      label: true,
      zone: true,
      seats: true,
      isActive: true,
      organization: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true, deletedAt: true } },
    },
  });
  if (!table?.isActive || table.branch.deletedAt) return null;
  return {
    menuKind: "TABLE" as const,
    organization: table.organization,
    branch: { id: table.branch.id, name: table.branch.name },
    table: {
      id: table.id,
      code: table.code,
      label: table.label,
      zone: table.zone,
      seats: table.seats,
    },
  };
}

type QrMenu = NonNullable<Awaited<ReturnType<typeof resolveRestaurantQrMenu>>>;

export function restaurantQrShiftWhere(
  menu: QrMenu,
): Prisma.PosShiftWhereInput {
  return {
    branchId: menu.branch.id,
    organizationId: menu.organization.id,
    status: "OPEN",
    mode: "RESTAURANT",
    register: {
      is: {
        mode: { in: ["RESTAURANT", "SELF_SERVICE"] },
        ...(menu.menuKind === "DELIVERY" && {
          branchId: menu.branch.id,
          organizationId: menu.organization.id,
          isActive: true,
          activationStatus: "APPROVED",
        }),
      },
    },
  };
}

export async function lockActiveRestaurantQr(
  tx: Prisma.TransactionClient,
  menu: QrMenu,
  token: string,
) {
  if (menu.table) {
    await tx.$queryRaw`SELECT "id" FROM "RestaurantTable" WHERE "id" = ${menu.table.id} FOR UPDATE`;
    const active = await tx.restaurantTable.findFirst({
      where: { id: menu.table.id, qrToken: token, isActive: true },
      select: { id: true },
    });
    if (active) return;
  } else {
    const branches = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Branch" WHERE "id" = ${menu.branch.id} AND "organizationId" = ${menu.organization.id}
        AND "deliveryQrToken" = ${token} AND "deletedAt" IS NULL FOR SHARE
    `;
    if (branches.length) return;
  }
  throw Object.assign(new Error("QR menu олдсонгүй"), { status: 404 });
}

/** A bank callback must reach the API instance that issued the invoice. */
export function restaurantQrCallbackBaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const environment = (
    env.APP_ENV ||
    env.NODE_ENV ||
    "development"
  ).toLowerCase();
  const production = environment === "production" || environment === "staging";
  const configured =
    env.API_PUBLIC_URL?.trim() ||
    env.RENDER_EXTERNAL_URL?.trim() ||
    env.API_URL?.trim() ||
    (environment === "production" ? "https://api.mglstore.mn" : "");
  try {
    const url = new URL(configured);
    const host = url.hostname.toLowerCase();
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== "https:" && (production || url.protocol !== "http:")) ||
      !host.includes(".") ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(
        host,
      ) ||
      (production && host.endsWith(".example.com"))
    )
      return undefined;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}
