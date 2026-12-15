import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { postJson, secureApiUrl } from "./bridge-http";
import { assertPairingSafe, stableDeviceId } from "./bridge-pairing";

export interface DeviceDesiredConfig {
  configurationFingerprint: string;
  ebarimtEnabled: boolean;
  posApiUrl: string;
  expectedPosNo: string | null;
  expectedMerchantTin: string | null;
  printerRequired: boolean;
}
export interface DeviceCredentials {
  enrollmentId: string;
  organizationId: string;
  registerId: string;
  deviceId: string;
  generation: number;
  secret: string;
  apiUrl: string;
  enrolledAt: string;
  enrolledBootAt: number;
  enrolledSoftwareVersion: string;
  desiredConfig: DeviceDesiredConfig;
}
export interface DeviceCheck {
  kind:
    | "DEVICE_HEALTH"
    | "STARTUP_VERIFIED"
    | "POSAPI_MERCHANT"
    | "PRINTER_READY";
  result: "PASS" | "FAIL" | "WAITING" | "UNKNOWN";
  code?: string;
  facts?: { posNo?: string; merchantTins?: string[]; version?: string };
}
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const credentialsPath = (directory: string) =>
  path.join(directory, "device-credentials.json");

export function writeDevicePrivateJson(filename: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = `${filename}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  const descriptor = fs.openSync(temporary, "wx", 0o600);
  try {
    fs.writeFileSync(descriptor, JSON.stringify(value));
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  fs.renameSync(temporary, filename);
}
export function parseDeviceDesiredConfig(value: unknown): DeviceDesiredConfig {
  const config = record(value);
  if (
    !config ||
    typeof config.configurationFingerprint !== "string" ||
    !config.configurationFingerprint ||
    typeof config.ebarimtEnabled !== "boolean" ||
    typeof config.printerRequired !== "boolean" ||
    typeof config.posApiUrl !== "string" ||
    !(
      config.expectedPosNo === null || typeof config.expectedPosNo === "string"
    ) ||
    !(
      config.expectedMerchantTin === null ||
      typeof config.expectedMerchantTin === "string"
    )
  )
    throw new Error("Invalid device configuration");
  return config as unknown as DeviceDesiredConfig;
}
export function readDeviceCredentials(
  directory: string,
): DeviceCredentials | null {
  const filename = credentialsPath(directory);
  if (!fs.existsSync(filename)) return null;
  const value = record(
    JSON.parse(fs.readFileSync(filename, "utf8")) as unknown,
  );
  if (
    !value ||
    ![
      "enrollmentId",
      "organizationId",
      "registerId",
      "deviceId",
      "apiUrl",
      "enrolledAt",
    ].every((key) => typeof value[key] === "string") ||
    typeof value.secret !== "string" ||
    !/^[a-f0-9]{64}$/i.test(value.secret) ||
    !Number.isSafeInteger(value.generation) ||
    Number(value.generation) < 1 ||
    typeof value.enrolledBootAt !== "number" ||
    typeof value.enrolledSoftwareVersion !== "string"
  )
    throw new Error("Device credentials damaged; reconnect from Admin");
  secureApiUrl(String(value.apiUrl));
  parseDeviceDesiredConfig(value.desiredConfig);
  return value as unknown as DeviceCredentials;
}
export function parseDeviceEnrollmentInput(
  raw: string,
  defaultApiUrl = "https://mgl-api.onrender.com/api",
) {
  let code = raw.trim();
  let apiUrl = defaultApiUrl.replace(/\/+$/, "");
  if (/^https?:\/\//i.test(code)) {
    const activation = new URL(code);
    code = decodeURIComponent(activation.hash.slice(1));
    activation.hash = "";
    secureApiUrl(activation.toString());
    if (!activation.pathname.endsWith("/pos/devices/enroll"))
      throw new Error("Invalid device enrollment link");
    apiUrl = activation.toString().replace(/\/pos\/devices\/enroll$/, "");
  }
  secureApiUrl(apiUrl);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(code.replace(/-/g, "")))
    throw new Error("Enter the one-time device code from Admin");
  return { code, apiUrl };
}
export const bootAt = () =>
  Math.round((Date.now() - os.uptime() * 1000) / 1000) * 1000;
export const softwareVersion = (): string => {
  const value = record(
    JSON.parse(
      fs.readFileSync(path.join(__dirname, "../package.json"), "utf8"),
    ) as unknown,
  );
  if (typeof value?.version !== "string" || !value.version)
    throw new Error("Missing device build version");
  return value.version;
};
export async function enrollDevice(
  directory: string,
  raw: string,
  defaultApiUrl?: string,
): Promise<DeviceCredentials> {
  assertPairingSafe(directory);
  const { code, apiUrl } = parseDeviceEnrollmentInput(raw, defaultApiUrl);
  const deviceId = stableDeviceId(directory);
  const response = await postJson(`${apiUrl}/pos/devices/enroll`, {
    code,
    deviceId,
    softwareVersion: softwareVersion(),
  });
  const value = record(response.data);
  if (response.status !== 200 && response.status !== 201)
    throw new Error(
      typeof value?.message === "string"
        ? value.message.slice(0, 200)
        : "Device enrollment failed",
    );
  if (
    !value ||
    typeof value.enrollmentId !== "string" ||
    typeof value.organizationId !== "string" ||
    typeof value.registerId !== "string" ||
    value.deviceId !== deviceId ||
    !Number.isSafeInteger(value.generation) ||
    Number(value.generation) < 1 ||
    typeof value.secret !== "string" ||
    !/^[a-f0-9]{64}$/i.test(value.secret)
  )
    throw new Error("Invalid device enrollment response");
  const credentials: DeviceCredentials = {
    enrollmentId: value.enrollmentId,
    organizationId: value.organizationId,
    registerId: value.registerId,
    deviceId,
    generation: Number(value.generation),
    secret: value.secret,
    apiUrl,
    enrolledAt: new Date().toISOString(),
    enrolledBootAt: bootAt(),
    enrolledSoftwareVersion: softwareVersion(),
    desiredConfig: parseDeviceDesiredConfig(value.desiredConfig),
  };
  assertPairingSafe(directory);
  writeDevicePrivateJson(credentialsPath(directory), credentials);
  return credentials;
}

/** Diagnostics can only probe the fixed loopback PosAPI info path. No redirects or arbitrary URLs. */
export function loopbackPosApiUrl(raw: string): URL {
  const url = new URL(raw);
  if (
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new Error("PosAPI URL must be a loopback HTTP origin");
  url.pathname = "/rest/info";
  return url;
}
export function posApiMerchantCheck(
  value: unknown,
  desired: DeviceDesiredConfig,
): DeviceCheck {
  const info = record(value);
  const posNo =
    typeof info?.posNo === "string" || typeof info?.posNo === "number"
      ? String(info.posNo)
      : "";
  const merchants = Array.isArray(info?.merchants) ? info.merchants : [];
  const merchantTins = merchants
    .map(record)
    .map((item) => item?.tin)
    .filter((tin): tin is string => typeof tin === "string")
    .slice(0, 64);
  const facts = {
    posNo: posNo.slice(0, 32),
    merchantTins: merchantTins.map((tin) => tin.slice(0, 32)),
    version: typeof info?.version === "string" ? info.version.slice(0, 40) : "",
  };
  if (!desired.expectedPosNo || !desired.expectedMerchantTin)
    return {
      kind: "POSAPI_MERCHANT",
      result: "WAITING",
      code: "MERCHANT_CONFIGURATION_REQUIRED",
      facts,
    };
  return posNo === desired.expectedPosNo &&
    merchantTins.includes(desired.expectedMerchantTin)
    ? { kind: "POSAPI_MERCHANT", result: "PASS", facts }
    : {
        kind: "POSAPI_MERCHANT",
        result: "FAIL",
        code: "MERCHANT_MISMATCH",
        facts,
      };
}
export function readPosApiInfo(raw: string): Promise<unknown> {
  const url = loopbackPosApiUrl(raw);
  return new Promise((resolve, reject) => {
    const req = http.get(
      url,
      { headers: { Accept: "application/json" } },
      (response) => {
        const buffers: Buffer[] = [];
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 65_536)
            response.destroy(new Error("PosAPI response too large"));
          else buffers.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () => {
          try {
            if (response.statusCode !== 200)
              throw new Error("PosAPI unavailable");
            resolve(
              JSON.parse(Buffer.concat(buffers).toString("utf8")) as unknown,
            );
          } catch (error: unknown) {
            reject(error);
          }
        });
      },
    );
    const timer = setTimeout(
      () => req.destroy(new Error("PosAPI timeout")),
      4_000,
    );
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
  });
}
export function parseWindowsPrinterStatus(value: unknown): DeviceCheck {
  const status = record(value);
  if (
    status?.spoolerRunning === true &&
    status.defaultPrinterConfigured === true
  )
    return { kind: "PRINTER_READY", result: "PASS" };
  if (
    typeof status?.spoolerRunning !== "boolean" ||
    typeof status.defaultPrinterConfigured !== "boolean"
  )
    return {
      kind: "PRINTER_READY",
      result: "UNKNOWN",
      code: "PRINTER_STATUS_UNAVAILABLE",
    };
  return {
    kind: "PRINTER_READY",
    result: "FAIL",
    code: status.spoolerRunning
      ? "PRINTER_NO_DEFAULT"
      : "PRINTER_SPOOLER_STOPPED",
  };
}
const printerCommand =
  "$ErrorActionPreference='Stop'; $s=Get-Service -Name Spooler; $p=@(Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Default -eq $true }); @{ spoolerRunning=($s.Status -eq 'Running'); defaultPrinterConfigured=($p.Count -gt 0) } | ConvertTo-Json -Compress";
function runWindowsPrinterProbe(): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", printerCommand],
      { timeout: 4_000, maxBuffer: 8_192, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    ),
  );
}
/** Read-only Spooler/default-printer observation; never emits a print command or claims paper printed. */
export async function readPrinterCheck(
  platform = process.platform,
  run: () => Promise<string> = runWindowsPrinterProbe,
): Promise<DeviceCheck> {
  if (platform !== "win32")
    return {
      kind: "PRINTER_READY",
      result: "UNKNOWN",
      code: "PRINTER_PLATFORM_UNSUPPORTED",
    };
  try {
    return parseWindowsPrinterStatus(JSON.parse(await run()) as unknown);
  } catch {
    return {
      kind: "PRINTER_READY",
      result: "UNKNOWN",
      code: "PRINTER_STATUS_UNAVAILABLE",
    };
  }
}

export class DeviceReporter {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private revoked = false;
  constructor(
    private readonly directory: string,
    private readonly credentials: DeviceCredentials,
  ) {}
  start(): void {
    void this.sendNow();
    this.timer = setInterval(() => {
      void this.sendNow();
    }, 60_000);
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  async sendNow(): Promise<boolean> {
    if (this.busy || this.revoked) return false;
    this.busy = true;
    try {
      const desired = this.credentials.desiredConfig;
      const version = softwareVersion();
      const startupFile = path.join(
        this.directory,
        `device-startup-${crypto.createHash("sha256").update(`${this.credentials.enrollmentId}:${version}`).digest("hex")}.json`,
      );
      if (!fs.existsSync(startupFile))
        writeDevicePrivateJson(
          startupFile,
          version === this.credentials.enrolledSoftwareVersion
            ? this.credentials.enrolledBootAt
            : bootAt(),
        );
      const startupBaseline: unknown = JSON.parse(
        fs.readFileSync(startupFile, "utf8"),
      ) as unknown;
      const startupVerified =
        typeof startupBaseline === "number" &&
        Number.isFinite(startupBaseline) &&
        bootAt() > startupBaseline + 10_000 &&
        process.env.MGL_DEVICE_AUTOSTART === "1";
      const checks: DeviceCheck[] = [
        { kind: "DEVICE_HEALTH", result: "PASS" },
        {
          kind: "STARTUP_VERIFIED",
          result: startupVerified ? "PASS" : "WAITING",
          ...(startupVerified ? {} : { code: "REBOOT_REQUIRED" }),
        },
      ];
      if (desired.printerRequired) checks.push(await readPrinterCheck());
      if (desired.ebarimtEnabled) {
        try {
          checks.push(
            posApiMerchantCheck(
              await readPosApiInfo(desired.posApiUrl),
              desired,
            ),
          );
        } catch {
          checks.push({
            kind: "POSAPI_MERCHANT",
            result: "FAIL",
            code: "POSAPI_UNREACHABLE",
          });
        }
      }
      const sequenceFile = path.join(
        this.directory,
        `device-sequence-${this.credentials.enrollmentId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`,
      );
      let prior: unknown = 0;
      if (fs.existsSync(sequenceFile))
        prior = JSON.parse(fs.readFileSync(sequenceFile, "utf8")) as unknown;
      if (!Number.isSafeInteger(prior) || Number(prior) < 0)
        throw new Error("Device sequence damaged");
      const sequence = Number(prior) + 1;
      // Reserve before send so a crash/restart cannot reuse a server-accepted sequence.
      writeDevicePrivateJson(sequenceFile, sequence);
      const body = JSON.stringify({
        schemaVersion: 1,
        reportId: crypto.randomUUID(),
        sequence,
        enrollmentId: this.credentials.enrollmentId,
        enrollmentGeneration: this.credentials.generation,
        deviceId: this.credentials.deviceId,
        observedAt: new Date().toISOString(),
        softwareVersion: softwareVersion(),
        configurationFingerprint: desired.configurationFingerprint,
        checks,
      });
      const signature = crypto
        .createHmac("sha256", this.credentials.secret)
        .update(body)
        .digest("hex");
      const response = await postJson(
        `${this.credentials.apiUrl}/pos/devices/report`,
        { body, signature },
      );
      if (response.status === 401 || response.status === 410) {
        this.revoked = true;
        this.stop();
        console.warn("[device] Enrollment revoked; reconnect from Admin.");
        return false;
      }
      if (response.status !== 200 && response.status !== 202) return false;
      const config = record(response.data)?.desiredConfig;
      if (config) {
        const next = parseDeviceDesiredConfig(config);
        const current = readDeviceCredentials(this.directory);
        if (
          current?.enrollmentId === this.credentials.enrollmentId &&
          current.generation === this.credentials.generation
        ) {
          this.credentials.desiredConfig = next;
          writeDevicePrivateJson(
            credentialsPath(this.directory),
            this.credentials,
          );
        }
      }
      return true;
    } catch {
      console.warn(
        "[device] Diagnostic report unavailable; retrying without changing payment state.",
      );
      return false;
    } finally {
      this.busy = false;
    }
  }
}
