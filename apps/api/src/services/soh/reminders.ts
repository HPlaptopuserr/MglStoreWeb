import { prisma } from "@mgl/database";
import { isSmtpConfigured, sendSmtpMail } from "../../lib/smtp";
import { checkPayment } from "./payment";
import { validEmail } from "./email";
import { createMonthlyCharges } from "./unit-billing";
import { invoiceReminder } from "./invoice-email";

export function ulaanbaatarMonth(now: Date) {
  const local = new Date(now.getTime() + 8 * 3600_000);
  return { period: local.toISOString().slice(0, 7), day: local.getUTCDate() };
}
export function monthlyDates(
  period: string,
  dueDay: number,
  reminderDay: number,
) {
  return {
    dueAt: new Date(
      `${period}-${String(dueDay).padStart(2, "0")}T15:59:59.999Z`,
    ),
    remindAt: new Date(
      `${period}-${String(reminderDay).padStart(2, "0")}T01:00:00.000Z`,
    ),
  };
}
let running = false;
export async function processSohSchedules(now = new Date()) {
  if (running) return;
  running = true;
  try {
    await prisma.sohPayment.updateMany({
      where: {
        status: { in: ["CREATING", "CANCELLING"] },
        createdAt: { lt: new Date(now.getTime() - 2 * 60_000) },
      },
      data: { status: "REVIEW" },
    });
    // Recover provider-confirmed payments after a missed callback or closed app.
    const pendingPayments = await prisma.sohPayment.findMany({
      where: {
        status: { in: ["PENDING", "REVIEW"] },
        providerInvoiceId: { not: null },
        updatedAt: { lt: new Date(now.getTime() - 30_000) },
      },
      select: { id: true },
      orderBy: { updatedAt: "asc" },
      take: 20,
    });
    for (const payment of pendingPayments) {
      try {
        await checkPayment(payment.id);
      } catch {
        /* Provider outages must not settle payments. */
      } finally {
        await prisma.sohPayment.updateMany({
          where: { id: payment.id, status: { in: ["PENDING", "REVIEW"] } },
          data: { updatedAt: now },
        });
      }
    }
    const { period, day } = ulaanbaatarMonth(now);
    const associations = await prisma.sohAssociation.findMany({
      where: {
        autoBilling: true,
        billingDay: { lte: day },
        organization: { deletedAt: null, status: "ACTIVE" },
      },
      select: { id: true, dueDay: true, reminderDay: true },
    });
    for (const association of associations) {
      await createMonthlyCharges(
        association.id, period, monthlyDates(period, association.dueDay, association.reminderDay),
      );
    }
    if (!isSmtpConfigured()) return;
    // Unknown SMTP outcomes are reviewed, never blindly retried after a crash.
    await prisma.sohCharge.updateMany({
      where: {
        reminderStatus: "SENDING",
        reminderUpdatedAt: { lt: new Date(now.getTime() - 15 * 60_000) },
      },
      data: { reminderStatus: "UNCERTAIN", reminderUpdatedAt: now },
    });
    // Apply email eligibility before the batch limit so households awaiting
    // verification never block delivery to other residents.
    const eligible = await prisma.$queryRaw<{ id: string }[]>`
      SELECT charge.id
      FROM "SohCharge" AS charge
      JOIN "SohHousehold" AS household ON household.id = charge."householdId"
      JOIN "SohAssociation" AS association ON association.id = household."associationId"
      JOIN "Organization" AS organization ON organization.id = association."organizationId"
      JOIN "User" AS resident ON resident.id = household."residentUserId"
      JOIN "SohEmailVerification" AS verification ON verification."userId" = resident.id
      WHERE charge."paidAt" IS NULL AND charge."voidedAt" IS NULL
        AND charge."reminderStatus" = 'PENDING'
        AND charge."remindAt" <= (${now}::timestamptz AT TIME ZONE 'UTC')
        AND organization."deletedAt" IS NULL
        AND organization.status = 'ACTIVE'
        AND resident."isActive"
        AND resident."deletedAt" IS NULL
        AND verification."verifiedAt" IS NOT NULL
        AND verification.email = resident.email
      ORDER BY charge."remindAt", charge.id
      LIMIT 50
    `;
    if (!eligible.length) return;

    const charges = await prisma.sohCharge.findMany({
      where: { id: { in: eligible.map(({ id }) => id) } },
      include: {
        household: {
          include: {
            association: {
              include: { organization: { select: { name: true, phone: true } } },
            },
            resident: {
              select: {
                id: true,
                email: true,
                isActive: true,
                deletedAt: true,
                sohEmailVerification: true,
                profile: { select: { fullName: true } },
              },
            },
          },
        },
      },
      orderBy: [{ remindAt: "asc" }, { id: "asc" }],
    });
    for (const charge of charges) {
      const resident = charge.household.resident;
      if (
        !resident ||
        !resident.isActive ||
        resident.deletedAt ||
        !validEmail(resident.email) ||
        !resident.sohEmailVerification?.verifiedAt ||
        resident.sohEmailVerification.email !== resident.email
      )
        continue;
      const claimed = await prisma.sohCharge.updateMany({
        where: {
          id: charge.id,
          paidAt: null,
          voidedAt: null,
          reminderStatus: "PENDING",
          household: {
            resident: {
              id: resident.id,
              email: resident.email,
              isActive: true,
              deletedAt: null,
              sohEmailVerification: {
                email: resident.email,
                verifiedAt: { not: null },
              },
            },
            association: {
              organization: { deletedAt: null, status: "ACTIVE" },
            },
          },
        },
        data: {
          reminderStatus: "SENDING",
          reminderUpdatedAt: now,
          reminderEmail: resident.email,
        },
      });
      if (!claimed.count) continue;
      try {
        const current = await prisma.sohCharge.findUniqueOrThrow({
          where: { id: charge.id },
          select: {
            paidAt: true,
            voidedAt: true,
            household: {
              select: { resident: { select: {
                id: true, email: true, deletedAt: true, isActive: true,
                sohEmailVerification: { select: { email: true, verifiedAt: true } },
              } } },
            },
          },
        });
        if (current.paidAt || current.voidedAt) {
          await prisma.sohCharge.update({
            where: { id: charge.id },
            data: { reminderStatus: "SKIPPED", reminderUpdatedAt: new Date() },
          });
          continue;
        }
        const confirmed = current.household.resident;
        if (confirmed?.id !== resident.id || confirmed.email !== resident.email || confirmed.deletedAt ||
          !confirmed.isActive || confirmed.sohEmailVerification?.email !== resident.email ||
          !confirmed.sohEmailVerification.verifiedAt) {
          await prisma.sohCharge.updateMany({
            where: { id: charge.id, reminderStatus: "SENDING" },
            data: { reminderStatus: "PENDING", reminderEmail: null },
          });
          continue;
        }
        const previous = await prisma.sohCharge.findMany({
          where: { householdId: charge.householdId, paidAt: null, voidedAt: null, period: { lt: charge.period } },
          select: { period: true, title: true, amount: true },
          orderBy: [{ period: "asc" }, { id: "asc" }],
        });
        await sendSmtpMail({
          to: resident.email,
          ...invoiceReminder({
            invoice: charge,
            association: charge.household.association.organization,
            unit: { ...charge.household, residentName: resident.profile?.fullName || charge.household.residentName },
            previous,
            now,
          }),
        });
        await prisma.sohCharge.update({
          where: { id: charge.id },
          data: {
            reminderStatus: "SENT",
            reminderSentAt: new Date(),
            reminderUpdatedAt: new Date(),
          },
        });
      } catch {
        await prisma.sohCharge.updateMany({
          where: { id: charge.id, reminderStatus: "SENDING" },
          data: { reminderStatus: "UNCERTAIN", reminderUpdatedAt: new Date() },
        });
      }
    }
  } finally {
    running = false;
  }
}
