import { createDeviceSimulatorApp } from "./simulator-app";

if (process.env.NODE_ENV === "production") {
  throw new Error("Device simulator is available only for local development");
}
const server = createDeviceSimulatorApp().listen(4310, "127.0.0.1", () => {
  console.log(
    "Device SIMULATOR: http://127.0.0.1:4310 (memory only; no real payments or hardware)",
  );
});
server.on("error", (error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    server.close();
  });
