"use client";
import { useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { useSohRequest } from "./hooks";
import {
  money,
  type BuildingLayout,
  type BuildingPreview,
  type FloorUnitOverride,
} from "./types";
import { Field, Notice, Status, Stepper, Steps, primary, secondary } from "./ui";
import { FloorOverrides } from "./FloorOverrides";

/*
 * Байр үүсгэх wizard (A2).
 * Continuity: Байр → Бүтэц → Урьдчилан харах → Төлбөр, нэг шугамаар.
 * Closure / figure-ground: хадгалахаас өмнө бүх тоот grid-ээр харагдана.
 * Тоот үүсгэх алгоритм серверт (B1 preview) — client тооцоолохгүй.
 */

type EntranceRow = BuildingLayout["entrances"][number];
const STEP_TITLES = ["Байр", "Бүтэц", "Урьдчилан харах", "Төлбөр"];
function projectUnits(entrance: EntranceRow, maxUnits: number) {
  const counts = Array<number>(entrance.floors).fill(entrance.unitsPerFloor);
  if (entrance.unitsPerFloor > maxUnits) return null;
  const overridden = new Set<number>();
  for (const { fromFloor, toFloor, unitsPerFloor } of entrance.floorOverrides ??
    []) {
    if (
      !Number.isInteger(fromFloor) ||
      !Number.isInteger(toFloor) ||
      fromFloor < 1 ||
      toFloor < fromFloor ||
      toFloor > entrance.floors ||
      !Number.isInteger(unitsPerFloor) ||
      unitsPerFloor < 0 ||
      unitsPerFloor > maxUnits
    ) {
      return null;
    }
    for (let floor = fromFloor; floor <= toFloor; floor++) {
      if (overridden.has(floor)) return null;
      overridden.add(floor);
      counts[floor - 1] = unitsPerFloor;
    }
  }
  return counts.reduce((sum, count) => sum + count, 0);
}

export function BuildingWizard({
  associationId,
  existingNames,
  defaultFee,
  usesAssociationFee,
  onCancel,
  onCreated,
}: {
  associationId: string;
  existingNames: string[];
  defaultFee?: string;
  usesAssociationFee: boolean;
  onCancel: () => void;
  onCreated: (buildingId: string, total: number) => void;
}) {
  const request = useSohRequest();
  const busy = useRef(false);
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [numbering, setNumbering] =
    useState<BuildingLayout["numbering"]>("sequential");
  const [startNumber, setStartNumber] = useState(1);
  const [uniform, setUniform] = useState(true);
  const [entranceCount, setEntranceCount] = useState(1);
  const [floors, setFloors] = useState(9);
  const [unitsPerFloor, setUnitsPerFloor] = useState(4);
  const [uniformOverrides, setUniformOverrides] = useState<FloorUnitOverride[]>(
    [],
  );
  const [rows, setRows] = useState<EntranceRow[]>([
    { label: "1", floors: 9, unitsPerFloor: 4 },
  ]);
  const [skipped, setSkipped] = useState<Record<string, string[]>>({});
  const [monthlyFee, setMonthlyFee] = useState(defaultFee ?? "");
  // Хэрэглэгчийн шийдвэр: тоот = нэхэмжлэлийн нэгж; анхдагчаар бүх тоот нэхэмжлэлд хамрагдана.
  const [activateAll, setActivateAll] = useState(true);
  const [preview, setPreview] = useState<BuildingPreview | null>(null);
  const [pending, setPending] = useState<"" | "preview" | "create">("");
  const [error, setError] = useState("");

  const entrances: EntranceRow[] = useMemo(
    () =>
      uniform
        ? Array.from({ length: entranceCount }, (_, index) => ({
            label: String(index + 1),
            floors,
            unitsPerFloor,
            floorOverrides: uniformOverrides,
          }))
        : rows,
    [uniform, entranceCount, floors, unitsPerFloor, uniformOverrides, rows],
  );
  const maxUnitsPerFloor =
    numbering === "floor" ? Math.min(20, 100 - startNumber) : 20;
  const projected = entrances.map((row) => projectUnits(row, maxUnitsPerFloor));
  const invalidStructure = projected.some((count) => count === null);
  const hasOverrides = entrances.some((row) => row.floorOverrides?.length);
  const planned = projected.reduce<number>(
    (sum, count) => sum + (count ?? 0),
    0,
  );
  const skippedCount = Object.values(skipped).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const total = (preview?.total ?? planned) - skippedCount;
  const nameTaken = existingNames.some(
    (existing) => existing.trim().toLowerCase() === name.trim().toLowerCase(),
  );

  const layout = (withSkip: boolean): BuildingLayout => ({
    name: name.trim(),
    ...(address.trim() ? { address: address.trim() } : {}),
    numbering,
    startNumber,
    entrances: entrances.map((row) => ({
      ...row,
      ...(withSkip && skipped[row.label]?.length
        ? { skip: skipped[row.label] }
        : {}),
    })),
  });

  async function run(
    kind: "preview" | "create",
    operation: () => Promise<void>,
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    setError("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Алдаа гарлаа.");
    } finally {
      busy.current = false;
      setPending("");
    }
  }

  function loadPreview() {
    void run("preview", async () => {
      const result = await request<BuildingPreview>(
        `/associations/${associationId}/buildings/preview`,
        { method: "POST", body: JSON.stringify(layout(false)) },
      );
      setPreview(result);
      setSkipped({});
      setStep(2);
    });
  }

  function create() {
    void run("create", async () => {
      const result = await request<{ id: string }>(
        `/associations/${associationId}/buildings`,
        {
          method: "POST",
          body: JSON.stringify({ ...layout(true), monthlyFee, isActive: activateAll && Number(monthlyFee) > 0 }),
        },
      );
      onCreated(result.id, total);
    });
  }

  function toggleSkip(entrance: string, unit: string) {
    setSkipped((current) => {
      const list = current[entrance] ?? [];
      return {
        ...current,
        [entrance]: list.includes(unit)
          ? list.filter((item) => item !== unit)
          : [...list, unit],
      };
    });
  }

  // Урьдчилсан grid: орц бүр → давхар (дээрээс доош) → тоотууд
  const grid = useMemo(() => {
    const byEntrance = new Map<string, Map<number | null, string[]>>();
    for (const unit of preview?.units ?? []) {
      const floorsMap =
        byEntrance.get(unit.entrance) ?? new Map<number | null, string[]>();
      floorsMap.set(unit.floor, [
        ...(floorsMap.get(unit.floor) ?? []),
        unit.unitNumber,
      ]);
      byEntrance.set(unit.entrance, floorsMap);
    }
    return [...byEntrance].map(([entrance, floorsMap]) => ({
      entrance,
      floors: [...floorsMap].sort((a, b) => (b[0] ?? 0) - (a[0] ?? 0)),
    }));
  }, [preview]);

  const canNext =
    step === 0
      ? name.trim().length > 0 && !nameTaken
      : step === 1
        ? !invalidStructure &&
          planned > 0 &&
          planned <= 1000 &&
          entrances.every((row) => row.label.trim())
        : step === 2
          ? total > 0 && !preview?.conflicts.length
          : monthlyFee.trim() !== "" && Number.isFinite(Number(monthlyFee)) && Number(monthlyFee) >= 0;

  return (
    <section className="rounded-2xl border border-soh-primary-200 bg-white shadow-sm">
      <header className="flex items-center justify-between gap-3 border-b border-soh-divider px-5 py-4 sm:px-6">
        <h2 className="flex items-center gap-2 text-lg font-bold text-soh-ink">
          <Building2 size={20} className="text-soh-primary" />
          Шинэ байр бүртгэх
        </h2>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Хаах"
          className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100"
        >
          <X size={18} />
        </button>
      </header>
      <div className="px-5 pt-5 sm:px-6">
        <Steps items={STEP_TITLES} current={step} />
      </div>

      <div className="space-y-5 p-5 sm:p-6">
        {step === 0 && (
          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <Field
              label="Байрны нэр, дугаар *"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              placeholder="12А байр"
              autoFocus
              hint={
                nameTaken
                  ? "Ийм нэртэй байр бүртгэлтэй байна."
                  : "Оршин суугчид энэ нэрээр харагдана."
              }
            />
            <Field
              label="Хаяг"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              maxLength={500}
              placeholder="БЗД, 26-р хороо"
            />
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            {/* Proximity: дугаарлалтын тохиргоо нэг бүлэгт */}
            <fieldset className="grid gap-4 rounded-xl bg-soh-canvas p-4 sm:grid-cols-[1fr_200px]">
              <div>
                <legend className="text-sm font-semibold text-slate-700">
                  Тоот дугаарлалт
                </legend>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      {
                        id: "sequential",
                        title: "Дараалсан",
                        example: "1, 2, 3 … 144",
                      },
                      {
                        id: "floor",
                        title: "Давхар + дугаар",
                        example: "101, 102 … 1204",
                      },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.id}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border bg-white p-3 ${
                        numbering === option.id
                          ? "border-soh-primary ring-2 ring-soh-primary/15"
                          : "border-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="numbering"
                        className="mt-1 accent-soh-primary"
                        checked={numbering === option.id}
                        onChange={() => {
                          setNumbering(option.id);
                          if (option.id === "floor")
                            setStartNumber(Math.min(startNumber, 99));
                        }}
                      />
                      <span>
                        <span className="block text-sm font-bold text-slate-900">
                          {option.title}
                        </span>
                        <span className="block text-xs text-slate-500">
                          {option.example}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
              <Stepper
                label={
                  numbering === "floor" ? "Давхрын эхний тоот" : "Эхлэх тоот"
                }
                value={startNumber}
                min={1}
                max={numbering === "floor" ? 99 : 99999}
                onChange={setStartNumber}
              />
            </fieldset>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-bold text-slate-900">Орц, давхар</h3>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-soh-primary"
                  checked={!uniform}
                  onChange={(event) => {
                    const custom = event.target.checked;
                    if (custom) setRows(entrances);
                    setUniform(!custom);
                  }}
                />
                Орц бүр өөр бүтэцтэй
              </label>
            </div>

            {uniform ? (
              <div className="space-y-3">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Stepper
                    label="Орцны тоо"
                    value={entranceCount}
                    min={1}
                    max={20}
                    onChange={setEntranceCount}
                  />
                  <Stepper
                    label="Давхрын тоо"
                    value={floors}
                    min={1}
                    max={60}
                    onChange={setFloors}
                  />
                  <Stepper
                    label="Давхрын үндсэн айлын тоо"
                    value={unitsPerFloor}
                    min={1}
                    max={maxUnitsPerFloor}
                    onChange={setUnitsPerFloor}
                  />
                </div>
                <FloorOverrides
                  floors={floors}
                  standard={unitsPerFloor}
                  ranges={uniformOverrides}
                  onChange={setUniformOverrides}
                />
              </div>
            ) : (
              <div className="space-y-2">
                {rows.map((row, index) => (
                  <div
                    key={index}
                    className="space-y-3 rounded-xl border border-slate-200 p-3"
                  >
                    <div className="grid items-end gap-3 sm:grid-cols-[120px_1fr_1fr_auto]">
                      <Field
                        label="Орц"
                        value={row.label}
                        maxLength={30}
                        onChange={(event) =>
                          setRows(
                            rows.map((item, i) =>
                              i === index
                                ? { ...item, label: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                      <Stepper
                        label="Давхар"
                        value={row.floors}
                        min={1}
                        max={60}
                        onChange={(value) =>
                          setRows(
                            rows.map((item, i) =>
                              i === index ? { ...item, floors: value } : item,
                            ),
                          )
                        }
                      />
                      <Stepper
                        label="Давхрын үндсэн айлын тоо"
                        value={row.unitsPerFloor}
                        min={1}
                        max={maxUnitsPerFloor}
                        onChange={(value) =>
                          setRows(
                            rows.map((item, i) =>
                              i === index
                                ? { ...item, unitsPerFloor: value }
                                : item,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        className={`${secondary} px-3`}
                        disabled={rows.length === 1}
                        onClick={() =>
                          setRows(rows.filter((_, i) => i !== index))
                        }
                        aria-label={`${row.label} орц хасах`}
                      >
                        <X size={16} />
                      </button>
                    </div>
                    <FloorOverrides
                      floors={row.floors}
                      standard={row.unitsPerFloor}
                      ranges={row.floorOverrides ?? []}
                      onChange={(floorOverrides) =>
                        setRows(
                          rows.map((item, i) =>
                            i === index ? { ...item, floorOverrides } : item,
                          ),
                        )
                      }
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className={secondary}
                  disabled={rows.length >= 20}
                  onClick={() =>
                    setRows([
                      ...rows,
                      {
                        label: String(rows.length + 1),
                        floors: rows.at(-1)?.floors ?? 9,
                        unitsPerFloor: rows.at(-1)?.unitsPerFloor ?? 4,
                      },
                    ])
                  }
                >
                  <Plus size={16} />
                  Орц нэмэх
                </button>
              </div>
            )}

            <p
              className={`rounded-xl px-4 py-3 text-sm font-semibold ${
                invalidStructure || planned < 1 || planned > 1000
                  ? "bg-soh-danger-soft text-soh-danger"
                  : "bg-soh-primary-soft text-soh-primary-strong"
              }`}
            >
              {invalidStructure
                ? "Давхрын муж, давхардал болон айлын тоог шалгана уу."
                : uniform && !hasOverrides
                  ? `${entranceCount} орц × ${floors} давхар × ${unitsPerFloor} айл = ${planned} тоот`
                  : `${entrances.length} орц · нийт ${planned} тоот`}
              {!invalidStructure &&
                planned === 0 &&
                " · Дор хаяж нэг тоот үүсгэнэ."}
              {planned > 1000 && " · Нэг байранд 1000 хүртэл тоот."}
            </p>
          </div>
        )}

        {step === 2 && preview && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-600">
                <span className="font-bold text-slate-900">{total} тоот</span>{" "}
                үүснэ
                {skippedCount > 0 && (
                  <span className="text-soh-warning">
                    {" "}
                    · {skippedCount} хасагдсан
                  </span>
                )}
              </p>
              <p className="text-xs text-slate-500">
                Тоот дээр дарж хасах / буцаах (жишээ нь үйлчилгээний талбай)
              </p>
            </div>
            {preview.conflicts.map((conflict) => (
              <Notice key={conflict} tone="error">
                {conflict}
              </Notice>
            ))}
            <div className="flex gap-4 overflow-x-auto pb-2">
              {grid.map(({ entrance, floors: floorRows }) => (
                <div
                  key={entrance}
                  className="shrink-0 rounded-xl border border-slate-200 bg-soh-canvas p-3"
                >
                  <p className="mb-2 text-center text-xs font-bold uppercase tracking-wider text-slate-500">
                    {entrance} орц
                  </p>
                  <div className="space-y-1">
                    {floorRows.map(([floor, unitNumbers]) => (
                      <div
                        key={String(floor)}
                        className="flex items-center gap-1"
                      >
                        <span className="w-6 shrink-0 text-right text-[10px] font-semibold text-slate-400">
                          {floor ?? ""}
                        </span>
                        {unitNumbers.map((unit) => {
                          const off = skipped[entrance]?.includes(unit);
                          return (
                            <button
                              key={unit}
                              type="button"
                              onClick={() => toggleSkip(entrance, unit)}
                              aria-pressed={!off}
                              title={
                                off ? `${unit} — хасагдсан` : `${unit} тоот`
                              }
                              className={`h-7 min-w-11 rounded-md px-1 text-[11px] font-bold tabular-nums transition ${
                                off
                                  ? "border border-dashed border-slate-300 bg-white text-slate-300 line-through"
                                  : "bg-white text-soh-ink shadow-sm ring-1 ring-soh-line hover:ring-soh-primary"
                              }`}
                            >
                              {unit}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,360px)_1fr]">
            <div className="space-y-3">
              <Field
                label={usesAssociationFee ? "СӨХ-ийн сарын тариф (₮)" : "Анхдагч сарын төлбөр ₮ *"}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={monthlyFee}
                readOnly={usesAssociationFee}
                onChange={(event) => setMonthlyFee(event.target.value)}
                placeholder="45000"
                autoFocus
                hint={
                  usesAssociationFee
                    ? "Нэгдсэн тарифыг СӨХ-ийн тохиргооноос өөрчилнө."
                    : Number(monthlyFee) > 0
                    ? `${money(monthlyFee)} · тоот бүрт дараа нь өөрчилж болно`
                    : "Тоот бүрт дараа нь өөрчилж болно."
                }
              />
              {/* Proximity: төлбөр ба нэхэмжлэлд хамруулах сонголт нэг бүлэгт */}
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-soh-line bg-white p-3 has-[:checked]:border-soh-primary-300 has-[:checked]:bg-soh-primary-soft">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-soh-primary"
                  checked={activateAll && Number(monthlyFee) > 0}
                  disabled={Number(monthlyFee) <= 0}
                  onChange={(event) => setActivateAll(event.target.checked)}
                />
                <span>
                  <span className="block text-sm font-bold text-soh-ink">Бүх тоотыг сар бүрийн нэхэмжлэлд хамруулах</span>
                  <span className="block text-xs text-soh-muted">Оршин суугч холбогдоогүй ч нэхэмжлэл үүснэ. Өр тоотод хадгалагдана.</span>
                </span>
              </label>
            </div>
            {/* Common region: баталгаажуулах хураангуй */}
            <dl className="grid grid-cols-2 gap-3 rounded-xl bg-soh-canvas p-4 text-sm">
              <div>
                <dt className="text-slate-500">Байр</dt>
                <dd className="font-bold text-slate-900">{name}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Тоот</dt>
                <dd className="font-bold text-slate-900">{total}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Орц</dt>
                <dd className="font-bold text-slate-900">{entrances.length}</dd>
              </div>
              <div>
                <dt className="text-slate-500">
                  Сард нийт нэхэмжлэл
                </dt>
                <dd className="font-bold text-slate-900">
                  {activateAll && Number(monthlyFee) > 0
                    ? money(Number(monthlyFee) * total)
                    : "—"}
                </dd>
              </div>
              <p className="col-span-2 text-xs text-slate-500">
                {activateAll
                  ? "Оршин суугч холбогдоогүй ч сар бүр тоот бүрт нэхэмжлэл үүснэ. Хоосон, үйлчилгээний тоотыг дараа нь «Байр & тоот»-оос хасна."
                  : "Тоотууд нэхэмжлэлгүй үүснэ. Дараа нь «Айл өрх»-өөс нэг бүрчлэн нэхэмжлэлд хамруулна."}
              </p>
            </dl>
          </div>
        )}

        <Status error={error} />
      </div>

      <footer className="flex items-center justify-between gap-3 border-t border-soh-divider px-5 py-4 sm:px-6">
        <button
          type="button"
          className={secondary}
          disabled={Boolean(pending)}
          onClick={() => (step === 0 ? onCancel() : setStep(step - 1))}
        >
          {step === 0 ? (
            "Болих"
          ) : (
            <>
              <ArrowLeft size={16} />
              Буцах
            </>
          )}
        </button>
        <button
          type="button"
          className={`${primary} flex-1 sm:flex-none`}
          disabled={!canNext || Boolean(pending)}
          onClick={() =>
            step === 1
              ? loadPreview()
              : step === 3
                ? create()
                : setStep(step + 1)
          }
        >
          {pending ? (
            <>
              <Loader2 size={16} className="animate-spin" />
              {pending === "create" ? "Үүсгэж байна…" : "Тооцоолж байна…"}
            </>
          ) : step === 3 ? (
            <>
              <Check size={16} />
              {total} тоот үүсгэх
            </>
          ) : (
            <>
              {step === 1 ? "Урьдчилан харах" : "Үргэлжлүүлэх"}
              <ArrowRight size={16} />
            </>
          )}
        </button>
      </footer>
    </section>
  );
}
