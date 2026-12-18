import {
  requirePaidClubWebsite,
  ClubWebsiteAccessError,
} from "../../services/mgl-club-website-access";
import { requireClubAdmin } from "./mgl-club-access";
import { Router, type Router as ExpressRouter } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { prisma } from "@mgl/database";
import { requireAuth } from "../../middleware/auth";
import {
  prepareWebsiteImage,
  storeWebsiteImage,
  websiteImageDirectory as directory,
} from "../../services/website-image";
export function createClubWebsiteMediaRouter(
  store: (name: string, bytes: Buffer) => Promise<string> = storeWebsiteImage,
): ExpressRouter {
  const router = Router(),
    upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 },
    }).single("image");
  router.post(
    "/forms/mgl-club/my-companies/:id/website/images",
    requireAuth,
    requireClubAdmin,
    rateLimit({
      windowMs: 60000,
      limit: 10,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
    async (req, res) => {
      try {
        const id = String(req.params.id);
        if (!/^[0-9a-f-]{36}$/i.test(id)) return res.sendStatus(403);
        const row = await prisma.formResponse.findFirst({
          where: { id, form: { slug: "mgl-club", isActive: true } },
        });
        const raw = row?.data;
        if (!raw || typeof raw !== "object" || Array.isArray(raw))
          return res.sendStatus(403);
        await requirePaidClubWebsite(id);
      } catch (error: unknown) {
        if (error instanceof ClubWebsiteAccessError)
          return res
            .status(403)
            .json({ message: error.message, access: error.access });
        return res
          .status(503)
          .json({ message: "Байгууллагын эрхийг шалгаж чадсангүй." });
      }
      upload(req, res, async (error: unknown) => {
        if (error || !req.file)
          return res.status(400).json({
            message:
              "JPG, PNG, WebP зураг, 10 MB хүртэл хэмжээтэй нэг файл сонгоно уу.",
          });
        let content: Buffer;
        try {
          content = await prepareWebsiteImage(req.file.buffer);
        } catch {
          return res.status(400).json({ message: "Зургийг уншиж чадсангүй." });
        }
        try {
          return res
            .status(201)
            .json({ url: await store(`${randomUUID()}.webp`, content) });
        } catch {
          return res
            .status(503)
            .json({ message: "Зураг хадгалж чадсангүй. Дахин оролдоно уу." });
        }
      });
    },
  );
  router.get("/forms/mgl-club/website-images/:name", (req, res) => {
    if (!/^[0-9a-f-]{36}\.webp$/i.test(req.params.name))
      return res.sendStatus(404);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return res.sendFile(path.join(directory, req.params.name), (error) => {
      if (error && !res.headersSent) res.sendStatus(404);
    });
  });
  return router;
}
