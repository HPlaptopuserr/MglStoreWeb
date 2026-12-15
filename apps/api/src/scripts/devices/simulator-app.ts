import express, { type ErrorRequestHandler, type Express } from "express";
import {
  DeviceError,
  parseDeviceCommand,
} from "../../services/devices/contracts";
import {
  createDemoDevices,
  DeviceSimulator,
} from "../../services/devices/simulator";

/** This app is intentionally separate from src/index.ts. It has no credentials,
 * payment endpoints, real hardware adapters, or production database connection. */
export function createDeviceSimulatorApp(
  simulator = new DeviceSimulator(createDemoDevices()),
): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-MGL-Mode", "SIMULATION");
    if (req.method !== "GET" && req.header("X-MGL-Simulator") !== "1") {
      res
        .status(403)
        .json({ mode: "SIMULATION", message: "X-MGL-Simulator: 1 required" });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "8kb" }));
  app.get("/", (_req, res) => {
    res.json({
      mode: "SIMULATION",
      persistence: "MEMORY_ONLY",
      payments: false,
      endpoints: [
        "GET /devices",
        "GET /devices/:id",
        "POST /commands",
        "GET /commands/:id",
        "POST /devices/:id/scenario",
        "POST /returns",
        "POST /devices/:id/close-door",
      ],
    });
  });
  app.get("/devices", (_req, res) => {
    res.json(simulator.list());
  });
  app.get("/devices/:id", async (req, res) => {
    res.json(await simulator.snapshot(req.params.id));
  });
  app.post("/commands", async (req, res) => {
    const body: unknown = req.body;
    res.json(await simulator.execute(parseDeviceCommand(body)));
  });
  app.get("/commands/:id", async (req, res) => {
    const result = await simulator.lookup(req.params.id);
    if (!result) {
      res.status(404).json({ message: "Command not found" });
      return;
    }
    res.json(result);
  });
  app.post("/devices/:id/scenario", (req, res) => {
    const row = objectBody(req.body as unknown);
    const scenario = row.scenario;
    if (
      scenario !== "NORMAL" &&
      scenario !== "OFFLINE" &&
      scenario !== "JAMMED" &&
      scenario !== "RESPONSE_LOST"
    )
      throw new DeviceError("INVALID_INPUT", "Invalid scenario");
    simulator.setScenario(req.params.id, scenario);
    res.json({ scenario });
  });
  app.post("/returns", (req, res) => {
    const row = objectBody(req.body as unknown);
    res.json(
      simulator.returnPowerbank(
        identifier(row, "eventId"),
        identifier(row, "deviceId"),
        identifier(row, "slotId"),
        identifier(row, "assetId"),
      ),
    );
  });
  app.post("/devices/:id/close-door", (req, res) => {
    const row = objectBody(req.body as unknown);
    res.json(simulator.closeDoor(req.params.id, identifier(row, "slotId")));
  });
  const errorHandler: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    _next,
  ) => {
    if (error instanceof DeviceError) {
      const status =
        error.code === "NOT_FOUND"
          ? 404
          : error.code === "SCOPE_MISMATCH"
            ? 403
            : error.code === "COMMAND_CONFLICT"
              ? 409
              : 400;
      res.status(status).json({ code: error.code, message: error.message });
      return;
    }
    if (error instanceof SyntaxError) {
      res.status(400).json({ code: "INVALID_INPUT", message: "Invalid JSON" });
      return;
    }
    if (
      error &&
      typeof error === "object" &&
      "status" in error &&
      error.status === 413
    ) {
      res
        .status(413)
        .json({ code: "INVALID_INPUT", message: "Body too large" });
      return;
    }
    res.status(500).json({ message: "Simulator error" });
  };
  app.use(errorHandler);
  return app;
}

function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new DeviceError("INVALID_INPUT", "JSON object required");
  return value as Record<string, unknown>;
}

function identifier(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(value))
    throw new DeviceError("INVALID_INPUT", `Invalid ${key}`);
  return value;
}
