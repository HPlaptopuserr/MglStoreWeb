"use client";
import { useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Pencil,
  Phone,
  Search,
  Send,
  UserPlus,
  Users,
} from "lucide-react";
import { useSohLoad, useSohRequest } from "./hooks";
import { RecordsAudit } from "./RecordsAudit";
import { HouseholdEditor } from "./HouseholdEditor";
import { HouseholdResidents } from "./HouseholdResidents";
import {
  money,
  type Building,
  type Household,
  type Association,
} from "./types";
import {
  Badge,
  EmptyState,
  Notice,
  SectionHeader,
  Status,
  ghost,
  input,
  panel,
  placeLabel,
  primary,
  secondary,
} from "./ui";

/*
 * «Айл өрх» хэсэг: айлын жагсаалт (desktop хүснэгт, утсанд карт), хайлт, урилга, засварлагч.
 * AssociationWorkspace-аас салгасан (W-R1). Логик, API дуудлага өөрчлөгдөөгүй.
 */

export type SohLoad<T> = { data: T | null; loading: boolean; error: string; refresh: () => void };
export type EditingHousehold = Household | "new" | null;

const th = "px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500";
const td = "px-4 py-3.5 align-middle";

export function HouseholdsPanel({
  association,
  households,
  editing,
  setEditing,
}: {
  association: Association;
  households: SohLoad<{ households: Household[] }>;
  editing: EditingHousehold;
  setEditing: (editing: EditingHousehold) => void;
}) {
  const request = useSohRequest();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  async function act(operation: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setMessage("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Алдаа гарлаа.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const [invite, setInvite] = useState("");
  const [copied, setCopied] = useState(false);
  const [query, setQuery] = useState("");
  const [residentRevision, setResidentRevision] = useState(0);
  const buildings = useSohLoad<{ buildings: Building[] }>(`/associations/${association.id}/buildings`);
  function sendInvite(household: Household) {
    void act(async () => {
      const result = await request<{ inviteCode: string }>(
        `/associations/${association.id}/households/${household.id}/invite`,
        { method: "POST" },
      );
      showInvite(result.inviteCode);
    });
  }
  function startAdding() {
    setInvite("");
    setEditing("new");
  }
  function showInvite(code: string) {
    setCopied(false);
    setInvite(code);
  }
  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(invite);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  const list = households.data?.households;
  const activeCount = list?.filter((item) => item.isActive).length ?? 0;
  const connectedCount = list?.filter((item) => item.residentUserId).length ?? 0;
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? list?.filter((item) =>
        [
          `${item.building}/${item.entrance}-${item.unitNumber}`,
          item.building,
          item.unitNumber,
          item.residentName,
          item.phone ?? "",
        ].some((value) => value.toLowerCase().includes(needle)),
      )
    : list;
  const last = list?.[list.length - 1];

  function openHousehold(household: Household) {
    setInvite("");
    setMessage("");
    setEditing(household);
    window.scrollTo({ top: 0 });
  }

  if (editing && editing !== "new") {
    const household = list?.find(({ id }) => id === editing.id) ?? editing;
    return (
      <section className={panel} aria-label={placeLabel(household)}>
        <button type="button" className={secondary} onClick={() => setEditing(null)}>
          <ArrowLeft size={16} aria-hidden="true" /> Айлын жагсаалт руу буцах
        </button>
        <h2 className="mt-4 text-xl font-bold text-soh-ink">{placeLabel(household)}</h2>
        <div className="mt-4 space-y-3">
          {message && <Notice tone="success">{message}</Notice>}
          <HouseholdResidents
            key={`${household.id}:${residentRevision}`}
            path={`/associations/${association.id}/households/${household.id}`}
            onUnlinked={() => {
              households.refresh();
              setMessage("Хэрэглэгчийг тоотоос салгалаа.");
            }}
          />
        </div>
        <HouseholdEditor
          key={editing.id}
          associationId={association.id}
          household={household}
          onClose={() => setEditing(null)}
          onSaved={() => {
            households.refresh();
            setMessage("Айлын мэдээлэл хадгалагдлаа.");
            setResidentRevision((current) => current + 1);
          }}
        />
      </section>
    );
  }

  return (
    <>
      <Status error={error} />
      {message && <Notice tone="success">{message}</Notice>}
        <section className={panel}>
          <SectionHeader
            title="Айл өрхийн бүртгэл"
            description={
              list
                ? `${list.length} айл · ${activeCount} идэвхтэй · ${connectedCount} mini app холбогдсон`
                : undefined
            }
            action={
              <button type="button" className={primary} onClick={startAdding}>
                <UserPlus size={16} />
                Айл нэмэх
              </button>
            }
          />
          {editing === "new" && (
            <HouseholdEditor
              associationId={association.id}
              defaults={
                last
                  ? {
                      building: last.building,
                      entrance: last.entrance,
                      monthlyFee: last.monthlyFee,
                    }
                  : undefined
              }
              onClose={() => setEditing(null)}
              onSaved={(code) => {
                setEditing(null);
                if (code) showInvite(code);
                households.refresh();
              }}
              onSavedNext={(code) => {
                if (code) showInvite(code);
                households.refresh();
              }}
            />
          )}
          {invite && (
            // Common region + proximity: код, хуулах товч, заавар нэг хайрцагт
            <div
              role="status"
              className="mt-5 rounded-2xl border border-soh-primary-200 bg-soh-primary-soft p-4 sm:p-5"
            >
              <p className="flex items-center gap-2 text-sm font-bold text-soh-navy">
                <KeyRound size={16} />
                Оршин суугчид өгөх урилгын код
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 select-all break-all rounded-xl bg-white px-4 py-3 font-mono text-base font-semibold text-slate-900 ring-1 ring-inset ring-soh-primary-200">
                  {invite}
                </code>
                <button
                  type="button"
                  onClick={() => void copyInvite()}
                  className={`${primary} shrink-0`}
                >
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  {copied ? "Хуулагдлаа" : "Хуулах"}
                </button>
              </div>
              <p className="mt-2 text-xs text-soh-primary-strong/80">
                Mini app → СӨХ → Айлтай холбогдох хэсэгт оруулна. Нэг удаа
                ашиглагдана, 7 хоног хүчинтэй.
              </p>
            </div>
          )}
          <div className="mt-5">
            <Status
              loading={households.loading}
              error={households.error}
              retry={households.refresh}
            />
            {list && list.length > 0 && (
              <RecordsAudit
                households={list}
                buildingNames={buildings.data?.buildings.map((building) => building.name)}
                onEdit={openHousehold}
              />
            )}
            {list && list.length > 0 && (
              <>
                <label className="relative mb-4 block">
                  <span className="sr-only">Айл хайх</span>
                  <Search
                    size={16}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Тоот, нэр, утсаар хайх"
                    className={`${input} mt-0 pl-9`}
                  />
                </label>
                {visible && visible.length === 0 && (
                  <p className="py-8 text-center text-sm text-slate-500">
                    «{query}» хайлтад тохирох айл алга.
                  </p>
                )}
                {/* Утас: карт жагсаалт (common region нэг айл = нэг карт) */}
                <ul className="space-y-2 sm:hidden">
                  {visible?.map((household) => (
                    <li
                      key={household.id}
                      className={`rounded-xl border border-slate-200 p-3.5 ${
                        household.isActive ? "bg-white" : "bg-slate-50 text-slate-400"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <button type="button" className={`${ghost} -mx-2.5 -my-1.5 font-bold`}
                            onClick={() => openHousehold(household)}>
                            {household.building} / {household.entrance && `${household.entrance}-`}{household.unitNumber}
                          </button>
                          <p className="mt-0.5 truncate text-sm text-slate-600">
                            {household.residentName || "Нэр бүртгэлгүй"}
                          </p>
                          {household.phone && (
                            <a
                              href={`tel:${household.phone}`}
                              className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-soh-primary"
                            >
                              <Phone size={12} />
                              {household.phone}
                            </a>
                          )}
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-900">
                          {money(household.monthlyFee)}
                        </span>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {household.isActive ? (
                          <Badge tone="success">Идэвхтэй</Badge>
                        ) : (
                          <Badge tone="neutral">Нэхэмжлэхгүй</Badge>
                        )}
                        {household.residentUserId ? (
                          <Badge tone="info">Холбогдсон</Badge>
                        ) : (
                          <Badge tone="warning">Холбогдоогүй</Badge>
                        )}
                        <span className="ml-auto flex gap-1">
                          <button
                            type="button"
                            className={ghost}
                            onClick={() => openHousehold(household)}
                          >
                            <Pencil size={14} />
                            Засах
                          </button>
                          {!household.residentUserId && (
                            <button
                              type="button"
                              disabled={pending}
                              className={`${ghost} text-slate-600 hover:bg-slate-100`}
                              onClick={() => sendInvite(household)}
                            >
                              <Send size={14} />
                              Урилга
                            </button>
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                {/* Desktop: хүснэгт */}
                {visible && visible.length > 0 && (
                  <div className="-mx-5 hidden overflow-x-auto sm:-mx-6 sm:block">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead className="border-y border-slate-100 bg-slate-50/70">
                        <tr>
                          <th className={`${th} pl-5 sm:pl-6`}>Байр / тоот</th>
                          <th className={th}>Оршин суугч</th>
                          <th className={`${th} text-right`}>Сарын төлбөр</th>
                          <th className={th}>Төлөв</th>
                          <th className={`${th} pr-5 sm:pr-6`}>
                            <span className="sr-only">Үйлдэл</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visible.map((household) => (
                          <tr
                            key={household.id}
                            className={`transition hover:bg-slate-50/70 ${
                              household.isActive ? "" : "text-slate-400"
                            }`}
                          >
                            <td className={`${td} whitespace-nowrap pl-5 font-semibold sm:pl-6`}>
                              <button type="button" className={`${ghost} -ml-2.5`}
                                onClick={() => openHousehold(household)}>
                                {household.building} / {household.entrance && `${household.entrance}-`}{household.unitNumber}
                              </button>
                            </td>
                            <td className={td}>
                              <p className={household.isActive ? "text-slate-800" : ""}>
                                {household.residentName || "Нэр бүртгэлгүй"}
                              </p>
                              {household.phone && (
                                <p className="mt-0.5 text-xs text-slate-500">
                                  {household.phone}
                                </p>
                              )}
                            </td>
                            <td className={`${td} whitespace-nowrap text-right font-semibold tabular-nums`}>
                              {money(household.monthlyFee)}
                            </td>
                            <td className={td}>
                              {/* Similarity: төлөв бүр ижил хэлбэрийн badge */}
                              <div className="flex flex-wrap gap-1.5">
                                {household.isActive ? (
                                  <Badge tone="success">Идэвхтэй</Badge>
                                ) : (
                                  <Badge tone="neutral">Нэхэмжлэхгүй</Badge>
                                )}
                                {household.residentUserId ? (
                                  <Badge tone="info">Mini app холбогдсон</Badge>
                                ) : (
                                  <Badge tone="warning">Холбогдоогүй</Badge>
                                )}
                              </div>
                            </td>
                            <td className={`${td} pr-5 sm:pr-6`}>
                              <div className="flex justify-end gap-1">
                                <button
                                  type="button"
                                  className={ghost}
                                  onClick={() => openHousehold(household)}
                                >
                                  <Pencil size={14} />
                                  Засах
                                </button>
                                {!household.residentUserId && (
                                  <button
                                    type="button"
                                    disabled={pending}
                                    className={`${ghost} text-slate-600 hover:bg-slate-100`}
                                    onClick={() => sendInvite(household)}
                                  >
                                    <Send size={14} />
                                    Урилга
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
            {list && !list.length && !editing && (
              <EmptyState
                icon={Users}
                title="Айл бүртгэлгүй байна"
                description="Эхний айлаа нэмээд урилгын кодоор оршин суугчийг mini app-тай холбоорой. Олон айлыг дараалан хурдан нэмэх боломжтой."
              >
                <button type="button" className={primary} onClick={startAdding}>
                  <UserPlus size={16} />
                  Эхний айлаа нэмэх
                </button>
              </EmptyState>
            )}
          </div>
        </section>
    </>
  );
}
