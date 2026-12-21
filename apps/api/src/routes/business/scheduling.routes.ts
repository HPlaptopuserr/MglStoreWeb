import { requestInbox } from "../../services/scheduling/request-inbox";
import { Router, type Request, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import { subject } from "../../services/organization-groups/access";
import { endpoint, param } from "../organization-groups/http";
import { canManageOrganizationTasks } from "../../services/task-assignment-policy";
import { text, GroupError } from "../../services/organization-groups/policy";
import { calendar, groupCalendar } from "../../services/scheduling/calendar";
import { createSelfPlan } from "../../services/scheduling/plans";
import {
  createRequest,
  changeRequest,
  reviewRequestedWork,
} from "../../services/scheduling/requests";
import { membership } from "../../services/scheduling/access";
import { requestPeers } from "../../services/scheduling/request-peers";
import {
  toTaskPayload,
  taskPayloadInclude,
} from "../../services/tasks/payload";
import { sendPushToUsers } from "../../services/push-notification.service";
export const schedulingRouter: ExpressRouter = Router();
schedulingRouter.use("/org/schedule", requireAuth, (req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  const selected = (req as Request & { user: AuthPayload }).user.organizationId;
  const organizationId: unknown =
    req.method === "GET" ? req.query.organizationId : req.body?.organizationId;
  if (selected && organizationId && organizationId !== selected) {
    return res
      .status(403)
      .json({ message: "Сонгосон байгууллага зөрж байна." });
  }
  next();
});
schedulingRouter.get(
  "/org/schedule/peers",
  endpoint(async (req, res) => {
    const search =
      req.query.search === undefined ? "" : text(req.query.search, 120, true);
    const cursor =
      req.query.cursor === undefined ? undefined : text(req.query.cursor);
    const groupId =
      req.query.groupId === undefined ? undefined : text(req.query.groupId);
    res.setHeader("Cache-Control", "private, no-store");
    res.json(
      await requestPeers(
        subject(req),
        text(req.query.organizationId),
        search,
        cursor,
        groupId,
      ),
    );
  }),
);
schedulingRouter.get(
  "/org/schedule/capabilities",
  endpoint(async (req, res) => {
    await membership(prisma, subject(req), text(req.query.organizationId));
    res.setHeader("Cache-Control", "no-store");
    res.json({ version: 1 });
  }),
);
schedulingRouter.get(
  "/org/schedule/group",
  endpoint(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await groupCalendar(
        subject(req),
        text(req.query.organizationId),
        text(req.query.groupId),
        req.query.from,
        req.query.to,
      ),
    );
  }),
);
schedulingRouter.get(
  "/org/schedule",
  endpoint(async (req, res) => {
    const own = text(req.query.organizationId),
      target = req.query.targetOrganizationId
        ? text(req.query.targetOrganizationId)
        : own;
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await calendar(
        subject(req),
        own,
        target,
        req.query.from,
        req.query.to,
        req.query.groupId ? text(req.query.groupId) : undefined,
      ),
    );
  }),
);
schedulingRouter.get(
  "/org/schedule/tasks/:taskId",
  endpoint(async (req, res) => {
    const actor = subject(req),
      org = text(req.query.organizationId);
    await membership(prisma, actor, org);
    const task = await prisma.organizationTask.findFirst({
      where: { id: param(req, "taskId"), organizationId: org, deletedAt: null },
      include: { ...taskPayloadInclude, scheduleRequest: true },
    });
    if (
      !task ||
      (task.calendarVisibility === "PRIVATE" && task.createdById !== actor) ||
      task.scheduleRequest
    )
      throw new GroupError(
        403,
        "Хүсэлт эсвэл хувийн ажлын дэлгэрэнгүйг энд нээхгүй.",
      );
    const member = await membership(prisma, actor, org);
    if (
      task.createdById !== actor &&
      !task.assignees.some((a) => a.userId === actor) &&
      !canManageOrganizationTasks(member.role)
    )
      throw new GroupError(403, "Ажлын дэлгэрэнгүй харах эрхгүй байна.");
    res.setHeader("Cache-Control", "no-store");
    res.json(toTaskPayload(task));
  }),
);
schedulingRouter.post(
  "/org/schedule/plans",
  endpoint(async (req, res) => {
    res
      .status(201)
      .json((await createSelfPlan(subject(req), req.body)).map(toTaskPayload));
  }),
);
schedulingRouter.get(
  "/org/schedule/requests",
  endpoint(async (req, res) => {
    const cursor = req.query.cursor ? text(req.query.cursor) : undefined;
    res.json(
      await requestInbox(subject(req), text(req.query.organizationId), cursor),
    );
  }),
);
async function notify(
  r: {
    id: string;
    requesterId: string;
    recipientId: string;
    requesterOrganizationId: string;
    recipientOrganizationId: string;
  },
  actor: string,
) {
  try {
    await sendPushToUsers({
      userIds: [actor === r.requesterId ? r.recipientId : r.requesterId],
      title: "Ажлын хүсэлт",
      body: "Хүсэлт шинэчлэгдлээ. Аппын Хүсэлтүүд хэсгээс шалгана уу.",
      data: {
        type: "schedule_request",
        requestId: r.id,
        organizationId:
          actor === r.requesterId
            ? r.recipientOrganizationId
            : r.requesterOrganizationId,
      },
    });
  } catch (error: unknown) {
    console.error("schedule request push failed", error);
  }
}
schedulingRouter.post(
  "/org/schedule/requests",
  endpoint(async (req, res) => {
    const result = await createRequest(subject(req), req.body);
    if (!result.repeated) await notify(result.request, subject(req));
    res.status(result.repeated ? 200 : 201).json(result.request);
  }),
);
schedulingRouter.patch(
  "/org/schedule/requests/:requestId",
  endpoint(async (req, res) => {
    const row = await changeRequest(
      subject(req),
      param(req, "requestId"),
      req.body,
    );
    await notify(row, subject(req));
    res.json(row);
  }),
);
schedulingRouter.post(
  "/org/schedule/requests/:requestId/review",
  endpoint(async (req, res) => {
    const row = await reviewRequestedWork(
      subject(req),
      param(req, "requestId"),
      req.body,
    );
    await notify(row, subject(req));
    res.json(row);
  }),
);
