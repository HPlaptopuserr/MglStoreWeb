"use client";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { CheckCircle2, CornerDownLeft, Search } from "lucide-react";
import { useSohRequest } from "./hooks";
import { HouseholdResidents } from "./HouseholdResidents";
import { money, type Household, type MaskedResident } from "./types";
import { Field, Status, ghost, primary, secondary } from "./ui";

type HouseholdForm = {
  building: string;
  entrance: string;
  floor: string;
  unitNumber: string;
  residentName: string;
  phone: string;
  monthlyFee: string;
  isActive: boolean;
};

/** "45" → "46", "A-12" → "A-13"; тоогүй бол хоосон. */
function nextUnit(unit: string) {
  const match = unit.match(/^(.*?)(\d+)(\D*)$/);
  if (!match) return "";
  const [, prefix, digits, suffix] = match;
  return `${prefix}${String(Number(digits) + 1).padStart(digits.length, "0")}${suffix}`;
}

/** Proximity + common region: холбоотой талбаруудыг гарчигтай бүлэгт. */
function Group({
  title,
  className = "",
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl bg-white p-4 ring-1 ring-inset ring-slate-200/80">
      <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
        {title}
      </p>
      <div className={`grid gap-4 ${className}`}>{children}</div>
    </div>
  );
}

export function HouseholdEditor({
  associationId,
  associationMonthlyFee,
  household,
  defaults,
  onSaved,
  onSavedNext,
  onUnlinked,
  onClose,
}: {
  associationId: string;
  associationMonthlyFee: string | null;
  household?: Household;
  /** Шинэ айлд урьдчилан бөглөх утга (сүүлд нэмсэн айлын байр, орц, төлбөр). */
  defaults?: Partial<Pick<HouseholdForm, "building" | "entrance" | "monthlyFee">>;
  onSaved: (inviteCode?: string) => void;
  /** Шинэ айл хадгалаад формыг хаалгүй дараагийн айлд бэлдэнэ. */
  onSavedNext?: (inviteCode?: string) => void;
  onUnlinked?: () => void;
  onClose: () => void;
}) {
  const request = useSohRequest();
  const busy = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<HouseholdForm>({
    building: household?.building || defaults?.building || "",
    entrance: household?.entrance || defaults?.entrance || "",
    floor: household?.floor?.toString() ?? "",
    unitNumber: household?.unitNumber || "",
    residentName: household?.residentName || "",
    phone: household?.phone || "",
    monthlyFee: associationMonthlyFee ?? (household?.monthlyFee || defaults?.monthlyFee || ""),
    isActive: household?.isActive ?? true,
  });
  const [lookupIdentifier, setLookupIdentifier] = useState<string | null>(null);
  const identifier = lookupIdentifier ?? form.phone;
  const [match, setMatch] = useState<MaskedResident | null>(null);
  const [selected, setSelected] = useState<(MaskedResident & { identifier: string }) | null>(null);
  const [residentRevision, setResidentRevision] = useState(0);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const canContinue = !household && Boolean(onSavedNext);

  async function lookup() {
    if (!identifier.trim() || lookingUp) return;
    setLookupError("");
    setMatch(null);
    if (!household) setSelected(null);
    setLookingUp(true);
    try {
      const result = await request<{ user: MaskedResident }>(
        `/associations/${associationId}/users/lookup`,
        { method: "POST", body: JSON.stringify({ identifier: identifier.trim() }) },
      );
      setLookupIdentifier(identifier.trim());
      setMatch(result.user);
    } catch (cause) {
      setLookupError(cause instanceof Error ? cause.message : "Хайлт амжилтгүй боллоо.");
    } finally {
      setLookingUp(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || lookingUp) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as
      | HTMLButtonElement
      | null;
    const next = canContinue && submitter?.value !== "close";
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const result = await request<{ inviteCode?: string }>(
        `/associations/${associationId}/households${household ? `/${household.id}` : ""}`,
        {
          method: household ? "PATCH" : "POST",
          body: JSON.stringify({
            ...form,
            phone: form.phone.replace(/[()\s-]/g, ""),
            isActive: form.isActive && Number(form.monthlyFee) > 0,
            residentAccount: selected ? { id: selected.id, identifier: selected.identifier } : undefined,
          }),
        },
      );
      setLookupIdentifier(null);
      setMatch(null);
      setSelected(null);
      setLookupError("");
      if (household && selected) setResidentRevision((current) => current + 1);
      if (next && onSavedNext) {
        setAdded((current) => [
          ...current,
          `${form.building}/${form.entrance ? `${form.entrance}-` : ""}${form.unitNumber}`,
        ]);
        // Байр, орц, төлбөр хэвээр; тоот +1; оршин суугчийн мэдээлэл цэвэрлэгдэнэ.
        setForm((current) => ({
          ...current,
          unitNumber: nextUnit(current.unitNumber),
          residentName: "",
          phone: "",
        }));
        onSavedNext(result.inviteCode);
        requestAnimationFrame(() =>
          formRef.current
            ?.querySelector<HTMLInputElement>('input[name="residentName"]')
            ?.focus(),
        );
      } else {
        onSaved(result.inviteCode);
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Айл хадгалахад алдаа гарлаа.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const fee = Number(form.monthlyFee);
  return (
    <form
      ref={formRef}
      onSubmit={save}
      className="mt-5 rounded-2xl border border-soh-primary-200 bg-soh-primary-soft/50 p-4 sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-bold text-slate-900">
          {household ? "Айлын мэдээлэл засах" : "Шинэ айл нэмэх"}
        </h3>
        {household ? (
          <span className="text-sm text-slate-500">
            {household.building} / {household.entrance && `${household.entrance}-`}
            {household.unitNumber}
          </span>
        ) : (
          added.length > 0 && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full bg-soh-success-soft px-2.5 py-1 text-xs font-semibold text-soh-success"
            >
              <CheckCircle2 size={14} />
              {added.length} айл нэмэгдлээ · сүүлийнх {added[added.length - 1]}
            </span>
          )
        )}
      </div>
      <fieldset disabled={pending} className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Group title="Байршил" className="grid-cols-2">
          <Field
            label="Байр *"
            name="building"
            value={form.building}
            required
            maxLength={80}
            placeholder="12"
            autoFocus={!household && !form.building}
            onChange={(event) =>
              setForm({ ...form, building: event.target.value })
            }
          />
          <Field
            label="Орц"
            name="entrance"
            value={form.entrance}
            maxLength={30}
            placeholder="2"
            onChange={(event) =>
              setForm({ ...form, entrance: event.target.value })
            }
          />
          <Field
            label="Давхар"
            name="floor"
            type="number"
            min={-200}
            max={200}
            step={1}
            value={form.floor}
            onChange={(event) => setForm({ ...form, floor: event.target.value })}
          />
          <Field
            label="Тоот *"
            name="unitNumber"
            value={form.unitNumber}
            required
            maxLength={30}
            placeholder="45"
            autoFocus={!household && Boolean(form.building)}
            onChange={(event) =>
              setForm({ ...form, unitNumber: event.target.value })
            }
          />
        </Group>
        <Group title="Оршин суугч" className="sm:grid-cols-2">
          <Field
            label="Оршин суугчийн нэр"
            name="residentName"
            value={form.residentName}
            maxLength={120}
            placeholder="Овог нэр"
            autoComplete="off"
            onChange={(event) =>
              setForm({ ...form, residentName: event.target.value })
            }
          />
          <Field
            label="Холбоо барих утас"
            name="phone"
            value={form.phone}
            type="tel"
            inputMode="tel"
            maxLength={20}
            placeholder="9911 2233"
            autoComplete="off"
            onChange={(event) => setForm({ ...form, phone: event.target.value })}
          />
          <div className="col-span-2 space-y-2 border-t border-slate-100 pt-3">
            {!household?.archivedAt && (
              <>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Field
                      label="MGL Store хэрэглэгч хайх"
                      value={identifier}
                      placeholder="Утас эсвэл бүтэн имэйл"
                      autoComplete="off"
                      maxLength={254}
                      disabled={lookingUp}
                      onChange={(event) => {
                        setLookupIdentifier(event.target.value);
                        setMatch(null);
                        if (!household) setSelected(null);
                        setLookupError("");
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void lookup();
                        }
                      }}
                    />
                  </div>
                  <button type="button" className={secondary} disabled={lookingUp || !identifier.trim()} onClick={() => void lookup()}>
                    <Search size={16} aria-hidden="true" /> Хайх
                  </button>
                </div>
                <Status error={lookupError} loading={lookingUp} />
                {match && (!household || match.id !== selected?.id) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-soh-primary-soft px-3 py-2 text-sm">
                    <span className="font-semibold">{match.maskedName}{match.maskedPhone ? ` · ${match.maskedPhone}` : ""}</span>
                    {match.id === selected?.id ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-soh-success" role="status">
                        <CheckCircle2 size={15} aria-hidden="true" /> Сонгосон
                      </span>
                    ) : (
                      <button type="button" className={ghost}
                        onClick={() => setSelected({ ...match, identifier: identifier.trim() })}>
                        Энэ хэрэглэгчийг сонгох
                      </button>
                    )}
                  </div>
                )}
                {selected && (
                  <p className="text-xs text-slate-500">Сонгосон хэрэглэгч хадгалах үед тоотод холбогдоно.</p>
                )}
              </>
            )}
            {household && (
              <HouseholdResidents
                key={residentRevision}
                path={`/associations/${associationId}/households/${household.id}`}
                selection={selected}
                onClearSelection={() => { setSelected(null); setMatch(null); }}
                onUnlinked={onUnlinked}
              />
            )}
          </div>
        </Group>
        <div className="lg:col-span-2">
          <Group title="Төлбөр" className="items-end sm:grid-cols-2">
            <Field
              label={associationMonthlyFee ? "СӨХ-ийн сарын тариф (₮)" : "Сарын төлбөр ₮ *"}
              name="monthlyFee"
              value={form.monthlyFee}
              type="number"
              inputMode="decimal"
              min="0"
              max="999999999.99"
              step="0.01"
              required
              readOnly={Boolean(associationMonthlyFee)}
              placeholder="45000"
              hint={
                associationMonthlyFee
                  ? "Нэгдсэн тарифыг СӨХ-ийн тохиргооноос өөрчилнө."
                  : fee > 0
                  ? `${money(fee)} · өөрчлөлт зөвхөн цаашдын нэхэмжлэлд үйлчилнэ`
                  : "Өөрчлөлт зөвхөн цаашид үүсэх нэхэмжлэлд үйлчилнэ."
              }
              onChange={(event) =>
                setForm({ ...form, monthlyFee: event.target.value })
              }
            />
            <label className="mb-5 flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 has-[:checked]:border-soh-primary-300 has-[:checked]:bg-soh-primary-soft">
              <input
                type="checkbox"
                className="h-4 w-4 accent-soh-primary"
                checked={form.isActive && fee > 0}
                disabled={fee <= 0}
                onChange={(event) =>
                  setForm({ ...form, isActive: event.target.checked })
                }
              />
              Сарын нэхэмжлэл үүсгэх
            </label>
          </Group>
        </div>
      </fieldset>
      {error && (
        <div className="mt-4">
          <Status error={error} />
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {canContinue && (
          <p className="mr-auto hidden items-center gap-1.5 text-xs text-slate-500 sm:flex">
            <kbd className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-1.5 py-0.5 font-sans text-[11px] font-semibold text-slate-600">
              Enter <CornerDownLeft size={11} />
            </kbd>
            хадгалаад дараагийн айл
          </p>
        )}
        <button
          type="button"
          disabled={pending}
          className={secondary}
          onClick={onClose}
        >
          {added.length ? "Дуусгах" : "Болих"}
        </button>
        {canContinue ? (
          <>
            {/* DOM-д эхний submit = Enter дарахад ажиллах үйлдэл */}
            <button
              disabled={pending}
              value="next"
              className={`${primary} order-last w-full sm:w-auto`}
            >
              {pending ? "Хадгалж байна..." : "Хадгалаад дараагийн айл"}
            </button>
            <button disabled={pending} value="close" className={secondary}>
              Хадгалаад хаах
            </button>
          </>
        ) : (
          <button disabled={pending} className={primary}>
            {pending ? "Хадгалж байна..." : "Хадгалах"}
          </button>
        )}
      </div>
    </form>
  );
}
