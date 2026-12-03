import { type Request, type Response, type NextFunction } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { prisma, Prisma } from "@mgl/database";
import { type AuthPayload } from "../../middleware/auth";
import { SohError } from "../../services/soh/policy";

export const authOf = (req: Request) => (req as Request & { user: AuthPayload }).user;

export function handler(
  operation: (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void operation(req, res, next).catch((error: unknown) => {
      if (error instanceof SohError)
        return res.status(error.status).json({ message: error.message });
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        return res.status(409).json({
          message:
            "Ижил регистр, байр, тоот эсвэл нэхэмжлэл бүртгэлтэй байна.",
        });
      return next(error);
    });
  };
}

export function memberScope(userId: string): Prisma.SohAssociationWhereInput {
  return {
    organization: {
      deletedAt: null,
      status: "ACTIVE",
      members: {
        some: {
          userId,
          role: "OWNER",
          isActive: true,
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
      },
    },
  };
}

export async function associationFor(req: Request) {
  const association = await prisma.sohAssociation.findFirst({
    where: { id: String(req.params.id), ...memberScope(authOf(req).userId) },
    include: {
      organization: {
        select: { id: true, name: true, taxId: true, phone: true },
      },
    },
  });
  if (!association)
    throw new SohError(404, "СӨХ олдсонгүй эсвэл удирдах эрхгүй байна.");
  return association;
}

export const privateAssociation: Prisma.SohAssociationWhereInput = {
  organization: { deletedAt: null, status: "ACTIVE" },
};

export const limits = () =>
  rateLimit({
    windowMs: 60_000,
    limit: 60,
    keyGenerator: (req) => {
      const auth = (req as Request & { user?: AuthPayload }).user;
      return auth ? `soh:${auth.userId}` : ipKeyGenerator(req.ip || "");
    },
    standardHeaders: "draft-7",
    legacyHeaders: false,
  });
