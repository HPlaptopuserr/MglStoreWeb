import type { DeferredCardCheckout, MinuTerminalBlock } from "@mgl/types";

/** Financial reconciliation can stay pending after the terminal itself is released. */
export function isDeferredTerminalBlocked(input: {
  terminalStateKnown: boolean;
  terminalBlock: MinuTerminalBlock | null;
  terminalId?: string | null;
  checkouts: ReadonlyArray<Pick<DeferredCardCheckout, "terminalId" | "status">>;
}): boolean {
  if (input.terminalStateKnown) return Boolean(input.terminalBlock);
  return input.checkouts.some(item => item.terminalId === input.terminalId &&
    (item.status === "PENDING" || item.status === "FAILED"));
}
