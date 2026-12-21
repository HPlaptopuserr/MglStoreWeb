import type { Request } from "express";
import { prisma, Prisma } from "@mgl/database";
import { authenticated, WorkforceError } from "../workforce/access";
import { contractNumber } from "./terms";

const memberFields = {
  id: true,
  userId: true,
  role: true,
  workforceDisplayName: true,
  workforceProfile: {
    select: {
      fullName: true,
      lastName: true,
      phone: true,
      address: true,
      jobTitle: true,
      hiredAt: true,
    },
  },
  user: {
    select: {
      email: true,
      profile: { select: { fullName: true, phoneNumber: true } },
    },
  },
  organization: { select: { name: true, address: true } },
} satisfies Prisma.OrganizationMemberSelect;

export async function member(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
) {
  return tx.organizationMember.findFirst({
    where: {
      organizationId,
      userId,
      isActive: true,
      deletedAt: null,
      user: { isActive: true, deletedAt: null },
      organization: { status: "ACTIVE", deletedAt: null },
    },
    select: memberFields,
  });
}

export async function contractScope(
  req: Request,
  tx: Prisma.TransactionClient = prisma,
  view: "contract" | "payroll" = "contract",
) {
  const actor = authenticated(req);
  const { organizationId, employeeId } = req.params;
  if (actor.organizationId !== organizationId)
    throw new WorkforceError(403, "Идэвхтэй байгууллагаа сонгоно уу.");
  const caller = await member(tx, organizationId, actor.userId);
  if (!caller)
    throw new WorkforceError(
      403,
      "Байгууллагын идэвхтэй гишүүнчлэл шаардлагатай.",
    );
  const self = actor.userId === employeeId;
  const manage = !self && (caller.role === "OWNER" || caller.role === "ADMIN");
  if (
    !self &&
    !manage &&
    !(view === "payroll" && caller.role === "GENERAL_DIRECTOR")
  )
    throw new WorkforceError(403, "Ажилтны мэдээлэл харах эрх хүрэлцэхгүй.");
  const where: Prisma.EmploymentContractWhereInput = {
    organizationId,
    employeeUserId: employeeId,
  };
  if (self) where.employerSignedAt = { not: null };
  return { caller, organizationId, employeeId, self, manage, where };
}
export type ContractScope = Awaited<ReturnType<typeof contractScope>>;

export const contractSummary = {
  id: true,
  state: true,
  kind: true,
  organizationId: true,
  employeeUserId: true,
  createdById: true,
  organizationName: true,
  employeeName: true,
  representativeName: true,
  jobTitle: true,
  monthlySalary: true,
  startsOn: true,
  endsOn: true,
  createdAt: true,
  employerSignedAt: true,
  employeeSignedAt: true,
  closedAt: true,
} satisfies Prisma.EmploymentContractSelect;
type Summary = Prisma.EmploymentContractGetPayload<{
  select: typeof contractSummary;
}>;
export function summary(row: Summary) {
  return {
    id: row.id,
    state: row.state,
    kind: row.kind,
    organizationId: row.organizationId,
    employeeUserId: row.employeeUserId,
    createdById: row.createdById,
    organizationName: row.organizationName,
    employeeName: row.employeeName,
    representativeName: row.representativeName,
    jobTitle: row.jobTitle,
    createdAt: row.createdAt,
    employerSignedAt: row.employerSignedAt,
    employeeSignedAt: row.employeeSignedAt,
    closedAt: row.closedAt,
    number: contractNumber(row.id, row.createdAt),
    startsOn: row.startsOn.toISOString().slice(0, 10),
    endsOn: row.endsOn?.toISOString().slice(0, 10) ?? null,
    monthlySalary: row.monthlySalary.toFixed(
      row.monthlySalary.isInteger() ? 0 : 2,
    ),
  };
}
export function notFound(): never {
  throw new WorkforceError(404, "Гэрээ олдсонгүй.");
}
export function outdated(): never {
  throw new WorkforceError(
    409,
    "Гэрээний төлөв өөрчлөгдсөн байна. Дахин нээнэ үү.",
  );
}
export function assertManager(scope: ContractScope) {
  if (!scope.manage)
    throw new WorkforceError(403, "Гэрээ бэлтгэх эрх хүрэлцэхгүй.");
}
export function displayName(
  m: NonNullable<Awaited<ReturnType<typeof member>>>,
) {
  return (
    [m.workforceProfile?.lastName, m.workforceProfile?.fullName]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    m.workforceDisplayName ||
    m.user.profile?.fullName ||
    ""
  );
}
