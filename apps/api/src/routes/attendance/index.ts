import { Router, type Router as ExpressRouter } from "express";
import attendanceRouter from "./attendance.routes";
import mealResponseRouter from "./meal-response.routes";

export const attendanceRoutes: ExpressRouter = Router();
attendanceRoutes.use(attendanceRouter, mealResponseRouter);
