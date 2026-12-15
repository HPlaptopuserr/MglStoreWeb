import readline from "node:readline";
import { bridgeDataDirectory, loadBridgeEnv } from "./bridge-config";
import { enrollDevice } from "./device-diagnostics";

async function main(): Promise<void> {
  loadBridgeEnv();
  const prompt = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    console.log(
      "Admin > Partner > Kass holboh > Device: copy the one-time link.",
    );
    const input = await new Promise<string>((resolve) =>
      prompt.question("Device connection link or code: ", resolve),
    );
    const device = await enrollDevice(
      bridgeDataDirectory(),
      input,
      process.env.BRIDGE_API_URL,
    );
    console.log(
      `Device connected to register ${device.registerId}. Reboot after installation to verify automatic startup.`,
    );
  } finally {
    prompt.close();
  }
}
void main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Device enrollment failed",
  );
  process.exitCode = 1;
});
