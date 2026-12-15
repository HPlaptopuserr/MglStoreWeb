import { randomUUID } from "node:crypto";
import {
  DeviceError,
  parseDeviceCommand,
  type DeviceAdapter,
  type DeviceCommand,
  type DeviceCommandResult,
  type DeviceEvent,
  type DeviceSnapshot,
} from "./contracts";

export type SimulationScenario =
  | "NORMAL"
  | "OFFLINE"
  | "JAMMED"
  | "RESPONSE_LOST";
interface JournalEntry {
  command: DeviceCommand;
  fingerprint: string;
  delivered: DeviceCommandResult;
  actual: DeviceCommandResult;
}

/** Test-only, process-local simulator. Never use its memory journal or scenarios
 * as a production command store or proof of payment. */
export class DeviceSimulator implements DeviceAdapter {
  private readonly devices = new Map<string, DeviceSnapshot>();
  private readonly scenarios = new Map<string, SimulationScenario>();
  private readonly journal = new Map<string, JournalEntry>();
  private readonly returnedAssets = new Set<string>();
  private readonly events = new Map<string, DeviceEvent>();

  constructor(
    devices: DeviceSnapshot[],
    private readonly now: () => number = Date.now,
  ) {
    for (const device of devices) {
      if (this.devices.has(device.id))
        throw new DeviceError("INVALID_INPUT", "Duplicate device");
      this.devices.set(device.id, structuredClone(device));
    }
  }

  private device(id: string): DeviceSnapshot {
    const device = this.devices.get(id);
    if (!device) throw new DeviceError("NOT_FOUND", "Device not found");
    return device;
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  list(): DeviceSnapshot[] {
    return [...this.devices.keys()].map((id) => this.readSnapshot(id));
  }

  private readSnapshot(id: string): DeviceSnapshot {
    const source = this.device(id);
    const device = structuredClone(source);
    device.online = device.online && this.scenarios.get(id) !== "OFFLINE";
    // Keep the last observation time when the simulated connection is offline.
    if (device.online) {
      device.observedAt = this.timestamp();
      source.observedAt = device.observedAt;
    }
    return device;
  }

  async snapshot(id: string): Promise<DeviceSnapshot> {
    return this.readSnapshot(id);
  }

  setScenario(id: string, scenario: SimulationScenario): void {
    this.device(id);
    this.scenarios.set(id, scenario);
  }

  async execute(input: DeviceCommand): Promise<DeviceCommandResult> {
    const command = parseDeviceCommand(input);
    const device = this.device(command.deviceId);
    if (device.organizationId !== command.organizationId)
      throw new DeviceError(
        "SCOPE_MISMATCH",
        "Device belongs to another organization",
      );
    const fingerprint = JSON.stringify(command);
    const previous = this.journal.get(command.id);
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new DeviceError(
          "COMMAND_CONFLICT",
          "Command ID reused with different parameters",
        );
      return structuredClone(previous.delivered);
    }
    if ((device.kind === "LOCKER") !== (command.action === "OPEN_DOOR"))
      throw new DeviceError("INVALID_ACTION", "Action unsupported by device");
    const slot = device.slots.find((item) => item.id === command.slotId);
    if (!slot) throw new DeviceError("NOT_FOUND", "Slot not found");
    const observedAt = this.timestamp();
    const scenario = this.scenarios.get(device.id) ?? "NORMAL";
    let result: DeviceCommandResult;
    const reason =
      Date.parse(command.expiresAt) <= this.now()
        ? "EXPIRED"
        : !device.online || scenario === "OFFLINE"
          ? "OFFLINE"
          : slot.doorOpen
            ? "DOOR_ALREADY_OPEN"
            : slot.quantity <= 0 || !slot.itemId
              ? "EMPTY"
              : slot.itemId !== command.expectedItemId
                ? "ITEM_CHANGED"
                : scenario === "JAMMED"
                  ? "JAMMED"
                  : null;
    if (reason) {
      result = {
        commandId: command.id,
        status: "REJECTED",
        reason,
        observedAt,
      };
    } else {
      if (device.kind === "LOCKER") slot.doorOpen = true;
      else {
        slot.quantity -= 1;
        if (device.kind === "POWERBANK")
          this.returnedAssets.delete(command.expectedItemId);
        if (!slot.quantity) slot.itemId = null;
      }
      device.observedAt = observedAt;
      result = {
        commandId: command.id,
        status: "SUCCEEDED",
        evidence: device.kind === "LOCKER" ? "DOOR_OPENED" : "DISPENSED",
        observedAt,
      };
    }
    const delivered: DeviceCommandResult =
      result.status === "SUCCEEDED" && scenario === "RESPONSE_LOST"
        ? {
            commandId: command.id,
            status: "UNKNOWN",
            reason: "RESPONSE_LOST",
            observedAt,
          }
        : result;
    this.journal.set(command.id, {
      command,
      fingerprint,
      delivered,
      actual: result,
    });
    return structuredClone(delivered);
  }

  async lookup(id: string): Promise<DeviceCommandResult | null> {
    const entry = this.journal.get(id);
    return entry ? structuredClone(entry.actual) : null;
  }

  returnPowerbank(
    eventId: string,
    deviceId: string,
    slotId: string,
    assetId: string,
  ): DeviceEvent {
    const previous = this.events.get(eventId);
    if (previous) {
      if (
        previous.type !== "POWERBANK_RETURNED" ||
        previous.deviceId !== deviceId ||
        previous.slotId !== slotId ||
        previous.assetId !== assetId
      )
        throw new DeviceError(
          "COMMAND_CONFLICT",
          "Event ID reused with different parameters",
        );
      return structuredClone(previous);
    }
    const device = this.device(deviceId);
    const slot = device.slots.find((item) => item.id === slotId);
    if (device.kind !== "POWERBANK" || !slot || slot.quantity !== 0)
      throw new DeviceError(
        "INVALID_INPUT",
        "Return requires an empty powerbank slot",
      );
    const issued = [...this.journal.values()].some((entry) => {
      const command = entry.command;
      return (
        entry.actual.status === "SUCCEEDED" &&
        entry.actual.evidence === "DISPENSED" &&
        command.expectedItemId === assetId &&
        this.device(command.deviceId).kind === "POWERBANK" &&
        command.organizationId === device.organizationId
      );
    });
    const alreadyDocked = [...this.devices.values()].some(
      (item) =>
        item.kind === "POWERBANK" &&
        item.slots.some((dock) => dock.itemId === assetId),
    );
    if (!issued || alreadyDocked || this.returnedAssets.has(assetId))
      throw new DeviceError(
        "INVALID_INPUT",
        "Asset is not an outstanding powerbank in this organization",
      );
    slot.itemId = assetId;
    slot.quantity = 1;
    this.returnedAssets.add(assetId);
    const event: DeviceEvent = {
      id: eventId,
      type: "POWERBANK_RETURNED",
      deviceId,
      slotId,
      assetId,
      observedAt: this.timestamp(),
    };
    device.observedAt = event.observedAt;
    this.events.set(eventId, event);
    return structuredClone(event);
  }

  closeDoor(deviceId: string, slotId: string): DeviceEvent {
    const device = this.device(deviceId);
    const slot = device.slots.find((item) => item.id === slotId);
    if (device.kind !== "LOCKER" || !slot || !slot.doorOpen)
      throw new DeviceError("INVALID_INPUT", "Door is not open");
    slot.doorOpen = false;
    // Closing a locker door is deliberately not evidence of item collection.
    device.observedAt = this.timestamp();
    return {
      id: randomUUID(),
      type: "DOOR_CLOSED",
      deviceId,
      slotId,
      observedAt: device.observedAt,
    };
  }
}

export function createDemoDevices(now = Date.now()): DeviceSnapshot[] {
  return (["POWERBANK", "VENDING", "LOCKER"] as const).map((kind) => ({
    id: kind.toLowerCase(),
    organizationId: "demo-org",
    kind,
    online: true,
    observedAt: new Date(now).toISOString(),
    slots: [
      {
        id: "1",
        itemId: `${kind.toLowerCase()}-item`,
        quantity: kind === "VENDING" ? 3 : 1,
        doorOpen: false,
      },
      { id: "2", itemId: null, quantity: 0, doorOpen: false },
    ],
  }));
}
