import {
  Router,
  type Request,
  type Response,
  type Router as ExpressRouter,
} from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import {
  parseProjectProgressContent,
  projectContentAssets,
  REFERENCE_PROJECT_SLUG,
  type ProjectProgressContent,
  type ProjectProgressState,
} from "@mgl/types";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import {
  canEditReferenceProgress,
  readReferenceProgress,
  saveReferenceProgress,
  ProjectProgressConflict,
} from "../../services/building/reference-progress";
import {
  uploadWebsiteImage,
  isStoredWebsiteImage,
  WebsiteImageInputError,
} from "../../services/website-image";

interface Services {
  canEdit: (userId: string, slug: string) => Promise<boolean>;
  read: () => Promise<ProjectProgressState>;
  save: (
    content: ProjectProgressContent,
    version: number,
  ) => Promise<ProjectProgressState>;
  upload: (bytes: Buffer) => Promise<string>;
  validImage: (url: string) => boolean;
}
const services: Services = {
  canEdit: canEditReferenceProgress,
  read: readReferenceProgress,
  save: saveReferenceProgress,
  upload: uploadWebsiteImage,
  validImage: isStoredWebsiteImage,
};

export function createReferenceProgressRouter(
  deps: Services = services,
): ExpressRouter {
  const router = Router();
  const limit = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 },
  }).single("image");
  async function permitted(req: Request, res: Response) {
    const user = (req as Request & { user: AuthPayload }).user;
    if (await deps.canEdit(user.userId, String(req.params.slug))) return true;
    res
      .status(403)
      .json({
        message: "Энэ төслийн мэдээллийг зөвхөн төслийн эзэмшигч засах эрхтэй.",
      });
    return false;
  }
  router.use("/reference-projects", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.get("/reference-projects/mine", requireAuth, async (req, res) => {
    try {
      const user = (req as Request & { user: AuthPayload }).user;
      const allowed = await deps.canEdit(user.userId, REFERENCE_PROJECT_SLUG);
      return res.json({
        projects: allowed
          ? [
              {
                slug: REFERENCE_PROJECT_SLUG,
                title: "MGL Plaza",
                role: "OWNER",
              },
            ]
          : [],
      });
    } catch {
      return res
        .status(503)
        .json({ message: "Төслийн эрхийг шалгаж чадсангүй." });
    }
  });
  router.get("/reference-projects/:slug", async (req, res) => {
    if (req.params.slug !== REFERENCE_PROJECT_SLUG) return res.sendStatus(404);
    try {
      return res.json(await deps.read());
    } catch {
      return res.status(503).json({ message: "Төслийн мэдээлэл ачаалсангүй." });
    }
  });
  router.patch(
    "/reference-projects/:slug",
    requireAuth,
    limit,
    async (req, res) => {
      try {
        if (!(await permitted(req, res))) return;
        const body: unknown = req.body;
        if (!body || typeof body !== "object" || Array.isArray(body))
          return res
            .status(400)
            .json({ message: "Мэдээллийн бүтэц буруу байна." });
        const row = body as Record<string, unknown>,
          content = parseProjectProgressContent(row.content),
          version = row.version;
        if (
          !content ||
          typeof version !== "number" ||
          !Number.isSafeInteger(version) ||
          version < 0 ||
          [
            ...content.photos.map((photo) => photo.imageUrl),
            content.heroImageUrl,
            content.aboutImageUrl,
            ...content.sections.map((section) => section.imageUrl),
          ].some(
            (url) =>
              url &&
              !projectContentAssets.some((asset) => asset === url) &&
              !deps.validImage(url),
          )
        )
          return res
            .status(400)
            .json({
              message:
                "Төслийн мэдээлэл, зургийн тайлбар болон огноог шалгана уу.",
            });
        return res.json(await deps.save(content, version));
      } catch (error: unknown) {
        if (error instanceof ProjectProgressConflict)
          return res.status(409).json({ message: error.message });
        return res
          .status(503)
          .json({ message: "Хадгалж чадсангүй. Дахин оролдоно уу." });
      }
    },
  );
  router.post(
    "/reference-projects/:slug/images",
    requireAuth,
    limit,
    async (req, res) => {
      try {
        if (!(await permitted(req, res))) return;
      } catch {
        return res
          .status(503)
          .json({ message: "Төслийн эрхийг шалгаж чадсангүй." });
      }
      upload(req, res, async (error: unknown) => {
        if (error || !req.file)
          return res
            .status(400)
            .json({
              message: "JPG, PNG, WebP · 10 MB хүртэл нэг зураг сонгоно уу.",
            });
        try {
          return res
            .status(201)
            .json({ url: await deps.upload(req.file.buffer) });
        } catch (cause: unknown) {
          if (cause instanceof WebsiteImageInputError)
            return res.status(400).json({ message: cause.message });
          return res
            .status(503)
            .json({ message: "Зургийг хадгалж чадсангүй. Дахин оролдоно уу." });
        }
      });
    },
  );
  return router;
}
