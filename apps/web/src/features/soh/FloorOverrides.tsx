"use client";
import { useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import type { FloorUnitOverride } from "./types";
import { Stepper } from "./ui";

/*
 * Зарим давхарт айлын тоо өөр байх тохиргоо (өгөгдлийн загвар: Codex, B1).
 * - Progressive disclosure: ховор тохиргоо тул анхдагчаар хураалттай.
 * - Continuity: нэг мөр = нэг өгүүлбэр «[1] – [4] давхарт тус бүр [3] айл».
 * - Similarity: тоо бүр нэгдсэн `Stepper`.
 * - Proximity: мөр бүрийн анхааруулга тухайн мөрийн доор.
 */

function rowIssue(range: FloorUnitOverride, index: number, ranges: FloorUnitOverride[], standard: number) {
  if (range.toFloor < range.fromFloor) return { error: true, text: "Дуусах давхар эхлэх давхраас бага байна." };
  const overlap = ranges.some(
    (other, position) =>
      position !== index && other.fromFloor <= range.toFloor && range.fromFloor <= other.toFloor,
  );
  if (overlap) return { error: true, text: "Өөр мужтай давхцаж байна." };
  if (range.unitsPerFloor === standard)
    return { error: false, text: "Үндсэн тоотой ижил тул өөрчлөлтгүй." };
  return null;
}

export function FloorOverrides({
  floors,
  standard,
  ranges,
  onChange,
  maxUnits = 20,
}: {
  floors: number;
  standard: number;
  ranges: FloorUnitOverride[];
  onChange: (ranges: FloorUnitOverride[]) => void;
  maxUnits?: number;
}) {
  const [open, setOpen] = useState(ranges.length > 0);
  const openFloor = Array.from({ length: floors }, (_, index) => index + 1).find(
    (floor) => !ranges.some((range) => range.fromFloor <= floor && floor <= range.toFloor),
  );

  function add() {
    if (openFloor === undefined) return;
    onChange([
      ...ranges,
      { fromFloor: openFloor, toFloor: openFloor, unitsPerFloor: Math.max(0, standard - 1) },
    ]);
  }

  function update(index: number, patch: Partial<FloorUnitOverride>) {
    onChange(ranges.map((range, position) => (position === index ? { ...range, ...patch } : range)));
  }

  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          if (!ranges.length) add();
        }}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-soh-primary hover:underline"
      >
        <Plus size={15} />
        Зарим давхарт айлын тоо өөр үү?
      </button>
    );

  return (
    <div className="space-y-3 rounded-xl border border-dashed border-soh-line bg-soh-canvas p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-soh-ink">Өөр айлын тоотой давхар</p>
          <p className="text-xs text-soh-muted">Бусад давхарт үндсэн {standard} айл байна.</p>
        </div>
        {!ranges.length && (
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Хураах"
            className="rounded-full p-1 text-slate-400 hover:bg-white"
          >
            <ChevronDown size={16} className="rotate-180" />
          </button>
        )}
      </div>

      {ranges.map((range, index) => {
        const issue = rowIssue(range, index, ranges, standard);
        return (
          <div key={index} className="rounded-xl bg-white p-3 ring-1 ring-inset ring-soh-line">
            {/* Proximity: «аль давхар» ба «хэдэн айл» гэсэн хоёр бүлэг; утсан дээр 2 мөр */}
            <div className="relative flex flex-wrap items-center gap-x-5 gap-y-2 pr-8 text-sm text-soh-ink-soft">
              <span className="flex items-center gap-2">
                <Stepper
                  compact
                  label="Эхлэх давхар"
                  value={range.fromFloor}
                  min={1}
                  max={floors}
                  onChange={(fromFloor) =>
                    update(index, { fromFloor, toFloor: Math.max(fromFloor, range.toFloor) })
                  }
                />
                <span aria-hidden="true">–</span>
                <Stepper
                  compact
                  label="Дуусах давхар"
                  value={range.toFloor}
                  min={1}
                  max={floors}
                  onChange={(toFloor) => update(index, { toFloor })}
                />
                <span>давхарт</span>
              </span>
              <span className="flex items-center gap-2">
                <span>тус бүр</span>
                <Stepper
                  compact
                  label="Давхарт айл"
                  value={range.unitsPerFloor}
                  min={0}
                  max={maxUnits}
                  onChange={(unitsPerFloor) => update(index, { unitsPerFloor })}
                />
                <span>айл</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = ranges.filter((_, position) => position !== index);
                  onChange(next);
                  if (!next.length) setOpen(false);
                }}
                aria-label={`${range.fromFloor}–${range.toFloor} давхрын мужийг хасах`}
                className="absolute right-0 top-1 rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={16} />
              </button>
            </div>
            {issue && (
              <p className={`mt-2 text-xs ${issue.error ? "font-semibold text-soh-danger" : "text-soh-hint"}`}>
                {issue.text}
              </p>
            )}
            {!issue && range.unitsPerFloor === 0 && (
              <p className="mt-2 text-xs text-soh-hint">Эдгээр давхарт тоот үүсэхгүй (жишээ нь үйлчилгээний давхар).</p>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={add}
        disabled={openFloor === undefined}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-soh-primary hover:underline disabled:opacity-40 disabled:no-underline"
      >
        <Plus size={15} />
        Өөр муж нэмэх
      </button>
    </div>
  );
}
