/** Vendor-neutral hardware boundary. Payment and customer authorization belong
 * to the calling application; a QR code must never authorize a command. */
export type DeviceKind = "POWERBANK" | "VENDING" | "LOCKER";
export type DeviceAction = "DISPENSE" | "OPEN_DOOR";

export interface DeviceSlot {
  id: string;
  itemId: string | null;
  quantity: number;
  doorOpen: boolean;
}

export interface DeviceSnapshot {
  id: string;
  organizationId: string;
  kind: DeviceKind;
  online: boolean;
  observedAt: string;
  slots: DeviceSlot[];
}

export interface DeviceCommand {
  id: string;
  organizationId: string;
  deviceId: string;
  slotId: string;
  action: DeviceAction;
  expectedItemId: string;
  expiresAt: string;
}

export type DeviceCommandResult =
  | {
      commandId: string;
      status: "SUCCEEDED";
      evidence: "DISPENSED" | "DOOR_OPENED";
      observedAt: string;
    }
  | {
      commandId: string;
      status: "REJECTED";
      reason:
        | "OFFLINE"
        | "EXPIRED"
        | "EMPTY"
        | "ITEM_CHANGED"
        | "JAMMED"
        | "DOOR_ALREADY_OPEN";
      observedAt: string;
    }
  | {
      commandId: string;
      status: "UNKNOWN";
      reason: "RESPONSE_LOST";
      observedAt: string;
    };

export interface DeviceAdapter {
  snapshot(deviceId: string): Promise<DeviceSnapshot>;
  /** Retry only with the original ID and identical payload. An UNKNOWN result
   * requires lookup/reconciliation, never a replacement dispense command. */
  execute(command: DeviceCommand): Promise<DeviceCommandResult>;
  lookup(commandId: string): Promise<DeviceCommandResult | null>;
}

export type DeviceEvent =
  | {
      id: string;
      type: "POWERBANK_RETURNED";
      deviceId: string;
      slotId: string;
      assetId: string;
      observedAt: string;
    }
  | {
      id: string;
      type: "DOOR_CLOSED";
      deviceId: string;
      slotId: string;
      observedAt: string;
    };

export class DeviceError extends Error {
  constructor(
    readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "SCOPE_MISMATCH"
      | "COMMAND_CONFLICT"
      | "INVALID_ACTION",
    message: string,
  ) {
    super(message);
    this.name = "DeviceError";
  }
}

export function parseDeviceCommand(value: unknown): DeviceCommand {
  if (!value || typeof value !== "object")
    throw new DeviceError("INVALID_INPUT", "Command must be an object");
  const row = value as Record<string, unknown>;
  const fields = [
    "id",
    "organizationId",
    "deviceId",
    "slotId",
    "expectedItemId",
  ] as const;
  for (const field of fields)
    if (
      typeof row[field] !== "string" ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(row[field])
    )
      throw new DeviceError("INVALID_INPUT", `Invalid ${field}`);
  if (row.action !== "DISPENSE" && row.action !== "OPEN_DOOR")
    throw new DeviceError("INVALID_INPUT", "Invalid action");
  if (
    typeof row.expiresAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(row.expiresAt) ||
    !Number.isFinite(Date.parse(row.expiresAt))
  )
    throw new DeviceError(
      "INVALID_INPUT",
      "expiresAt must be a UTC ISO timestamp",
    );
  const canonicalExpiry = new Date(row.expiresAt).toISOString();
  if (
    canonicalExpiry !==
    row.expiresAt.replace(/Z$/, row.expiresAt.includes(".") ? "Z" : ".000Z")
  )
    throw new DeviceError(
      "INVALID_INPUT",
      "expiresAt is not a valid calendar date",
    );
  return {
    id: String(row.id),
    organizationId: String(row.organizationId),
    deviceId: String(row.deviceId),
    slotId: String(row.slotId),
    action: row.action,
    expectedItemId: String(row.expectedItemId),
    expiresAt: row.expiresAt,
  };
}
