"use client";

import { useReducer, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  X,
  Search,
  Undo2,
  RotateCcw,
  Building2,
} from "lucide-react";
import type { BlockInventory } from "../masterplan/inventory";
import { CommercialPlan } from "./CommercialPlan";
import { CommercialSidebar } from "./CommercialSidebar";
import {
  commercialFloorNumbers,
  floorName,
  initialViewport,
  mallFloorId,
  mallFloors,
  validateSelection,
  type CommercialFloorNumber,
} from "./model";
import "./commercial.css";

interface SelectionState {
  ids: string[];
  history: string[][];
}
type SelectionAction =
  | { type: "toggle"; id: string }
  | { type: "clear" }
  | { type: "undo" };
function selectionReducer(
  state: SelectionState,
  action: SelectionAction,
): SelectionState {
  if (action.type === "undo") {
    const previous = state.history[state.history.length - 1];
    return previous
      ? { ids: previous, history: state.history.slice(0, -1) }
      : state;
  }
  const ids =
    action.type === "clear"
      ? []
      : state.ids.includes(action.id)
        ? state.ids.filter((id) => id !== action.id)
        : [...state.ids, action.id];
  return {
    ids,
    history: [...state.history, state.ids].slice(-60),
  };
}
export default function CommercialFloorExplorer({
  block,
  floor: number,
  onFloorChange,
  onBack,
  onClose,
}: {
  block: BlockInventory;
  floor: CommercialFloorNumber;
  onFloorChange: (floor: number) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const id = mallFloorId(number);
  const floor = id ? mallFloors[id] : null;
  const [selection, dispatch] = useReducer(selectionReducer, {
    ids: [],
    history: [],
  });
  const [active, setActive] = useState<string | null>(null);
  const [category, setCategory] = useState("");
  const [floorOneView, setFloorOneView] = useState<"colored" | "source">(
    "colored",
  );
  const [search, setSearch] = useState("");
  const [searchError, setSearchError] = useState("");
  const [view, setView] = useState(initialViewport);
  const selected = new Set(selection.ids);
  const validation = floor
    ? validateSelection(floor, selection.ids)
    : { ok: false, message: "" };
  function toggle(cellId: string) {
    dispatch({ type: "toggle", id: cellId });
    setActive(cellId);
  }
  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim().toUpperCase().replace(/\s/g, "");
    if (!query || !floor) return;
    const cell =
      floor.cells.find((item) => item.id === query) ??
      floor.cells.find((item) => item.id.includes(query));
    if (!cell) {
      setSearchError("Энэ давхарт тохирох дугаар олдсонгүй.");
      return;
    }
    setCategory("");
    setSearchError("");
    setActive(cell.id);
    setView({ x: cell.x - 4.5, y: 21.2 - cell.y - 3.5, width: 10, height: 6 });
  }
  return (
    <div className="mall-explorer">
      <header className="mall-header">
        <button type="button" className="mall-back" onClick={onBack}>
          <ArrowLeft size={17} /> Фасад руу
        </button>
        <div className="mall-brand">
          <Building2 size={25} />
          <div>
            <h2 id="elevation-title">
              {block.name} <span>/ {floorName(number)}</span>
            </h2>
            <p>
              {floor
                ? `${floor.title} · ${floor.subtitle}`
                : "ХУДАЛДАА, ҮЙЛЧИЛГЭЭ · 1-Р ДАВХАР"}
            </p>
          </div>
        </div>
        <label className="mall-all-floors">
          <span className="sr-only">Барилгын бүх давхар</span>
          <select
            aria-label="Барилгын бүх давхар"
            value={number}
            onChange={(event) => onFloorChange(Number(event.target.value))}
          >
            {block.floors.map((item) => (
              <option key={item.number} value={item.number}>
                {floorName(item.number)}
                {item.number === 1 ? " · Үлдээгүй" : ""}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="mall-back" onClick={onClose}>
          <X size={17} /> Хаах
        </button>
      </header>
      <div className="mall-toolbar">
        <nav className="mall-floor-tabs" aria-label="Худалдааны давхрууд">
          {commercialFloorNumbers.map((floorNumber) => (
            <button
              key={floorNumber}
              type="button"
              aria-current={number === floorNumber ? "page" : undefined}
              onClick={() => onFloorChange(floorNumber)}
            >
              {floorNumber < 0 ? "B1" : `${floorNumber}F`}
              <span>
                {floorNumber === -1
                  ? "FOOD"
                  : floorNumber === 1
                    ? "Үлдээгүй"
                    : floorNumber === 2
                      ? "TECH"
                      : "MARKET"}
              </span>
            </button>
          ))}
        </nav>
        {floor && (
          <>
            <label>
              <span className="sr-only">Барааны ангилал</span>
              <select
                aria-label="Барааны ангилал"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              >
                <option value="">Бүх ангилал</option>
                {floor.categories.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code} · {item.name}
                  </option>
                ))}
              </select>
            </label>
            <form className="mall-search" onSubmit={find}>
              <label className="sr-only" htmlFor="mall-search">
                Энэ давхраас дугаараар хайх
              </label>
              <input
                id="mall-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`${id}-B-014`}
              />
              <button type="submit" aria-label="Талбай хайх">
                <Search size={17} />
              </button>
            </form>
            {selection.history.length > 0 && (
              <button
                type="button"
                className="mall-tool-button"
                aria-label="Сүүлийн сонголтыг буцаах"
                disabled={!selection.history.length}
                onClick={() => dispatch({ type: "undo" })}
              >
                <Undo2 size={16} />
                <span>Буцаах</span>
              </button>
            )}
            {selected.size > 0 && (
              <button
                type="button"
                className="mall-tool-button"
                aria-label="Бүх сонголтыг цэвэрлэх"
                disabled={!selected.size}
                onClick={() => dispatch({ type: "clear" })}
              >
                <RotateCcw size={16} />
                <span>Цэвэрлэх</span>
              </button>
            )}
          </>
        )}
      </div>
      <div className="mall-workspace">
        <div className="mall-plan-area">
          <div className="mall-map-bar">
            {floor ? (
              <span>План дээр дарж талбайгаа сонгоорой</span>
            ) : (
              <div
                className="mall-mode"
                aria-label="1-р давхрын зургийн харагдац"
              >
                <button
                  type="button"
                  aria-pressed={floorOneView === "colored"}
                  onClick={() => setFloorOneView("colored")}
                >
                  Өнгөт план
                </button>
                <button
                  type="button"
                  aria-pressed={floorOneView === "source"}
                  onClick={() => setFloorOneView("source")}
                >
                  Эх зураг
                </button>
              </div>
            )}
            <span>
              {floor?.concept
                ? "B1 · Урьдчилсан концепц"
                : floor
                  ? `${floor.cells.length} модуль · 1 м² тус бүр`
                  : "1F · Хэмжээстэй төлөвлөлт"}
            </span>
          </div>
          {searchError && (
            <p className="mall-search-error" role="alert">
              {searchError}
            </p>
          )}
          <CommercialPlan
            floor={floor}
            floorId={id}
            selected={selected}
            active={active}
            category={category}
            floorOneView={floorOneView}
            view={view}
            onView={setView}
            onToggle={toggle}
            onActive={setActive}
          />
          {floor && (
            <details className="mall-legend">
              <summary>{floor.name} · Ангиллын тайлбар</summary>
              <div>
                {floor.categories.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    aria-pressed={category === item.code}
                    onClick={() =>
                      setCategory(category === item.code ? "" : item.code)
                    }
                  >
                    <i style={{ background: item.color }} />
                    {item.code} · {item.name}
                    <span>{item.area} м²</span>
                  </button>
                ))}
              </div>
            </details>
          )}
          {floor && (
            <div className="mall-map-footer">
              <span>
                Чирж хөдөлгөнө · Дугуйгаар эсвэл + / − товчоор томруулна
              </span>
              <strong>
                {selected.size
                  ? `${selected.size} м² сонгосон`
                  : "Mgl Plaza · MGL Mall"}
              </strong>
            </div>
          )}
        </div>
        <CommercialSidebar
          floor={floor}
          selected={selection.ids}
          onToggle={toggle}
          validation={validation}
        />
      </div>
    </div>
  );
}
