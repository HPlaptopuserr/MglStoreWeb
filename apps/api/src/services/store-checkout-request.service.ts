import { createHash } from "node:crypto";
import { prisma, type Prisma } from "@mgl/database";

export class StoreCheckoutRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type StoreCheckoutIdentity = { key: string; payloadHash: string };

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Optional for older clients; new clients retain the same key after timeouts. */
export function parseStoreCheckoutIdentity(
  body: unknown,
): StoreCheckoutIdentity | null {
  if (body === null || typeof body !== "object" || Array.isArray(body))
    return null;
  const { checkoutKey, ...payload } = body as Record<string, unknown>;
  if (checkoutKey === undefined) return null;
  if (
    typeof checkoutKey !== "string" ||
    !/^[a-zA-Z0-9-]{16,100}$/.test(checkoutKey)
  ) {
    throw new StoreCheckoutRequestError(
      "Захиалгын хүсэлтийн түлхүүр буруу байна.",
      400,
    );
  }
  return {
    key: checkoutKey,
    payloadHash: createHash("sha256")
      .update(canonicalJson(payload))
      .digest("hex"),
  };
}

export async function findStoreCheckoutRequest(
  customerId: string,
  identity: StoreCheckoutIdentity | null,
  db: Pick<Prisma.TransactionClient, "storeCheckoutRequest"> = prisma,
): Promise<string[] | null> {
  if (!identity) return null;
  const existing = await db.storeCheckoutRequest.findUnique({
    where: {
      customerId_checkoutKey: { customerId, checkoutKey: identity.key },
    },
  });
  if (!existing) return null;
  if (existing.payloadHash !== identity.payloadHash) {
    throw new StoreCheckoutRequestError(
      "Энэ хүсэлтийн түлхүүр өөр захиалгад ашиглагдсан байна.",
      409,
    );
  }
  return existing.orderIds;
}

/** Called inside the SAME transaction that creates all seller orders. */
export async function lockStoreCheckoutRequest(
  tx: Prisma.TransactionClient,
  customerId: string,
  identity: StoreCheckoutIdentity | null,
): Promise<string[] | null> {
  if (!identity) return null;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`store-checkout:${customerId}:${identity.key}`}, 0))`;
  return findStoreCheckoutRequest(customerId, identity, tx);
}

export async function saveStoreCheckoutRequest(
  tx: Prisma.TransactionClient,
  customerId: string,
  identity: StoreCheckoutIdentity | null,
  orderIds: string[],
): Promise<void> {
  if (!identity) return;
  await tx.storeCheckoutRequest.create({
    data: {
      customerId,
      checkoutKey: identity.key,
      payloadHash: identity.payloadHash,
      orderIds,
    },
  });
}
