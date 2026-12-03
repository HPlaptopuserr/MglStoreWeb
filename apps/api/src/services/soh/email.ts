import { randomInt, createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@mgl/database";
import { isSmtpConfigured, sendSmtpMail } from "../../lib/smtp";
import { SohError } from "./policy";

export function validEmail(value: string) {
  return (
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) &&
    !value.endsWith("@temp.local") &&
    value.length <= 254
  );
}
function codeHash(userId: string, email: string, code: string) {
  const secret = process.env.SOH_MINU_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret || secret.length < 32)
    throw new SohError(
      503,
      "Баталгаажуулалтын серверийн тохиргоо дутуу байна.",
    );
  return createHmac("sha256", secret)
    .update(`soh-email:${userId}:${email}:${code}`)
    .digest("hex");
}
export async function readEmailProfile(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      email: true,
      sohEmailVerification: { select: { email: true, verifiedAt: true } },
    },
  });
  return {
    email: validEmail(user.email) ? user.email : null,
    verified: Boolean(
      user.sohEmailVerification?.verifiedAt &&
      user.sohEmailVerification.email === user.email,
    ),
  };
}
export async function sendEmailCode(userId: string, value: string) {
  const email = value.trim().toLowerCase();
  if (!validEmail(email))
    throw new SohError(400, "Хүчинтэй имэйл хаяг оруулна уу.");
  if (!isSmtpConfigured())
    throw new SohError(
      503,
      "Имэйл илгээх үйлчилгээ хараахан тохируулагдаагүй байна.",
    );
  const code = String(randomInt(100000, 1000000));
  const hash = codeHash(userId, email, code);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const existing = await tx.sohEmailVerification.findUnique({
      where: { userId },
    });
    if (existing && Date.now() - existing.sentAt.getTime() < 60_000)
      throw new SohError(429, "Код дахин авахын өмнө нэг минут хүлээнэ үү.");
    const other = await tx.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (other && other.id !== userId)
      throw new SohError(409, "Энэ имэйл өөр бүртгэлд холбогдсон байна.");
    const data = {
      email,
      codeHash: hash,
      expiresAt: new Date(Date.now() + 10 * 60_000),
      sentAt: new Date(),
      attempts: 0,
      verifiedAt: null,
    };
    await tx.sohEmailVerification.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  });
  try {
    await sendSmtpMail({
      to: email,
      subject: "СӨХ · Имэйл баталгаажуулах код",
      text: `Таны баталгаажуулах код: ${code}\nКод 10 минут хүчинтэй. Кодоо бусдад дамжуулахгүй байна уу.\nСӨХ-ийн сарын төлбөрийн сануулга энэ хаягаар ирнэ.`,
    });
  } catch {
    throw new SohError(
      503,
      "Имэйл илгээж чадсангүй. Нэг минутын дараа дахин оролдоно уу.",
    );
  }
}
export async function verifyEmailCode(userId: string, code: string) {
  if (!/^\d{6}$/.test(code))
    throw new SohError(400, "6 оронтой код оруулна уу.");
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "userId" FROM "SohEmailVerification" WHERE "userId" = ${userId} FOR UPDATE`;
    const record = await tx.sohEmailVerification.findUnique({
      where: { userId },
    });
    if (
      !record ||
      record.verifiedAt ||
      record.attempts >= 5 ||
      record.expiresAt.getTime() <= Date.now()
    )
      return false;
    const expected = codeHash(userId, record.email, code);
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(record.codeHash))) {
      await tx.sohEmailVerification.update({
        where: { userId },
        data: { attempts: { increment: 1 } },
      });
      return false;
    }
    await tx.user.update({
      where: { id: userId },
      data: { email: record.email, emailVerified: true },
    });
    await tx.sohEmailVerification.update({
      where: { userId },
      data: { verifiedAt: new Date(), codeHash: "" },
    });
    return true;
  });
  if (!result)
    throw new SohError(
      400,
      "Код буруу, ашиглагдсан эсвэл хугацаа дууссан байна.",
    );
}
