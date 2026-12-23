import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { requireAuth } from "../../middleware/auth";
import { authenticated } from "../../services/workforce/access";
import { endpoint } from "../workforce/http";
import {
  compensationScope,
  readCompensation,
  recordCompensation,
  saveCompensation,
} from "../../services/employment/employee-compensation";

export const employeeCompensationRoutes: ExpressRouter = Router();
const path =
  "/business/organizations/:organizationId/members/:employeeId/compensation";
employeeCompensationRoutes.use(path, requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
employeeCompensationRoutes.get(
  path,
  endpoint(async (req, res) => {
    const result = await prisma.$transaction(
      async (tx) => {
        const context = await compensationScope(req, tx);
        return readCompensation(tx, context, req.query.month);
      },
      { isolationLevel: "RepeatableRead", timeout: 15000 },
    );
    res.json(result);
  }),
);
employeeCompensationRoutes.put(
  path,
  endpoint(async (req, res) => {
    const result = await prisma.$transaction(
      async (tx) => {
        const context = await compensationScope(req, tx);
        return saveCompensation(
          tx,
          context,
          req.body,
          authenticated(req).userId,
        );
      },
      { isolationLevel: "Serializable", timeout: 15000 },
    );
    res.json(result);
  }),
);
employeeCompensationRoutes.put(
  `${path}/records/:month`,
  endpoint(async (req, res) => {
    const result = await prisma.$transaction(
      async (tx) => {
        const context = await compensationScope(req, tx);
        return recordCompensation(
          tx,
          context,
          req.body,
          req.params.month,
          authenticated(req).userId,
        );
      },
      { isolationLevel: "Serializable", timeout: 15000 },
    );
    res.json(result);
  }),
);
