export interface OfflineMonitorRow {
  registerId: string;
  branchId: string;
  branchName: string;
  health: string;
  lastSeenAt: string | null;
  device: { enrolledAt?: string | null } | null;
}
/** A read-only grouped symptom, not an assertion that the branch network caused it. */
export function groupOfflineRegisters(
  rows: readonly OfflineMonitorRow[],
  nowMs = Date.now(),
) {
  const groups = new Map<
    string,
    { branchName: string; registerIds: string[] }
  >();
  for (const row of rows) {
    const time = Date.parse(row.lastSeenAt ?? row.device?.enrolledAt ?? "");
    if (
      row.health !== "OFFLINE" ||
      !Number.isFinite(time) ||
      nowMs - time < 300_000
    )
      continue;
    const group = groups.get(row.branchId) ?? {
      branchName: row.branchName,
      registerIds: [],
    };
    group.registerIds.push(row.registerId);
    groups.set(row.branchId, group);
  }
  return [...groups.values()]
    .filter((group) => group.registerIds.length >= 3)
    .map((group) => ({
      ...group,
      count: group.registerIds.length,
      code: "BRANCH_OFFLINE" as const,
    }));
}
