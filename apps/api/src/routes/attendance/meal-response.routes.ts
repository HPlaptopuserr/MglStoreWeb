import { Router, type Request, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import { resolveAttendanceContext } from "./attendance.routes";
import { mealDay, MEAL_RESPONSE_GROUP_ID } from "./meal-response.policy";

const router: ExpressRouter = Router();

async function canAnswerMeal(context: {
  enabled: boolean;
  organizationId: string;
}) {
  if (!context.enabled) return false;
  const company = await prisma.groupCompany.findFirst({
    where: {
      groupId: MEAL_RESPONSE_GROUP_ID,
      organizationId: context.organizationId,
      disconnectedAt: null,
    },
    select: { id: true },
  });
  return company !== null;
}

router.get("/attendance/meal-response", requireAuth, async (req, res) => {
  try {
    const actor = (req as Request & { user: AuthPayload }).user;
    const context = await resolveAttendanceContext(actor, res);
    if (!context)
      return res
        .status(403)
        .json({ message: "Байгууллага холбогдоогүй байна" });
    const day = mealDay();
    if (!(await canAnswerMeal(context))) {
      return res.json({ date: day.key, eligible: false, willEat: null });
    }
    const response = await prisma.dailyMealResponse.findUnique({
      where: {
        organizationId_userId_date: {
          organizationId: context.organizationId,
          userId: context.userId,
          date: day.date,
        },
      },
      select: { willEat: true },
    });
    return res.json({
      date: day.key,
      eligible: true,
      willEat: response?.willEat ?? null,
    });
  } catch (error) {
    console.error("get daily meal response error", error);
    return res
      .status(500)
      .json({ message: "Хоолны сонголтыг ачаалж чадсангүй" });
  }
});

router.post("/attendance/meal-response", requireAuth, async (req, res) => {
  try {
    const actor = (req as Request & { user: AuthPayload }).user;
    const context = await resolveAttendanceContext(actor, res);
    if (!context)
      return res
        .status(403)
        .json({ message: "Байгууллага холбогдоогүй байна" });
    if (!(await canAnswerMeal(context))) {
      return res
        .status(403)
        .json({ message: "Хоолны асуулгад хариулах эрхгүй байна." });
    }
    const body: { willEat?: unknown; date?: unknown } = req.body;
    if (!body || typeof body.willEat !== "boolean") {
      return res
        .status(400)
        .json({ message: "Иднэ эсвэл идэхгүй гэсэн сонголт шаардлагатай" });
    }
    const day = mealDay();
    if (body.date !== day.key) {
      return res.status(409).json({
        message: "Өдөр солигдсон байна. Хоолны сонголтоо дахин нээнэ үү.",
      });
    }
    const attendance = await prisma.attendanceRecord.findFirst({
      where: {
        organizationId: context.organizationId,
        userId: context.userId,
        clockIn: { gte: day.attendanceFrom, lt: day.attendanceTo },
      },
      select: { id: true },
    });
    if (!attendance) {
      return res.status(409).json({
        message: "Эхлээд өнөөдрийн ирсэн цагаа серверт бүртгүүлнэ үү.",
      });
    }
    const response = await prisma.dailyMealResponse.upsert({
      where: {
        organizationId_userId_date: {
          organizationId: context.organizationId,
          userId: context.userId,
          date: day.date,
        },
      },
      create: {
        organizationId: context.organizationId,
        userId: context.userId,
        date: day.date,
        willEat: body.willEat,
      },
      update: { willEat: body.willEat },
      select: { willEat: true },
    });
    return res.json({
      date: day.key,
      eligible: true,
      willEat: response.willEat,
    });
  } catch (error) {
    console.error("save daily meal response error", error);
    return res
      .status(500)
      .json({ message: "Хоолны сонголтыг хадгалж чадсангүй" });
  }
});

export default router;
