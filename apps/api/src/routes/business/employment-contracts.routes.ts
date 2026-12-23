import { randomUUID } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { Prisma, prisma } from "@mgl/database";
import { requireAuth } from "../../middleware/auth";
import { endpoint } from "../workforce/http";
import { WorkforceError } from "../../services/workforce/access";
import {
  assertManager,
  contractScope,
  contractSummary,
  displayName,
  member,
  notFound,
  outdated,
  summary,
} from "../../services/employment/access";
import {
  contractNumber,
  object,
  parseContract,
  parseMonthlyContractBonus,
  signature,
  termFields,
  type ContractInput,
  type TermFields,
} from "../../services/employment/terms";
import { acceptedPdf, makeDocument } from "../../services/employment/document";
import {
  defaultShift,
  parseBaseShift,
  parseLeaveCategory,
} from "../../services/employment/calendar";
import {
  monthlyPayroll,
  todayCounter,
} from "../../services/employment/payroll";
import { audit } from "../workforce/http";

const router: ExpressRouter = Router({ mergeParams: true });
router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, requireAuth);
const detailFields = {
  ...contractSummary,
  contentHash: true,
  paragraphs: true,
  terms: true,
} satisfies Prisma.EmploymentContractSelect;

router.get(
  "/",
  endpoint(async (req, res) => {
    const scope = await contractScope(req);
    const [target, rows] = await Promise.all([
      scope.self
        ? scope.caller
        : member(prisma, scope.organizationId, scope.employeeId),
      prisma.employmentContract.findMany({
        where: scope.where,
        select: contractSummary,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    ]);
    res.json({
      employeeName:
        (target && displayName(target)) ||
        rows[0]?.employeeName ||
        target?.user.email ||
        "Ажилтан",
      organizationName: scope.caller.organization.name,
      canCreate: scope.manage,
      contracts: rows.map(summary),
    });
  }),
);

router.get(
  "/defaults",
  endpoint(async (req, res) => {
    const scope = await contractScope(req);
    assertManager(scope);
    const target = await member(prisma, scope.organizationId, scope.employeeId);
    if (!target) throw new WorkforceError(404, "Идэвхтэй ажилтан олдсонгүй.");
    const last = await prisma.employmentContract.findFirst({
      where: {
        organizationId: scope.organizationId,
        state: { in: ["ACCEPTED", "AWAITING_EMPLOYEE"] },
      },
      orderBy: { createdAt: "desc" },
      select: { terms: true },
    });
    const saved = last ? object(last.terms) : {};
    const fields: TermFields = {
      employeeName: displayName(target),
      employeeAddress: target.workforceProfile?.address ?? "",
      employeePhone:
        target.workforceProfile?.phone ??
        target.user.profile?.phoneNumber ??
        "",
      representativeName: displayName(scope.caller),
      representativeTitle: scope.caller.workforceProfile?.jobTitle ?? "",
      place: "",
      workAddress: target.organization.address ?? "",
      workplace: target.organization.name,
      jobTitle: target.workforceProfile?.jobTitle ?? "",
      duties: "",
      conditions: "",
      additionalConditions: "",
      schedule: "",
      paySchedule: "",
    };
    for (const key of [
      "place",
      "workAddress",
      "workplace",
      "conditions",
      "schedule",
      "paySchedule",
    ] as const) {
      if (typeof saved[key] === "string") fields[key] = saved[key];
    }
    res.json({
      organizationName: target.organization.name,
      startsOn:
        target.workforceProfile?.hiredAt?.toISOString().slice(0, 10) ?? null,
      fields,
      baseShift: saved.baseShift ?? defaultShift,
      monthlyBonus: { amountMnt: "0.00", condition: "" },
    });
  }),
);

type Draft = Prisma.EmploymentContractGetPayload<{
  select: typeof detailFields;
}>;
function sameDraft(row: Draft, input: ContractInput) {
  const oldFields = object(row.terms);
  return (
    row.kind === input.kind &&
    row.startsOn.getTime() === input.startsOn.getTime() &&
    row.endsOn?.getTime() === input.endsOn?.getTime() &&
    row.monthlySalary.eq(input.salary) &&
    JSON.stringify(parseMonthlyContractBonus(oldFields.monthlyBonus)) ===
      JSON.stringify(input.monthlyBonus) &&
    JSON.stringify(parseBaseShift(oldFields.baseShift)) ===
      JSON.stringify(input.baseShift) &&
    (Object.keys(termFields) as (keyof TermFields)[]).every(
      (key) => (oldFields[key] ?? "") === input.fields[key],
    )
  );
}
function details(row: Draft) {
  const { baseShift, monthlyBonus, ...fields } = object(row.terms);
  return {
    ...summary(row),
    contentHash: row.contentHash,
    paragraphs: row.paragraphs,
    fields,
    baseShift,
    monthlyBonus: parseMonthlyContractBonus(monthlyBonus),
  };
}

router.post(
  "/",
  endpoint(async (req, res) => {
    const input = parseContract(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const scope = await contractScope(req, tx);
      assertManager(scope);
      if (!(await member(tx, scope.organizationId, scope.employeeId)))
        throw new WorkforceError(404, "Идэвхтэй ажилтан олдсонгүй.");
      const unique = {
        organizationId_createdById_requestKey: {
          organizationId: scope.organizationId,
          createdById: scope.caller.userId,
          requestKey: input.requestKey,
        },
      };
      const previous = await tx.employmentContract.findUnique({
        where: unique,
        select: detailFields,
      });
      const existing = (row: Draft) => {
        if (row.employeeUserId !== scope.employeeId || !sameDraft(row, input))
          throw new WorkforceError(
            409,
            "Хүсэлтийн дугаар өөр гэрээнд ашиглагдсан байна.",
          );
        return { created: false, row };
      };
      if (previous) return existing(previous);
      const id = randomUUID(),
        createdAt = new Date();
      const organizationName = scope.caller.organization.name;
      const generated = await makeDocument(
        input,
        organizationName,
        id,
        createdAt,
      );
      const made = await tx.employmentContract.createMany({
        skipDuplicates: true,
        data: {
          id,
          createdAt,
          organizationId: scope.organizationId,
          employeeUserId: scope.employeeId,
          createdById: scope.caller.userId,
          requestKey: input.requestKey,
          kind: input.kind,
          organizationName,
          employeeName: input.fields.employeeName,
          representativeName: input.fields.representativeName,
          jobTitle: input.fields.jobTitle,
          monthlySalary: input.salary,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          terms: { ...input.fields, baseShift: input.baseShift, monthlyBonus: input.monthlyBonus },
          ...generated,
        },
      });
      const row = await tx.employmentContract.findUnique({
        where: unique,
        select: detailFields,
      });
      if (!row)
        throw new WorkforceError(
          409,
          "Энэ ажилтанд шийдвэрлэгдээгүй гэрээ байна. Жагсаалтаас нээнэ үү.",
        );
      return made.count ? { created: true, row } : existing(row);
    });
    res.status(result.created ? 201 : 200).json(details(result.row));
  }),
);

router.get(
  "/payroll",
  endpoint(async (req, res) => {
    const scope = await contractScope(req, prisma, "payroll");
    res.json(await monthlyPayroll(scope, req.query.month));
  }),
);
router.get(
  "/payroll/today",
  endpoint(async (req, res) => {
    const scope = await contractScope(req, prisma, "payroll");
    res.json(await todayCounter(scope));
  }),
);

router.patch(
  "/payroll/leaves/:leaveId",
  endpoint(async (req, res) => {
    const b = object(req.body),
      category = parseLeaveCategory(b.category);
    if (b.pay !== "PAID" && b.pay !== "UNPAID")
      throw new WorkforceError(400, "Чөлөөний цалингийн нөхцөл сонгоно уу.");
    const pay = b.pay;
    await prisma.$transaction(async (tx) => {
      const scope = await contractScope(req, tx);
      assertManager(scope);
      const where = {
        id: req.params.leaveId,
        organizationId: scope.organizationId,
        userId: scope.employeeId,
        kind: "LEAVE",
        state: "APPROVED",
      };
      const before = await tx.workforceRequest.findFirst({
        where,
        select: { leaveCategory: true, leavePay: true },
      });
      if (!before) throw new WorkforceError(404, "Батлагдсан чөлөө олдсонгүй.");
      if (before.leaveCategory === category && before.leavePay === pay) return;
      if (
        before.leaveCategory !== b.previousCategory ||
        before.leavePay !== b.previousPay
      )
        outdated();
      const after = { leaveCategory: category, leavePay: pay };
      const changed = await tx.workforceRequest.updateMany({
        where: { ...where, ...before },
        data: after,
      });
      if (!changed.count) outdated();
      await audit(
        tx,
        scope.organizationId,
        scope.caller.userId,
        "LEAVE_PAY_CLASSIFIED",
        where.id,
        before,
        after,
      );
    });
    res.sendStatus(204);
  }),
);

router.get(
  "/:id",
  endpoint(async (req, res) => {
    const scope = await contractScope(req);
    const row = await prisma.employmentContract.findFirst({
      where: { ...scope.where, id: req.params.id },
      select: detailFields,
    });
    res.json(details(row ?? notFound()));
  }),
);

router.patch(
  "/:id",
  endpoint(async (req, res) => {
    const body = object(req.body);
    const input = parseContract(body);
    const hash = body.contentHash;
    const row = await prisma.$transaction(async (tx) => {
      const scope = await contractScope(req, tx);
      assertManager(scope);
      const where = {
        ...scope.where,
        id: req.params.id,
        createdById: scope.caller.userId,
        state: "DRAFT" as const,
      };
      const draft =
        (await tx.employmentContract.findFirst({
          where,
          select: detailFields,
        })) ?? notFound();
      if (draft.contentHash !== hash) outdated();
      if (body.monthlyBonus === undefined) {
        input.monthlyBonus = parseMonthlyContractBonus(object(draft.terms).monthlyBonus);
      }
      const generated = await makeDocument(
        input,
        draft.organizationName,
        draft.id,
        draft.createdAt,
      );
      const updated = await tx.employmentContract.updateMany({
        where: { ...where, contentHash: draft.contentHash },
        data: {
          kind: input.kind,
          employeeName: input.fields.employeeName,
          representativeName: input.fields.representativeName,
          jobTitle: input.fields.jobTitle,
          monthlySalary: input.salary,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          terms: { ...input.fields, baseShift: input.baseShift, monthlyBonus: input.monthlyBonus },
          ...generated,
        },
      });
      if (!updated.count) outdated();
      return tx.employmentContract.findUniqueOrThrow({
        where: { id: draft.id },
        select: detailFields,
      });
    });
    res.json(details(row));
  }),
);

router.post(
  "/:id/decision",
  endpoint(async (req, res) => {
    const body = object(req.body);
    const action = body.action;
    if (
      !["employerSign", "employeeSign", "decline", "withdraw"].includes(
        String(action),
      )
    )
      throw new WorkforceError(400, "Үйлдэл буруу байна.");
    const signing = action === "employerSign" || action === "employeeSign";
    if (signing && body.agreed !== true)
      throw new WorkforceError(400, "Гэрээг уншиж танилцсанаа чагтална уу.");
    const strokes = signing ? signature(body.signature) : undefined;
    const result = await prisma.$transaction(
      async (tx) => {
        const scope = await contractScope(req, tx);
        const actor = scope.caller.userId;
        const row =
          (await tx.employmentContract.findFirst({
            where: { ...scope.where, id: req.params.id },
            select: {
              ...detailFields,
              employerSignature: true,
              closedById: true,
            },
          })) ?? notFound();
        if (
          typeof body.contentHash !== "string" ||
          row.contentHash !== body.contentHash
        )
          outdated();
        const employer = action === "employerSign" || action === "withdraw";
        if (
          (employer &&
            (!scope.manage ||
              (action === "employerSign" && row.createdById !== actor))) ||
          (!employer && !scope.self)
        )
          throw new WorkforceError(
            403,
            "Гэрээний энэ талын өмнөөс баталгаажуулах эрхгүй.",
          );
        if (
          (action === "employerSign" && row.employerSignedAt) ||
          (action === "employeeSign" && row.state === "ACCEPTED") ||
          (row.closedById === actor &&
            ((action === "decline" && row.state === "DECLINED") ||
              (action === "withdraw" && row.state === "WITHDRAWN")))
        )
          return row;
        const now = new Date();
        let update: Prisma.EmploymentContractUpdateManyMutationInput;
        if (action === "employerSign" && row.state === "DRAFT") {
          if (!(await member(tx, scope.organizationId, scope.employeeId)))
            throw new WorkforceError(409, "Ажилтан идэвхгүй болсон байна.");
          update = {
            state: "AWAITING_EMPLOYEE",
            employerSignature: strokes,
            employerSignedAt: now,
          };
        } else if (
          action === "employeeSign" &&
          row.state === "AWAITING_EMPLOYEE" &&
          row.employerSignedAt &&
          strokes
        ) {
          const pdf = await acceptedPdf(
            row.paragraphs,
            contractNumber(row.id, row.createdAt),
            {
              name: row.representativeName,
              time: row.employerSignedAt,
              strokes: signature(row.employerSignature),
            },
            { name: row.employeeName, time: now, strokes },
          );
          update = {
            state: "ACCEPTED",
            employeeSignature: strokes,
            employeeSignedAt: now,
            signedPdf: pdf,
          };
        } else if (
          (action === "decline" && row.state === "AWAITING_EMPLOYEE") ||
          (action === "withdraw" &&
            (row.state === "DRAFT" || row.state === "AWAITING_EMPLOYEE"))
        ) {
          update = {
            state: action === "decline" ? "DECLINED" : "WITHDRAWN",
            closedById: actor,
            closedAt: now,
          };
        } else {
          return outdated();
        }
        const changed = await tx.employmentContract.updateMany({
          where: {
            id: row.id,
            organizationId: scope.organizationId,
            state: row.state,
            contentHash: row.contentHash,
          },
          data: update,
        });
        if (!changed.count) outdated();
        return tx.employmentContract.findUniqueOrThrow({
          where: { id: row.id },
          select: detailFields,
        });
      },
      { timeout: 15000 },
    );
    res.json(details(result));
  }),
);

router.get(
  "/:id/file/:format",
  endpoint(async (req, res) => {
    const scope = await contractScope(req);
    const where = { ...scope.where, id: req.params.id };
    if (req.params.format === "docx") {
      const row =
        (await prisma.employmentContract.findFirst({
          where,
          select: { document: true },
        })) ?? notFound();
      res
        .attachment("employment-contract.docx")
        .type(
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )
        .send(Buffer.from(row.document));
    } else if (req.params.format === "pdf") {
      const row = await prisma.employmentContract.findFirst({
        where: { ...where, state: "ACCEPTED" },
        select: { signedPdf: true },
      });
      if (!row?.signedPdf) notFound();
      res
        .attachment("employment-contract.pdf")
        .type("application/pdf")
        .send(Buffer.from(row.signedPdf));
    } else notFound();
  }),
);

export const employmentContractsRoutes: ExpressRouter = Router();
employmentContractsRoutes.use(
  "/business/organizations/:organizationId/members/:employeeId/employment-contracts",
  router,
);
