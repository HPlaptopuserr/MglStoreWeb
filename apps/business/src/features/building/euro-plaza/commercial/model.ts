import source from "./mall-data.json";
import type { CommercialFloorNumber } from "./floor-options";
export {
  commercialFloorNumbers,
  floorName,
  isCommercialFloor,
  type CommercialFloorNumber,
} from "./floor-options";

export type MallFloorId = "B1" | "2F" | "3F";
export interface MallCategory {
  code: string;
  name: string;
  color: string;
  area: number;
}
export interface MallCell {
  id: string;
  x: number;
  y: number;
  zone: string;
  category: string;
  aisleFront: boolean;
}
export interface MallFloor {
  name: string;
  title: string;
  subtitle: string;
  concept: boolean;
  categories: readonly MallCategory[];
  cells: readonly MallCell[];
}
export const mallFloors: Readonly<Record<MallFloorId, MallFloor>> = source;
export const mallFloorIds: readonly MallFloorId[] = ["B1", "2F", "3F"];
export function mallFloorId(number: CommercialFloorNumber): MallFloorId | null {
  return number === 1
    ? null
    : number === -1
      ? "B1"
      : number === 2
        ? "2F"
        : "3F";
}
export const commercialPricePerM2 = 6_000_000;

export function money(value: number): string {
  return `${new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 0 }).format(value)} ₮`;
}

function position(cell: Pick<MallCell, "x" | "y">): string {
  return `${cell.x.toFixed(2)},${cell.y.toFixed(2)}`;
}
function neighbors(
  cell: MallCell,
  byPosition: ReadonlyMap<string, MallCell>,
): MallCell[] {
  return [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].flatMap(([dx, dy]) => {
    const neighbor = byPosition.get(
      position({ x: cell.x + dx, y: cell.y + dy }),
    );
    return neighbor?.zone === cell.zone ? [neighbor] : [];
  });
}

/** Each supplied module is 1 m². Adjacency never crosses a corridor/zone. */
export function validateSelection(
  floor: MallFloor,
  ids: readonly string[],
): { ok: boolean; message: string } {
  const selectedIds = new Set(ids);
  const selected = floor.cells.filter((cell) => selectedIds.has(cell.id));
  if (!selected.length)
    return { ok: false, message: "План дээрээс талбайгаа сонгоорой." };
  if (selected.length !== ids.length)
    return {
      ok: false,
      message: "Сонголтод давхардсан эсвэл өөр давхрын модуль байна.",
    };
  if (new Set(selected.map((cell) => cell.zone)).size !== 1)
    return {
      ok: false,
      message: "Коридороор тусгаарлагдсан бүсүүдийг нэгтгэх боломжгүй.",
    };
  const byPosition = new Map(floor.cells.map((cell) => [position(cell), cell]));
  const reached = new Set<string>();
  const pending = [selected[0]];
  while (pending.length) {
    const cell = pending.pop();
    if (!cell || reached.has(cell.id)) continue;
    reached.add(cell.id);
    pending.push(
      ...neighbors(cell, byPosition).filter(
        (next) => selectedIds.has(next.id) && !reached.has(next.id),
      ),
    );
  }
  if (reached.size !== selected.length)
    return {
      ok: false,
      message:
        "Сонгосон талбайнууд зэргэлдээ биш. Завсрын модулийг нэмж сонгоно уу.",
    };
  if (
    selected.some((cell) => cell.category === "Z") &&
    (selected.length > 2 || selected.some((cell) => cell.category !== "Z"))
  ) {
    return {
      ok: false,
      message: "Хойд хананы лангууг тусад нь, зэргэлдээ 1–2 м²-ээр сонгоно.",
    };
  }
  if (!selected.some((cell) => cell.aisleFront))
    return { ok: false, message: "Коридорт харсан модультай хамт сонгоно уу." };
  const accessible = new Set<string>();
  const free = floor.cells.filter((cell) => !selectedIds.has(cell.id));
  const queue = free.filter((cell) => cell.aisleFront);
  while (queue.length) {
    const cell = queue.pop();
    if (!cell || accessible.has(cell.id)) continue;
    accessible.add(cell.id);
    queue.push(
      ...neighbors(cell, byPosition).filter(
        (next) => !selectedIds.has(next.id) && !accessible.has(next.id),
      ),
    );
  }
  if (free.some((cell) => !accessible.has(cell.id)))
    return {
      ok: false,
      message:
        "Энэ сонголтоор үлдсэн талбайн гарц хаагдана. Сонголтоо өөрчилнө үү.",
    };
  return {
    ok: true,
    message: `${selected.length} м² · Зэргэлдээ, коридорт гарцтай сонголт.`,
  };
}

export function selectionOutline(cells: readonly MallCell[]): string {
  const positions = new Set(cells.map(position));
  return cells
    .map((cell) => {
      const x = cell.x,
        y = 21.2 - cell.y - 1;
      const has = (dx: number, dy: number) =>
        positions.has(position({ x: cell.x + dx, y: cell.y + dy }));
      return `${has(0, 1) ? "" : `M${x},${y}h1`}${has(0, -1) ? "" : `M${x},${y + 1}h1`}${has(-1, 0) ? "" : `M${x},${y}v1`}${has(1, 0) ? "" : `M${x + 1},${y}v1`}`;
    })
    .join("");
}

export interface PlanViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const initialViewport: PlanViewport = {
  x: -3.5,
  y: -0.6,
  width: 50.3,
  height: 29,
};
export function zoomViewport(
  view: PlanViewport,
  factor: number,
  point = { x: view.x + view.width / 2, y: view.y + view.height / 2 },
): PlanViewport {
  const width = Math.max(3, Math.min(80, view.width * factor));
  const scale = width / view.width;
  return {
    x: point.x - (point.x - view.x) * scale,
    y: point.y - (point.y - view.y) * scale,
    width,
    height: view.height * scale,
  };
}
