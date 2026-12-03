"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Copy, KeyRound, Pencil, Search, UserMinus, UserRound, X } from "lucide-react";
import { useSohLoad, useSohRequest } from "./hooks";
import { OneOffInvoiceForm } from "./UnitBillingActions";
import { UnitAgreements } from "./UnitAgreements";
import { UnitLocationEditor } from "./LocationEditors";
import { ChargeActions } from "./ChargeActions";
import { money, type Building, type BuildingUnit, type Charge, type Household, type MaskedResident } from "./types";
import { Badge, Notice, Status, input, primary, secondary } from "./ui";

/*
 * Тоотын drawer (A3).
 * Common region: нэг тоотын бүх мэдээлэл, үйлдэл нэг самбарт.
 * Continuity: хэрэглэгч оноох = хайх → masked баталгаажуулах → оноох.
 * Хувийн мэдээлэл POST body-оор (B4), хариу masked.
 */

export function unitStatus(unit: BuildingUnit) {
  if (Number(unit.balance.overdue) > 0) return { key: "overdue", label: "Хугацаа хэтэрсэн", tone: "danger" } as const;
  if (Number(unit.balance.unpaid) > 0) return { key: "unpaid", label: "Төлөгдөөгүй", tone: "warning" } as const;
  if (unit.resident) return { key: "connected", label: "Холбогдсон", tone: "success" } as const;
  if (unit.invite) return { key: "invited", label: "Урилга илгээсэн", tone: "info" } as const;
  return { key: "empty", label: "Хэрэглэгчгүй", tone: "neutral" } as const;
}

export function UnitDrawer({
  associationId,
  buildingId,
  buildingName,
  buildings,
  unit,
  household,
  onClose,
  onChanged,
  onLocationSaved,
  onEdit,
}: {
  associationId: string;
  buildingId: string;
  buildingName: string;
  buildings: readonly Pick<Building, "id" | "name">[];
  unit: BuildingUnit;
  household?: Household;
  onClose: () => void;
  onChanged: () => void;
  onLocationSaved: (buildingId: string) => void;
  onEdit: (household: Household) => void;
}) {
  const request = useSohRequest();
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [identifier, setIdentifier] = useState("");
  const [found, setFound] = useState<MaskedResident | null>(null);
  const [showInvoices, setShowInvoices] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [invite, setInvite] = useState("");
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editingLocation, setEditingLocation] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);
  const base = `/associations/${associationId}`;
  const status = unitStatus(unit);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function run(kind: string, operation: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    setError("");
    setMessage("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Алдаа гарлаа.");
    } finally {
      busy.current = false;
      setPending("");
    }
  }

  function lookup(event: FormEvent) {
    event.preventDefault();
    void run("lookup", async () => {
      setFound(null);
      const result = await request<{ user: MaskedResident }>(`${base}/users/lookup`, {
        method: "POST",
        body: JSON.stringify({ identifier: identifier.trim() }),
      });
      setFound(result.user);
    });
  }

  function assign() {
    if (!found) return;
    void run("assign", async () => {
      await request(`${base}/households/${unit.householdId}/resident`, {
        method: "POST",
        body: JSON.stringify({ identifier: identifier.trim(), expectedUserId: found.id }),
      });
      setMessage(`${unit.unitNumber} тоотод ${found.maskedName} оноогдлоо.`);
      setFound(null);
      setIdentifier("");
      onChanged();
    });
  }

  function unlink() {
    if (!unit.resident) return;
    const expectedUserId = unit.resident.id;
    void run("unlink", async () => {
      await request(`${base}/households/${unit.householdId}/resident`, {
        method: "DELETE",
        body: JSON.stringify({ expectedUserId }),
      });
      setMessage("Хэрэглэгчийг тоотоос салгалаа.");
      onChanged();
    });
  }

  function changeUnit(action: "archive" | "restore" | "delete") {
    void run(action, async () => {
      const path = `${base}/households/${unit.householdId}`;
      await request(action === "delete" ? path : `${path}/${action}`, {
        method: action === "delete" ? "DELETE" : "POST",
      });
      onChanged();
      onClose();
    });
  }

  function createInvite() {
    void run("invite", async () => {
      const result = await request<{ inviteCode: string }>(`${base}/households/${unit.householdId}/invite`, {
        method: "POST",
      });
      setCopied(false);
      setInvite(result.inviteCode);
      onChanged();
    });
  }

  async function copyInvite() {
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(invite);
      setError("");
      setCopied(true);
    } catch {
      setCopied(false);
      setError("Урилгын кодыг сонгоод гараар хуулна уу.");
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="soh-unit-title"
      onCancel={(event) => {
        if (pending || savingLocation) event.preventDefault();
        else onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending && !savingLocation) onClose();
      }}
      className="fixed inset-0 mx-0 mb-0 mt-auto max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-[28px] border-0 bg-white p-0 shadow-2xl backdrop:bg-slate-950/40 backdrop:backdrop-blur-[2px] sm:mx-auto sm:max-w-lg lg:my-0 lg:ml-auto lg:mr-0 lg:h-dvh lg:max-h-none lg:max-w-md lg:rounded-none lg:rounded-l-3xl"
    >
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-soh-divider bg-white px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-soh-hint">
            {buildingName}
            {unit.entrance && ` · ${unit.entrance} орц`}
            {unit.floor !== null && ` · ${unit.floor} давхар`}
          </p>
          <h2 id="soh-unit-title" className="text-xl font-extrabold text-soh-ink">
            {unit.unitNumber} тоот
          </h2>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={status.tone}>{status.label}</Badge>
            <Badge tone={unit.isActive ? "info" : "neutral"}>{unit.archivedAt ? "Архивласан" : unit.isActive ? "Сар бүр нэхэмжилнэ" : "Нэхэмжлэхгүй"}</Badge>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={Boolean(pending) || savingLocation}
          aria-label="Хаах"
          className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100"
        >
          <X size={18} />
        </button>
      </header>

      <div className="space-y-5 p-5">
        {/* Proximity: санхүүгийн мэдээлэл нэг мөрөнд */}
        <dl className="grid grid-cols-3 gap-2 rounded-2xl bg-soh-canvas p-3 text-center">
          <div>
            <dt className="text-[11px] text-soh-muted">Сарын төлбөр</dt>
            <dd className="mt-0.5 text-sm font-bold tabular-nums text-soh-ink">{money(unit.monthlyFee)}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-soh-muted">Төлөгдөөгүй</dt>
            <dd className="mt-0.5 text-sm font-bold tabular-nums text-soh-warning">{money(unit.balance.unpaid)}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-soh-muted">Хугацаа хэтэрсэн</dt>
            <dd className="mt-0.5 text-sm font-bold tabular-nums text-soh-danger">{money(unit.balance.overdue)}</dd>
          </div>
        </dl>

        {message && <Notice tone="success">{message}</Notice>}

        {editingLocation ? (
          <UnitLocationEditor
            associationId={associationId}
            buildingId={buildingId}
            buildings={buildings}
            unit={unit}
            onClose={() => setEditingLocation(false)}
            onSaved={onLocationSaved}
            onPendingChange={setSavingLocation}
          />
        ) : (
          <button type="button" className={secondary} onClick={() => setEditingLocation(true)} disabled={Boolean(pending)}>
            <Pencil size={16} aria-hidden="true" /> Тоотын байршил засах
          </button>
        )}

        <section>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-soh-hint">Оршин суугч</h3>
          {unit.resident ? (
            <div className="flex items-center gap-3 rounded-2xl border border-soh-line p-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-soh-primary-soft text-soh-primary">
                <UserRound size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold text-soh-ink">{unit.resident.maskedName}</p>
                <p className="text-xs text-soh-muted">{unit.resident.maskedPhone ?? "Утасгүй"} · MGL Store</p>
              </div>
              <button
                type="button"
                className={`${secondary} min-h-9 px-3 text-xs`}
                disabled={Boolean(pending)}
                onClick={unlink}
              >
                <UserMinus size={14} />
                Салгах
              </button>
            </div>
          ) : unit.archivedAt ? (
            <p className="text-sm text-soh-muted">Оршин суугч нэмэхдээ тоотыг сэргээнэ үү.</p>
          ) : (
            <div className="space-y-3">
              <form onSubmit={lookup} className="flex gap-2">
                <label className="relative block flex-1">
                  <span className="sr-only">MGL Store утас эсвэл имэйл</span>
                  <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={identifier}
                    onChange={(event) => {
                      setIdentifier(event.target.value);
                      setFound(null);
                    }}
                    required
                    maxLength={254}
                    autoComplete="off"
                    placeholder="MGL Store утас эсвэл имэйл"
                    className={`${input} mt-0 pl-9`}
                  />
                </label>
                <button className={secondary} disabled={Boolean(pending) || !identifier.trim()}>
                  {pending === "lookup" ? "Хайж байна…" : "Хайх"}
                </button>
              </form>
              <p className="text-xs text-soh-hint">
                Яг таарсан бүртгэл л олдоно. Нэр, утас хэсэгчлэн нуугдана.
              </p>
              {found && (
                <div className="rounded-2xl border border-soh-primary bg-soh-primary-soft/40 p-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-soh-primary text-white">
                      <UserRound size={20} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-soh-ink">{found.maskedName}</p>
                      <p className="text-xs text-soh-muted">{found.maskedPhone ?? "Утасгүй"}</p>
                    </div>
                  </div>
                  <button type="button" className={`${primary} mt-3 w-full`} disabled={Boolean(pending)} onClick={assign}>
                    <Check size={16} />
                    {pending === "assign" ? "Оноож байна…" : "Энэ хэрэглэгчийг оноох"}
                  </button>
                </div>
              )}
              {/* Олдохгүй үед хувилбар зам: урилгын код */}
              <div className="rounded-2xl border border-dashed border-slate-300 p-3">
                <p className="text-sm font-semibold text-slate-700">MGL Store бүртгэлгүй юу?</p>
                <p className="mt-0.5 text-xs text-soh-muted">Урилгын код өгөхөд оршин суугч өөрөө холбогдоно.</p>
                {invite ? (
                  <div className="mt-2 flex items-center gap-2">
                    <code className="min-w-0 flex-1 select-all break-all rounded-xl bg-soh-canvas px-3 py-2 font-mono text-sm font-bold">
                      {invite}
                    </code>
                    <button
                      type="button"
                      className={`${secondary} min-h-9 px-3`}
                      onClick={copyInvite}
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      {copied ? "Хуулагдлаа" : "Хуулах"}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`${secondary} mt-2 min-h-9 px-3 text-xs`}
                    disabled={Boolean(pending)}
                    onClick={createInvite}
                  >
                    <KeyRound size={14} />
                    {pending === "invite" ? "Үүсгэж байна…" : unit.invite ? "Шинэ урилгын код" : "Урилгын код үүсгэх"}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        <UnitAgreements associationId={associationId} buildingId={buildingId} unit={unit} />

        <section className="space-y-3 border-t border-soh-divider pt-4">
          <h3 className="text-sm font-bold text-soh-ink">Нэхэмжлэл</h3>
          {!unit.archivedAt && (
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-soh-primary">Нэг удаагийн нэхэмжлэл</summary>
              <OneOffInvoiceForm base={base} ids={[unit.householdId]} onSaved={() => { onChanged(); setShowInvoices(false); }} />
            </details>
          )}
          <details onToggle={(event) => setShowInvoices(event.currentTarget.open)} open={showInvoices}>
            <summary className="cursor-pointer text-sm font-semibold text-soh-primary">Төлөгдөөгүй нэхэмжлэлүүд</summary>
            {showInvoices && <UnitInvoices base={base} householdId={unit.householdId} onChanged={onChanged} />}
          </details>
        </section>
        <section className="space-y-2 border-t border-soh-divider pt-4">
          <button type="button" className={secondary} disabled={Boolean(pending)} onClick={() => changeUnit(unit.archivedAt ? "restore" : "archive")}>
            {unit.archivedAt ? "Тоот сэргээх" : "Тоот архивлах"}
          </button>
          <button type="button" className={secondary} disabled={Boolean(pending)} onClick={() => setConfirmDelete((current) => !current)}>
            Тоот устгах
          </button>
          {confirmDelete && (
            <div className="space-y-2">
              <p className="text-sm text-soh-muted">Нэхэмжлэлгүй тоотыг устгана. Устгасан тоотыг сэргээх боломжгүй.</p>
              <button type="button" className={secondary} disabled={Boolean(pending)} onClick={() => changeUnit("delete")}>Устгахыг батлах</button>
            </div>
          )}
        </section>
        <Status error={error} />
      </div>

      {household && (
        <footer className="sticky bottom-0 border-t border-soh-divider bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" className={`${secondary} w-full`} disabled={Boolean(pending) || savingLocation} onClick={() => onEdit(household)}>
            <Pencil size={16} />
            Айлын мэдээлэл, төлбөр засах
          </button>
        </footer>
      )}
    </dialog>
  );
}

type UnitInvoice = Pick<Charge, "amount" | "id" | "period" | "title" | "dueAt" | "paidAt">;
function UnitInvoices({ base, householdId, onChanged }: { base: string; householdId: string; onChanged: () => void }) {
  const invoices = useSohLoad<{ charges: UnitInvoice[] }>(`${base}/outstanding/${householdId}`);
  return (
    <div className="mt-2">
      <Status loading={invoices.loading} error={invoices.error} retry={invoices.refresh} />
      {invoices.data?.charges.length === 0 && <p className="text-sm text-soh-muted">Үлдэгдэлгүй.</p>}
      <ul className="divide-y divide-soh-divider">
        {invoices.data?.charges.map((invoice) => (
          <li key={invoice.id} className="py-2">
            <p className="text-sm font-semibold">{invoice.title || invoice.period} · {money(invoice.amount)}</p>
            <ChargeActions base={base} charge={invoice} onChanged={() => { invoices.refresh(); onChanged(); }} />
          </li>
        ))}
      </ul>
    </div>
  );
}
