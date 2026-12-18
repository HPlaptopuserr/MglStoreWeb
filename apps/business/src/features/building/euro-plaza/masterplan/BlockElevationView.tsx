"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Building2 } from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { floorName, isCommercialFloor } from "../commercial/floor-options";
import { TowerElevation } from "./TowerElevation";
import { FloorPlanDetails } from "./FloorPlanDetails";
import { countPlannedUnits } from "./floor-plans";
import { FloorPlanExplorer } from "./FloorPlanExplorer";
import type { BlockInventory, MapBlock } from "./inventory";
import "./experience.css";

const CommercialFloorExplorer = dynamic(
  () => import("../commercial/CommercialFloorExplorer"),
  {
    loading: () => (
      <div className="masterplan-loading" role="status">
        Худалдааны план ачаалж байна…
      </div>
    ),
  },
);

export default function BlockElevationView({
  marker,
  block,
  onClose,
}: {
  marker: MapBlock;
  block?: BlockInventory;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<"facade" | "plan">("facade");
  const [selected, setSelected] = useState<number | null>(null);
  const floorCount =
    block?.reportedFloorCount ??
    (block?.floors.length
      ? Math.max(...block.floors.map((floor) => floor.number))
      : 0);
  const floor = block?.floors.find((item) => item.number === selected);
  const plan = floor?.plan;
  const counts = selected === null ? block?.counts : floor?.counts;
  useEffect(() => {
    const current = dialog.current;
    const overflow = document.body.style.overflow;
    current?.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      current?.close();
      document.body.style.overflow = overflow;
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="block-elevation-dialog"
      aria-labelledby="elevation-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {view === "plan" && selected !== null && block ? (
        isCommercialFloor(selected) &&
        block.commercialFloors?.includes(selected) ? (
          <CommercialFloorExplorer
            key={selected}
            block={block}
            floor={selected}
            onFloorChange={setSelected}
            onBack={() => setView("facade")}
            onClose={onClose}
          />
        ) : (
          <FloorPlanExplorer
            key={selected}
            block={block}
            floor={selected}
            onFloorChange={setSelected}
            onBack={() => setView("facade")}
            onClose={onClose}
          />
        )
      ) : (
        <div className="block-elevation-scene">
          <aside className="block-elevation-sidebar">
            <button
              type="button"
              className="block-elevation-back"
              onClick={onClose}
              autoFocus
            >
              <ArrowLeft size={16} /> Хотхон руу
            </button>
            <p className="block-elevation-eyebrow">БЛОК → ДАВХАР → БАЙР</p>
            <h2 id="elevation-title">Давхраа сонгоорой</h2>
            <dl className="block-elevation-summary">
              <div>
                <dt>Барилга</dt>
                <dd>{marker.label}</dd>
              </div>
              <div>
                <dt>
                  {block?.plannedUnitCount !== undefined
                    ? "Зураглал дахь айл"
                    : "Нийт айл"}
                </dt>
                <dd>
                  {block?.plannedUnitCount ??
                    block?.reportedUnitCount ??
                    block?.counts?.total ??
                    "—"}
                </dd>
              </div>
              <div>
                <dt>Давхар</dt>
                <dd>
                  {floorCount || "—"}
                  {block?.floors.some((item) => item.number === -1)
                    ? " + B1"
                    : ""}
                </dd>
              </div>
            </dl>
            {block?.plannedUnitCount !== undefined && (
              <details className="elevation-source-note">
                <summary>Төслийн мэдээлэл</summary>
                <p>{block.note}</p>
              </details>
            )}
            {floorCount > 0 ? (
              <>
                <label className="block-elevation-select">
                  Давхар сонгох
                  <select
                    value={selected ?? ""}
                    onChange={(event) => (
                      setSelected(
                        event.target.value ? Number(event.target.value) : null,
                      ),
                      setView(event.target.value ? "plan" : "facade")
                    )}
                  >
                    <option value="">Фасад дээрээс сонгоно уу</option>
                    {(block?.floors.map((item) => item.number) ?? []).map(
                      (number) => (
                        <option key={number} value={number}>
                          {floorName(number)}
                          {number === 1 && block?.commercialFloors?.includes(1)
                            ? " · Үлдээгүй"
                            : ""}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                {block?.commercialFloors && (
                  <div className="elevation-quick-floors">
                    <p>ХУДАЛДАА, ҮЙЛЧИЛГЭЭ</p>
                    <nav aria-label="Худалдааны давхар руу шилжих">
                      {block.commercialFloors.map((number) => (
                        <button
                          key={number}
                          type="button"
                          onClick={() => {
                            setSelected(number);
                            setView("plan");
                          }}
                        >
                          <span>{number < 0 ? "B1" : number}</span>
                          {number === -1
                            ? "Хүнс"
                            : number === 1
                              ? "Үлдээгүй"
                              : number === 2
                                ? "Технологи"
                                : "Худалдаа"}
                        </button>
                      ))}
                    </nav>
                  </div>
                )}
                <div className="block-elevation-floor-info" aria-live="polite">
                  <h3>
                    {selected === null
                      ? "Гурван алхмаар сонгоно"
                      : floorName(selected)}
                  </h3>
                  {selected === null ? (
                    <ol className="elevation-steps">
                      <li>
                        <b>1</b> Барилга дээрээс давхраа сонгох
                      </li>
                      <li>
                        <b>2</b> План дээрээс байр, талбайгаа харах
                      </li>
                      <li>
                        <b>3</b> Тохирох сонголтоо дэлгэрүүлэх
                      </li>
                    </ol>
                  ) : (
                    <p>
                      {selected === null
                        ? "Барилгын давхар дээр хулганаа аваачаад, дарж сонгоно уу."
                        : selected <= 4 && block?.layoutsHref
                          ? "Худалдаа, үйлчилгээний зориулалттай хэсэг."
                          : "Орон сууцны төлөвлөлт болон борлуулалтын мэдээлэл."}
                    </p>
                  )}
                  {(counts || plan?.usage === "residential") && (
                    <dl>
                      {[
                        [
                          "Нийт байр",
                          counts?.total ??
                            (plan ? countPlannedUnits(plan) : undefined),
                        ],
                        ["Зарагдсан", counts?.sold],
                        ["Зарагдаагүй", counts?.unsold],
                        ["Сул байр", counts?.available],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value ?? "—"}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {!counts &&
                    selected !== null &&
                    plan?.usage === "residential" && (
                      <small>
                        Борлуулалтын төлөв ирээгүй. «—» нь зарагдсан эсвэл сул
                        байрны тоо 0 гэсэн утга биш.
                      </small>
                    )}
                  {selected !== null && (
                    <button
                      type="button"
                      className="elevation-open-plan"
                      onClick={() => setView("plan")}
                    >
                      Давхрын план нээх <ArrowUpRight size={16} />
                    </button>
                  )}
                </div>
                {plan && (
                  <details className="elevation-source-note">
                    <summary>Давхрын талбай, хэмжээс</summary>
                    <FloorPlanDetails plan={plan} />
                  </details>
                )}
                {block?.href && selected !== null && floor && (
                  <Link
                    className="block-elevation-link"
                    href={`${block.href}&floor=${selected}`}
                    onClick={onClose}
                  >
                    Давхрын байрууд <ArrowUpRight size={16} />
                  </Link>
                )}
              </>
            ) : (
              <p className="block-elevation-note">
                Энэ блокийн фасад болон давхрын мэдээлэл хараахан оруулаагүй
                байна.
              </p>
            )}
          </aside>
          <div className="block-elevation-building">
            <div className="block-elevation-building-heading">
              <span>
                <Building2 size={18} /> MGL RESIDENCES
              </span>
              <h3>{marker.label}</h3>
            </div>
            {(plan ||
              (selected !== null &&
                isCommercialFloor(selected) &&
                block?.commercialFloors?.includes(selected))) && (
              <div
                className="floor-plan-view-switch"
                aria-label="Харагдац сонгох"
              >
                <button
                  type="button"
                  aria-pressed={view === "facade"}
                  onClick={() => setView("facade")}
                >
                  Барилгын фасад
                </button>
                <button
                  type="button"
                  aria-pressed={view === "plan"}
                  onClick={() => setView("plan")}
                >
                  Давхрын зураг
                </button>
              </div>
            )}
            {floorCount > 0 ? (
              <TowerElevation
                fitToContainer
                floorCount={floorCount}
                floorNumbers={block?.floors.map((item) => item.number)}
                selected={selected}
                onSelect={(number) => {
                  setSelected(number);
                  setView("plan");
                  dialog.current?.scrollTo(0, 0);
                }}
              />
            ) : (
              <div className="block-elevation-empty">
                <Building2 size={72} strokeWidth={1} />
                <p>Фасадын зураг хүлээгдэж байна</p>
              </div>
            )}
            <p className="block-elevation-caption">
              Фасадын загварчилсан дүрслэл · Давхар дээр дарж plan нээнэ үү
            </p>
          </div>
        </div>
      )}
    </dialog>
  );
}
