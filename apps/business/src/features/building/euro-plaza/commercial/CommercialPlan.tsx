"use client";

import {
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
  type PointerEvent,
} from "react";
import { ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import {
  initialViewport,
  selectionOutline,
  zoomViewport,
  type MallFloor,
  type MallFloorId,
  type PlanViewport,
} from "./model";

interface Props {
  floor: MallFloor | null;
  floorId: MallFloorId | null;
  selected: ReadonlySet<string>;
  active: string | null;
  category: string;
  floorOneView: "colored" | "source";
  view: PlanViewport;
  onView: Dispatch<SetStateAction<PlanViewport>>;
  onToggle: (id: string) => void;
  onActive: (id: string | null) => void;
}
const keyboardDirections: Readonly<
  Record<string, readonly [number, number] | undefined>
> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};

function pointAt(svg: SVGSVGElement, x: number, y: number) {
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = svg.createSVGPoint();
  point.x = x;
  point.y = y;
  return point.matrixTransform(matrix.inverse());
}
export function CommercialPlan({
  floor,
  floorId,
  selected,
  active,
  category,
  floorOneView,
  view,
  onView,
  onToggle,
  onActive,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const suppressClick = useRef(false);
  const gesture = useRef<{
    x: number;
    y: number;
    view: PlanViewport;
    moved: boolean;
    distance?: number;
  } | null>(null);
  const activeCell = floor?.cells.find((cell) => cell.id === active);
  const focusCellId =
    activeCell && (!category || activeCell.category === category)
      ? activeCell.id
      : floor?.cells.find((cell) => !category || cell.category === category)
          ?.id;
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = pointAt(element, event.clientX, event.clientY);
      if (point)
        onView((current) =>
          zoomViewport(current, event.deltaY > 0 ? 1.12 : 1 / 1.12, point),
        );
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [onView]);
  function down(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    if (pointers.current.size === 1) {
      suppressClick.current = false;
      gesture.current = {
        x: event.clientX,
        y: event.clientY,
        view,
        moved: false,
      };
    }
    if (pointers.current.size === 2) {
      suppressClick.current = true;
      for (const pointerId of pointers.current.keys())
        event.currentTarget.setPointerCapture(pointerId);
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        view,
        moved: true,
        distance: Math.hypot(a.x - b.x, a.y - b.y),
      };
    }
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const start = gesture.current;
    if (!start || !pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    if (pointers.current.size === 2 && start.distance) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance > 0)
        onView(zoomViewport(start.view, start.distance / distance));
      return;
    }
    if (start.distance) return;
    const dx = event.clientX - start.x,
      dy = event.clientY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) start.moved = true;
    if (start.moved) {
      suppressClick.current = true;
      if (!event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.setPointerCapture(event.pointerId);
      const bounds = event.currentTarget.getBoundingClientRect();
      const scale = Math.max(
        start.view.width / bounds.width,
        start.view.height / bounds.height,
      );
      onView({
        ...start.view,
        x: start.view.x - dx * scale,
        y: start.view.y - dy * scale,
      });
    }
  }
  function up(event: PointerEvent<SVGSVGElement>) {
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size) gesture.current = null;
  }
  return (
    <div className="mall-map" aria-label="Худалдааны талбайн план">
      <svg
        ref={svg}
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        role="group"
        aria-label={
          floor
            ? `${floor.name} — 1 м² талбай сонгох`
            : `1-р давхрын ${floorOneView === "colored" ? "өнгөт план" : "эх зураг"}`
        }
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <rect x="-100" y="-100" width="250" height="250" fill="#fff" />
        <image
          href={
            floorId
              ? `/building/mgl-mall/${floorId.toLowerCase()}-bg.svg`
              : `/building/mgl-mall/floor-1${floorOneView === "colored" ? "-colored" : ""}.svg`
          }
          x="-3.5"
          y="-.6"
          width="50.3"
          height="29"
          pointerEvents="none"
        />
        {floor?.cells.map((cell) => {
          const chosen = selected.has(cell.id);
          const dimmed = Boolean(category && category !== cell.category);
          const color =
            floor.categories.find((item) => item.code === cell.category)
              ?.color ?? "#dce9e5";
          const fill = chosen ? "#155ae8" : color;
          return (
            <g
              key={cell.id}
              data-cell-id={cell.id}
              role="button"
              tabIndex={!dimmed && cell.id === focusCellId ? 0 : -1}
              aria-label={`${cell.id}, 1 м²${cell.aisleFront ? ", коридорт харсан" : ", дотор талын модуль"}`}
              aria-pressed={chosen}
              opacity={dimmed ? 0.2 : 1}
              onPointerEnter={() => onActive(cell.id)}
              onFocus={() => onActive(cell.id)}
              onClick={() => {
                if (!suppressClick.current) onToggle(cell.id);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onToggle(cell.id);
                }
                const direction = keyboardDirections[event.key];
                if (direction) {
                  event.preventDefault();
                  const next = floor.cells.find(
                    (item) =>
                      item.x === cell.x + direction[0] &&
                      item.y === cell.y + direction[1] &&
                      (!category || item.category === category),
                  );
                  if (next) {
                    onActive(next.id);
                    svg.current
                      ?.querySelector<SVGGElement>(
                        `[data-cell-id="${CSS.escape(next.id)}"]`,
                      )
                      ?.focus();
                  }
                }
              }}
            >
              <rect
                x={cell.x}
                y={21.2 - cell.y - 1}
                width="1"
                height="1"
                fill={fill}
                fillOpacity={!chosen && !cell.aisleFront ? 0.65 : 1}
                stroke={active === cell.id ? "#073b4b" : "#626f75"}
                strokeWidth={active === cell.id ? 0.08 : 0.015}
              />
              <text
                x={cell.x + 0.5}
                y={21.2 - cell.y - 0.43}
                textAnchor="middle"
                fontSize=".2"
                fontWeight="700"
                fill={chosen ? "white" : "#222"}
                pointerEvents="none"
              >
                {cell.id.split("-").slice(1).join("-")}
              </text>
              <text
                x={cell.x + 0.5}
                y={21.2 - cell.y - 0.2}
                textAnchor="middle"
                fontSize=".14"
                fill={chosen ? "white" : "#555"}
                pointerEvents="none"
              >
                1 м²
              </text>
            </g>
          );
        })}
        {floorId && (
          <image
            href={`/building/mgl-mall/${floorId.toLowerCase()}-fg.svg`}
            x="-3.5"
            y="-.6"
            width="50.3"
            height="29"
            pointerEvents="none"
          />
        )}
        {floor && (
          <path
            d={selectionOutline(
              floor.cells.filter((cell) => selected.has(cell.id)),
            )}
            fill="none"
            stroke="#155ae8"
            strokeWidth=".11"
            pointerEvents="none"
          />
        )}
      </svg>
      <div className="mall-zoom" aria-label="Планын хэмжээ">
        <button
          type="button"
          aria-label="План томруулах"
          onClick={() => onView((current) => zoomViewport(current, 1 / 1.4))}
        >
          <ZoomIn size={19} />
        </button>
        <button
          type="button"
          aria-label="План жижигрүүлэх"
          onClick={() => onView((current) => zoomViewport(current, 1.4))}
        >
          <ZoomOut size={19} />
        </button>
        <button
          type="button"
          aria-label="Планыг бүтнээр харах"
          onClick={() => onView(initialViewport)}
        >
          <Maximize2 size={18} />
        </button>
      </div>
      {activeCell && (
        <div className="mall-map-info" role="status">
          <strong>{activeCell.id}</strong>
          <span>
            {
              floor?.categories.find(
                (item) => item.code === activeCell.category,
              )?.name
            }{" "}
            · 1 м²
          </span>
        </div>
      )}
    </div>
  );
}
