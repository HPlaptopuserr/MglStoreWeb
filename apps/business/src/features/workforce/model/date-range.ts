export interface WorkforceDateRange {
  from: string;
  to: string;
}

function dateTimestamp(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000"))
    return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === value
    ? timestamp
    : null;
}

export function workforceRangeError({ from, to }: WorkforceDateRange): string {
  const start = dateTimestamp(from);
  const end = dateTimestamp(to);
  if (start === null || end === null)
    return "Эхлэх, дуусах огноогоо бүрэн, зөв оруулна уу.";
  if (start > end) return "Дуусах огноо эхлэх огнооноос өмнө байж болохгүй.";
  if (Math.floor((end - start) / 86_400_000) + 1 > 93)
    return "Нэг удаад 93 хүртэл хоног сонгоно уу.";
  return "";
}
