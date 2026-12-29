import { createHash } from "node:crypto";
import type { Prisma } from "@mgl/database";
import {
  parsePosCreditVoucherCode,
  type PosCreditVoucherBalance,
} from "@mgl/types";
import type { RegisteredCreditIdentity } from "../../../services/credit-borrower-identity";
import {
  canAccessPosOrganization,
  roundMoney,
  toApiError,
  type AuthUser,
} from "./_shared";

export async function readCreditVoucher(
  db: Prisma.TransactionClient,
  code: unknown,
  forSale = false,
) {
  const token = parsePosCreditVoucherCode(code);
  if (!token) throw toApiError(404, "Эрхийн бичиг олдсонгүй.");
  const codeHash = createHash("sha256").update(token).digest("hex");
  if (forSale) {
    // Wait for the previous sale before reading the committed credit principal.
    await db.$queryRaw`SELECT id FROM "PosCreditVoucher" WHERE "codeHash" = ${codeHash} FOR UPDATE`;
  }
  const voucher = await db.posCreditVoucher.findFirst({
    where: { codeHash, organization: { status: "ACTIVE", deletedAt: null } },
    select: {
      id: true,
      organizationId: true,
      borrowerUserId: true,
      organization: { select: { name: true } },
      amount: true,
    },
  });
  if (!voucher) throw toApiError(404, "Эрхийн бичиг олдсонгүй.");

  // A repayment settles the borrower's debt without restoring the gift.
  const used = await db.posCreditSale.aggregate({
    where: {
      voucherId: voucher.id,
      status: { not: "CANCELLED" },
      sale: { status: "COMPLETED" },
    },
    _sum: { principalAmount: true },
  });
  const balance: PosCreditVoucherBalance = {
    store: voucher.organization.name,
    amount: Number(voucher.amount),
    remaining: Math.max(
      0,
      Number(voucher.amount.minus(used._sum.principalAmount ?? 0)),
    ),
  };
  return { voucher, balance };
}

export async function applyCreditVoucher(
  tx: Prisma.TransactionClient,
  code: string,
  actor: AuthUser,
  register: { organizationId: string; mode: string } | null,
  borrower: RegisteredCreditIdentity | null,
  principal: number,
) {
  const { voucher, balance } = await readCreditVoucher(tx, code, true);
  if (
    register?.mode !== "RETAIL" ||
    register.organizationId !== voucher.organizationId ||
    !canAccessPosOrganization(actor, voucher.organizationId)
  ) {
    throw toApiError(
      403,
      "Эрхийн бичгийг зөвхөн тухайн дэлгүүрийн кассанд ашиглана.",
    );
  }
  if (
    borrower?.targetType !== "CUSTOMER" ||
    borrower.borrowerUserId !== voucher.borrowerUserId
  ) {
    throw toApiError(
      409,
      "Эрхийн бичгийн зээлдэгч зөрүүтэй байна. Дахин уншуулна уу.",
    );
  }
  if (!balance.remaining) throw toApiError(409, "Дууссан байна");
  if (principal <= 0 || principal > balance.remaining) {
    throw toApiError(
      409,
      `Эрхийн бичгийн үлдэгдэл ${balance.remaining.toLocaleString("mn-MN")} ₮ байна. Дахин уншуулна уу.`,
    );
  }
  return {
    id: voucher.id,
    balance: {
      ...balance,
      remaining: roundMoney(balance.remaining - principal),
    },
  };
}
