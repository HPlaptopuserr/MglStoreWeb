import { prisma, type Prisma } from "@mgl/database";
import { normalizePhoneNumber } from "../../utils/phone-number";
import { SohError } from "./policy";

export const residentIdentity = {
  id: true,
  profile: { select: { fullName: true, phoneNumber: true } },
} satisfies Prisma.UserSelect;

type ResidentIdentity = Prisma.UserGetPayload<{
  select: typeof residentIdentity;
}>;

export function maskedResident(user: ResidentIdentity) {
  const name = Array.from(user.profile?.fullName.trim() || "");
  const phone = normalizePhoneNumber(user.profile?.phoneNumber);
  return {
    id: user.id,
    maskedName: name.length > 1 ? `${name[0]}***${name.at(-1)}` : "Оршин суугч",
    maskedPhone:
      phone && phone.length >= 8
        ? `${phone.slice(0, 2)}**${phone.slice(-2)}`
        : null,
  };
}

export async function findSohResident(identifier: string) {
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
  const phone = /^[+\d()\s-]+$/.test(identifier)
    ? normalizePhoneNumber(identifier)
    : null;
  if (!isEmail && (!phone || !/^\d{8}$/.test(phone)))
    throw new SohError(
      400,
      "Баталгаажсан имэйл эсвэл 8 оронтой утсаа шалгана уу.",
    );

  const matches = await prisma.user.findMany({
    where: {
      isActive: true,
      deletedAt: null,
      ...(isEmail
        ? {
            email: { equals: identifier, mode: "insensitive" },
            emailVerified: true,
          }
        : { profile: { phoneNumber: phone } }),
    },
    select: residentIdentity,
    take: 2,
  });
  if (matches.length !== 1)
    throw new SohError(
      404,
      "Бүртгэлтэй нэг хэрэглэгч олдсонгүй. Утас эсвэл имэйлийг шалгана уу.",
    );
  return matches[0];
}

/** Both primary contacts and added accounts can access their household's invoices. */
export function residentAccess(userId: string): Prisma.SohHouseholdWhereInput {
  return { OR: [{ residentUserId: userId }, { members: { some: { userId } } }] };
}
