import type {
  WorkforceRequest,
  WorkforceRow,
  WorkforceRecord,
} from "@mgl/types";

export function nextOvertimeRequest(
  row: WorkforceRow,
  requests: readonly WorkforceRequest[],
  records: readonly WorkforceRecord[],
) {
  if (!row.clockIn || !row.clockOut || !row.scheduledStart || !row.scheduledEnd)
    return null;
  const shiftStart = Date.parse(row.scheduledStart),
    shiftEnd = Date.parse(row.scheduledEnd);
  const segments: [number, number][] = records
    .filter(
      (record) =>
        record.userId === row.userId &&
        row.recordIds.includes(record.id) &&
        record.clockOut,
    )
    .flatMap((record): [number, number][] => {
      const start = Date.parse(record.clockIn),
        end = Date.parse(record.clockOut!);
      return [
        [start, Math.min(end, shiftStart)],
        [Math.max(start, shiftEnd), end],
      ];
    })
    .filter(([from, to]) => from < to)
    .sort((a, b) => a[0] - b[0]);
  let ranges: [number, number][] = [];
  for (const [from, to] of segments) {
    const previous = ranges[ranges.length - 1];
    if (previous && from <= previous[1])
      previous[1] = Math.max(previous[1], to);
    else ranges.push([from, to]);
  }
  for (const request of requests) {
    if (
      request.userId !== row.userId ||
      request.kind !== "OVERTIME" ||
      !["PENDING", "APPROVED"].includes(request.state)
    )
      continue;
    const a = Date.parse(request.from),
      b = Date.parse(request.to);
    ranges = ranges.flatMap(([from, to]) =>
      b <= from || a >= to
        ? [[from, to]]
        : [
            [from, Math.min(to, a)],
            [Math.max(from, b), to],
          ].filter(([x, y]) => x < y),
    ) as [number, number][];
  }
  const range = ranges[0];
  return range
    ? {
        userId: row.userId,
        from: new Date(range[0]).toISOString(),
        to: new Date(range[1]).toISOString(),
      }
    : null;
}
