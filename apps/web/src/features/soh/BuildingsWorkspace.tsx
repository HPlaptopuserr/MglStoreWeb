"use client";

import { useMemo, useState } from "react";
import { Building2, MapPin, Pencil, Plus, Search } from "lucide-react";
import { useSohLoad } from "./hooks";
import type { Building, BuildingUnit, Household } from "./types";
import { BuildingWizard } from "./BuildingWizard";
import { BuildingDetailsEditor } from "./LocationEditors";
import { BulkUnitActions } from "./UnitBillingActions";
import { UnitDrawer, unitStatus } from "./UnitDrawer";
import { EmptyState, Notice, SectionHeader, Status, input, panel, primary, secondary } from "./ui";

/*
 * Байр & тоот (A3).
 * Common region: байр бүр нэг карт; сонгосон байрны тоотууд "шатар" grid-д.
 * Similarity: тоотын төлөв бүх газар ижил өнгө (legend = шүүлтүүр).
 * Figure/ground: өртэй тоот хамгийн тод; идэвхгүй тоот бүдэг, тасархай хүрээтэй.
 */

const STATUS_STYLE = {
  overdue: { cell: "bg-soh-danger-soft text-soh-danger ring-soh-danger/40", dot: "bg-soh-danger", label: "Хугацаа хэтэрсэн" },
  unpaid: { cell: "bg-soh-warning-soft text-soh-warning ring-soh-warning/35", dot: "bg-soh-warning", label: "Төлөгдөөгүй" },
  connected: { cell: "bg-soh-success-soft text-soh-success ring-soh-success/30", dot: "bg-soh-success", label: "Холбогдсон" },
  invited: { cell: "bg-soh-primary-soft text-soh-primary-strong ring-soh-primary/30", dot: "bg-soh-primary", label: "Урилгатай" },
  empty: { cell: "bg-white text-soh-ink-soft ring-soh-line", dot: "bg-soh-dock-muted", label: "Хэрэглэгчгүй" },
} as const;
type StatusKey = keyof typeof STATUS_STYLE;

function StatBar({ building }: { building: Building }) {
  const { units, connected, invited, overdue } = building.stats;
  const pct = (value: number) => (units ? `${(value / units) * 100}%` : "0%");
  return (
    <div>
      {/* Closure: нэг бүтэн мөрөнд хувь */}
      <div className="flex h-1.5 overflow-hidden rounded-full bg-soh-divider">
        <span className="bg-soh-success" style={{ width: pct(connected) }} />
        <span className="bg-soh-primary" style={{ width: pct(invited) }} />
      </div>
      <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-soh-muted">
        <span>
          <b className="text-soh-success">{connected}</b>/{units} холбогдсон
        </span>
        {invited > 0 && <span>{invited} урилгатай</span>}
        {overdue > 0 && <span className="font-semibold text-soh-danger">{overdue} хугацаа хэтэрсэн</span>}
      </p>
    </div>
  );
}

export function BuildingsWorkspace({
  associationId,
  defaultMonthlyFee,
  households,
  refreshHouseholds,
  editHousehold,
}: {
  associationId: string;
  defaultMonthlyFee: string | null;
  households: Household[] | undefined;
  refreshHouseholds: () => void;
  editHousehold: (household: Household) => void;
}) {
  const base = `/associations/${associationId}`;
  const buildingList = useSohLoad<{ buildings: Building[] }>(`${base}/buildings`);
  const [wizard, setWizard] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [editingBuildingId, setEditingBuildingId] = useState("");
  const [archived, setArchived] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StatusKey | "all">("all");
  // Snapshot: жагсаалт дахин ачаалагдах хооронд drawer хаагдахгүй.
  const [openUnit, setOpenUnit] = useState<{ unit: BuildingUnit; buildingId: string; buildingName: string } | null>(null);

  const buildings = buildingList.data?.buildings;
  const selected = buildings?.find((building) => building.id === selectedId) ?? buildings?.[0];
  const unitList = useSohLoad<{ units?: BuildingUnit[] }>(
    selected ? `${base}/buildings/${selected.id}/units${archived ? "?archived=1" : ""}` : `${base}/buildings`,
  );
  const units = selected ? unitList.data?.units : undefined;
  function selectUnit(id: string) {
    setChecked((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  }

  const counts = useMemo(() => {
    const result: Record<StatusKey, number> = { overdue: 0, unpaid: 0, connected: 0, invited: 0, empty: 0 };
    for (const unit of units ?? []) result[unitStatus(unit).key] += 1;
    return result;
  }, [units]);

  const needle = query.trim().toLowerCase();
  const matches = (unit: BuildingUnit) =>
    (filter === "all" || unitStatus(unit).key === filter) &&
    (!needle ||
      unit.unitNumber.toLowerCase().includes(needle) ||
      unit.residentName.toLowerCase().includes(needle) ||
      (unit.resident?.maskedName.toLowerCase().includes(needle) ?? false));

  // Шатар: орц бүр багана, давхар мөр (дээрээс доош). Давхаргүй тоот "—" мөрөнд.
  const grid = useMemo(() => {
    const byEntrance = new Map<string, Map<number | null, BuildingUnit[]>>();
    for (const unit of units ?? []) {
      const floorsMap = byEntrance.get(unit.entrance) ?? new Map<number | null, BuildingUnit[]>();
      floorsMap.set(unit.floor, [...(floorsMap.get(unit.floor) ?? []), unit]);
      byEntrance.set(unit.entrance, floorsMap);
    }
    const sortUnits = (list: BuildingUnit[]) =>
      list.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, "mn", { numeric: true }));
    return [...byEntrance]
      .sort((a, b) => a[0].localeCompare(b[0], "mn", { numeric: true }))
      .map(([entrance, floorsMap]) => ({
        entrance,
        floors: [...floorsMap]
          .sort((a, b) => a[0] === null ? 1 : b[0] === null ? -1 : b[0] - a[0])
          .map(([floor, list]) => [floor, sortUnits(list)] as const),
      }));
  }, [units]);

  function refreshAll() {
    buildingList.refresh();
    unitList.refresh();
    refreshHouseholds();
  }

  const current = openUnit
    ? (units?.find((unit) => unit.householdId === openUnit.unit.householdId) ?? openUnit.unit)
    : null;
  const lastFee = households?.[households.length - 1]?.monthlyFee;

  if (wizard)
    return (
      <BuildingWizard
        associationId={associationId}
        existingNames={buildings?.map((building) => building.name) ?? []}
        defaultFee={defaultMonthlyFee ?? lastFee}
        usesAssociationFee={Boolean(defaultMonthlyFee)}
        onCancel={() => setWizard(false)}
        onCreated={(id, total) => {
          setWizard(false);
          setSelectedId(id);
          setFilter("all");
          setQuery("");
          setMessage(`Байр болон ${total} тоот үүслээ. Тоот дээр дарж оршин суугч оноогоорой.`);
          refreshAll();
        }}
      />
    );

  return (
    <div className="space-y-5">
      <section className={panel}>
        <SectionHeader
          icon={Building2}
          title="Байр & тоот"
          description={buildings ? `${buildings.length} байр` : undefined}
          action={
            <button
              type="button"
              className={primary}
              onClick={() => {
                setMessage("");
                setWizard(true);
              }}
            >
              <Plus size={16} aria-hidden />
              Байр нэмэх
            </button>
          }
        />
        <div className="mt-4 space-y-4">
          <Status loading={buildingList.loading} error={buildingList.error} retry={buildingList.refresh} />
          {message && <Notice tone="success">{message}</Notice>}
          {buildings?.length === 0 && (
            <EmptyState
              icon={Building2}
              title="Байр бүртгэлгүй байна"
              description="Орц, давхар, айлын тоогоо оруулахад тоотууд автоматаар үүснэ."
            >
              <button type="button" className={primary} onClick={() => setWizard(true)}>
                <Plus size={16} />
                Эхний байраа бүртгэх
              </button>
            </EmptyState>
          )}
          {buildings && buildings.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {buildings.map((building) => {
                const active = building.id === selected?.id;
                return (
                  <button
                    key={building.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(building.id);
                      setEditingBuildingId("");
                      setChecked([]);
                      setFilter("all");
                      setQuery("");
                    }}
                    aria-pressed={active}
                    className={`rounded-2xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary ${
                      active
                        ? "border-soh-primary bg-soh-primary-soft/50 ring-2 ring-soh-primary/15"
                        : "border-soh-line bg-white hover:border-soh-primary-300"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-bold text-soh-ink">{building.name}</p>
                        {building.address && (
                          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-soh-muted">
                            <MapPin size={12} className="shrink-0" />
                            {building.address}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-bold tabular-nums text-soh-primary-strong ring-1 ring-soh-line">
                        {building.stats.units} тоот
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-soh-hint">
                      {[
                        building.entranceCount && `${building.entranceCount} орц`,
                        building.floors && `${building.floors} давхар`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <div className="mt-3">
                      <StatBar building={building} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {selected && (
        <section className={panel}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-soh-ink">{selected.name}</h2>
              <p className="text-sm text-soh-muted">Тоот дээр дарж байршил, оршин суугч, төлбөрийг харна.</p>
            </div>
            <label className="relative block w-full sm:w-64">
              <span className="sr-only">Тоот, нэрээр хайх</span>
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Тоот, нэрээр хайх"
                className={`${input} mt-0 pl-9`}
              />
            </label>
          </div>

          {editingBuildingId === selected.id && (
            <BuildingDetailsEditor
              key={selected.id}
              associationId={associationId}
              building={selected}
              onClose={() => setEditingBuildingId("")}
              onSaved={() => {
                setEditingBuildingId("");
                setMessage("Байрны мэдээлэл хадгалагдлаа.");
                refreshAll();
              }}
            />
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            {editingBuildingId !== selected.id && (
              <button type="button" className={secondary} onClick={() => setEditingBuildingId(selected.id)}>
                <Pencil size={16} aria-hidden="true" /> Байрны мэдээлэл засах
              </button>
            )}
            <button type="button" className={secondary} aria-pressed={archived} onClick={() => {
              setArchived((value) => !value);
              setChecked([]);
              setFilter("all");
            }}>
              {archived ? "Бүртгэлтэй тоотууд" : "Архивласан тоотууд"}
            </button>
            <button type="button" className={secondary} aria-pressed={selecting} onClick={() => {
              setSelecting((value) => !value);
              setChecked([]);
            }}>
              {selecting ? "Сонголт дуусгах" : "Олон тоот сонгох"}
            </button>
          </div>
          {selecting && checked.length > 0 && (
            <BulkUnitActions key={String(archived)} base={base} ids={checked} archived={archived}
              usesAssociationFee={Boolean(defaultMonthlyFee)}
              onSaved={refreshAll} onClear={() => setChecked([])} />
          )}

          {/* Legend = шүүлтүүр (similarity) */}
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Төлвөөр шүүх">
            <button
              type="button"
              onClick={() => setFilter("all")}
              aria-pressed={filter === "all"}
              className={`rounded-full border px-3 py-1.5 text-xs font-bold ${
                filter === "all" ? "border-soh-ink bg-soh-ink text-white" : "border-soh-line bg-white text-soh-ink-soft"
              }`}
            >
              Бүгд {units?.length ?? 0}
            </button>
            {(Object.keys(STATUS_STYLE) as StatusKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(filter === key ? "all" : key)}
                aria-pressed={filter === key}
                disabled={!counts[key]}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold disabled:opacity-40 ${
                  filter === key ? "border-soh-primary bg-soh-primary-soft text-soh-ink" : "border-soh-line bg-white text-soh-ink-soft"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${STATUS_STYLE[key].dot}`} />
                {STATUS_STYLE[key].label} {counts[key]}
              </button>
            ))}
          </div>

          <div className="mt-4">
            <Status loading={unitList.loading} error={unitList.error} retry={unitList.refresh} />
            {units && units.length === 0 && (
              <p className="py-8 text-center text-sm text-soh-muted">{archived ? "Архивласан тоот алга." : "Энэ байранд тоот алга."}</p>
            )}
            {units && units.length > 0 && (
              <div className="flex gap-4 overflow-x-auto pb-2">
                {grid.map(({ entrance, floors }) => (
                  <div key={entrance || "-"} className="shrink-0 rounded-2xl bg-soh-canvas p-3">
                    <p className="mb-2 text-center text-xs font-bold uppercase tracking-wider text-soh-hint">
                      {entrance ? `${entrance} орц` : "Орцгүй"}
                    </p>
                    <div className="space-y-1.5">
                      {floors.map(([floor, list]) => (
                        <div key={String(floor)} className="flex items-center gap-1.5">
                          <span className="w-6 shrink-0 text-right text-[10px] font-semibold text-soh-faint">
                            {floor ?? "—"}
                          </span>
                          {list.map((unit) => {
                            const status = unitStatus(unit);
                            const visible = matches(unit);
                            return (
                              <button
                                key={unit.householdId}
                                type="button"
                                aria-pressed={selecting ? checked.includes(unit.householdId) : undefined}
                                onClick={() => selecting ? selectUnit(unit.householdId) : setOpenUnit({ unit, buildingId: selected.id, buildingName: selected.name })}
                                title={`${unit.unitNumber} · ${STATUS_STYLE[status.key].label}${
                                  unit.resident ? ` · ${unit.resident.maskedName}` : ""
                                }`}
                                className={`h-9 min-w-12 rounded-lg px-1.5 text-xs font-bold tabular-nums ring-1 ring-inset transition hover:-translate-y-px hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary ${
                                  STATUS_STYLE[status.key].cell
                                } ${unit.isActive ? "" : "opacity-60 [border-style:dashed]"} ${
                                  visible ? "" : "opacity-15"
                                } ${selecting && checked.includes(unit.householdId) ? "ring-2 ring-soh-primary" : ""}`}
                              >
                                {unit.unitNumber}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {units && units.length > 0 && (
              <p className="mt-2 text-xs text-soh-hint">Бүдэг тоот — нэхэмжлэлд хамрагдаагүй (идэвхгүй).</p>
            )}
          </div>
        </section>
      )}

      {current && openUnit && (
        <UnitDrawer
          key={current.householdId}
          associationId={associationId}
          buildingId={openUnit.buildingId}
          buildingName={openUnit.buildingName}
          buildings={buildings ?? [{ id: openUnit.buildingId, name: openUnit.buildingName }]}
          unit={current}
          household={households?.find((household) => household.id === current.householdId)}
          onClose={() => setOpenUnit(null)}
          onChanged={refreshAll}
          onLocationSaved={(id) => {
            setOpenUnit(null);
            setSelectedId(id);
            setChecked([]);
            setFilter("all");
            setQuery("");
            setMessage("Тоотын байршил хадгалагдлаа.");
            refreshAll();
          }}
          onEdit={(household) => {
            setOpenUnit(null);
            editHousehold(household);
          }}
        />
      )}
    </div>
  );
}
