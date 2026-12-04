"use client";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ReceiptText,
  RefreshCw,
} from "lucide-react";
import { useSohRequest, useSohLoad } from "./hooks";
import { ChargeActions } from "./ChargeActions";
import { PrintableInvoice } from "./PrintableInvoice";
import { ChargeBreakdown } from "./ChargeBreakdown";
import { HistoricalBilling } from "./HistoricalBilling";
import {
  money,
  dateLabel,
  currentMonth,
  type Association,
  type AdminCharge,
  type ChargeReport,
  type Household,
} from "./types";
import {
  Badge,
  ChargeBadge,
  EmptyState,
  Field,
  Notice,
  SectionHeader,
  StatTile,
  Status,
  chargeState,
  ghost,
  input,
  panel,
  primary,
  secondary,
  type Tone,
} from "./ui";

/*
 * «Нэхэмжлэл, тайлан» хэсэг: сарын нэхэмжлэл үүсгэх (continuity: 1→2→3 огноо),
 * тухайн сарын тайлан, задаргаа, Minu шалгалт. AssociationWorkspace-аас салгасан (W-R1).
 */

const reminderLabels: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "Хүлээгдэж буй", tone: "neutral" },
  SENDING: { label: "Илгээж байна", tone: "info" },
  SENT: { label: "Илгээсэн", tone: "success" },
  SKIPPED: { label: "Алгассан", tone: "neutral" },
  UNCERTAIN: { label: "Илгээлтийг шалгах шаардлагатай", tone: "warning" },
};

const th = "px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500";
const td = "px-4 py-2.5 align-middle";
const pageSize = 15;
const statuses = [
  ["all", "Бүх төлөв"],
  ["paid", "Төлсөн"],
  ["unpaid", "Төлөгдөөгүй"],
  ["overdue", "Хугацаа хэтэрсэн"],
  ["voided", "Хүчингүй"],
] as const;
type StatusFilter = (typeof statuses)[number][0];

function invoiceStatus(charge: AdminCharge): Exclude<StatusFilter, "all"> {
  if (charge.voidedAt) return "voided";
  if (charge.paidAt) return "paid";
  return chargeState(charge).overdue ? "overdue" : "unpaid";
}

function ReportPages({ page, pages, onChange }: {
  page: number;
  pages: number;
  onChange: (page: number) => void;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <button type="button" className={secondary} disabled={page === 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={16} aria-hidden="true" /> Өмнөх
      </button>
      <label className="flex items-center gap-2 text-sm text-soh-muted">
        <span className="sr-only">Хуудас сонгох</span>
        <select
          className="min-h-11 rounded-xl border border-slate-200 bg-white px-2 text-sm font-semibold text-soh-ink"
          value={page}
          onChange={(event) => onChange(Number(event.target.value))}
        >
          {Array.from({ length: pages }, (_, n) => (
            <option value={n + 1} key={n + 1}>{n + 1} / {pages}</option>
          ))}
        </select>
      </label>
      <button type="button" className={secondary} disabled={page === pages} onClick={() => onChange(page + 1)}>
        Дараах <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Continuity: нэхэмжлэлийн огноонуудыг дугаартай дараалалд. */
function TimelineStep({
  index,
  last = false,
  children,
}: {
  index: number;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="relative flex gap-3 sm:block">
      <div className="flex flex-col items-center sm:mb-3 sm:flex-row">
        <span className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-soh-primary text-xs font-bold text-white ring-4 ring-white">
          {index}
        </span>
        {!last && (
          <span
            aria-hidden="true"
            className="w-px flex-1 bg-soh-primary-200 sm:h-px sm:w-auto sm:flex-1"
          />
        )}
      </div>
      <div className="flex-1 pb-4 sm:pb-0 sm:pr-4">{children}</div>
    </div>
  );
}

export function BillingPanel({
  association,
  activeCount,
  households,
}: {
  association: Association;
  /** Идэвхтэй айлын тоо — ачаалагдаагүй бол undefined. */
  activeCount?: number;
  households: Household[];
}) {
  const request = useSohRequest();
  const [pending, setPending] = useState(false);
  const [printCharge, setPrintCharge] = useState<AdminCharge | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const reportList = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [building, setBuilding] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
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
  const [period, setPeriod] = useState(currentMonth);
  const [due, setDue] = useState(
    `${currentMonth()}-${String(association.dueDay).padStart(2, "0")}`,
  );
  const [reminder, setReminder] = useState(
    `${currentMonth()}-${String(association.reminderDay).padStart(2, "0")}`,
  );
  const report = useSohLoad<ChargeReport>(
    `/associations/${association.id}/charges?period=${period}`,
  );
  const preview = useSohLoad<{
    count: number; total: string;
    excluded: { householdId: string; reason: "inactive" | "archived" | "no_fee" | "already_billed" }[];
  }>(`/associations/${association.id}/billing/preview?period=${period || currentMonth()}`);
  const exclusionLabels = {
    inactive: "Нэхэмжлэхгүй", archived: "Архивласан", no_fee: "Тарифгүй", already_billed: "Нэхэмжлэлтэй",
  } as const;
  const exclusionCounts = preview.data?.excluded.reduce((counts, entry) => {
    counts[entry.reason]++;
    return counts;
  }, { inactive: 0, archived: 0, no_fee: 0, already_billed: 0 });
  function selectPeriod(value: string) {
    setPeriod(value);
    setPage(1);
    setBuilding("");
    setDue(`${value}-${String(association.dueDay).padStart(2, "0")}`);
    setReminder(`${value}-${String(association.reminderDay).padStart(2, "0")}`);
  }
  function bill(event: FormEvent) {
    event.preventDefault();
    void act(async () => {
      const result = await request<{ message: string }>(
        `/associations/${association.id}/billing`,
        {
          method: "POST",
          body: JSON.stringify({
            period,
            dueDate: due,
            reminderDate: reminder,
          }),
        },
      );
      setMessage(result.message);
      report.refresh();
      preview.refresh();
    });
  }
  const summary = report.data?.summary;
  const invoiced = Number(summary?.invoiced ?? 0);
  const collected = Number(summary?.collected ?? 0);
  const rate = invoiced > 0 ? Math.min(100, Math.round((collected / invoiced) * 100)) : 0;
  const charges = report.data?.charges ?? [];
  const buildings = [...new Set(charges.map((charge) => charge.household.building))];
  const selectedBuilding = buildings.includes(building) ? building : "";
  const tokens = search.toLocaleLowerCase("mn").trim().split(/[\s/]+/).filter(Boolean);
  const matches = charges.filter((charge) => {
    const household = charge.household;
    const text = [household.building, household.entrance, household.unitNumber, household.residentName]
      .join(" ").toLocaleLowerCase("mn");
    return (!selectedBuilding || household.building === selectedBuilding)
      && (statusFilter === "all" || invoiceStatus(charge) === statusFilter)
      && tokens.every((token) => text.includes(token));
  });
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * pageSize;
  const visibleCharges = matches.slice(start, start + pageSize);
  const filterActive = Boolean(selectedBuilding || tokens.length || statusFilter !== "all");

  return (
    <>
      <Status error={error} />
      {printCharge && <PrintableInvoice association={association} charge={printCharge} onClose={() => setPrintCharge(null)} />}
      {message && <Notice tone="success">{message}</Notice>}
      <HistoricalBilling
        key={association.id}
        associationId={association.id}
        dueDay={association.dueDay}
        households={households}
        onSaved={(value) => {
          if (value !== period) selectPeriod(value);
          else {
            report.refresh();
            preview.refresh();
          }
        }}
      />
        <>
          <section className={panel}>
            <SectionHeader
              icon={ReceiptText}
              title="Сарын нэхэмжлэл үүсгэх"
              description="Идэвхтэй айл бүрийн сарын төлбөрөөр үүсгэнэ. Үүссэн нэхэмжлэлийн дүн өөрчлөгдөхгүй."
            />
            <div className="mt-4 rounded-xl bg-soh-canvas p-3 text-sm">
              <Status error={preview.error} loading={preview.loading} retry={preview.refresh} />
              {period && preview.data && exclusionCounts && (
                <>
                  <p className="font-bold text-soh-ink">{preview.data.count} тоот · {money(preview.data.total)}</p>
                  {preview.data.excluded.length > 0 && (
                    <p className="mt-1 text-xs text-soh-muted">
                      {Object.entries(exclusionLabels).flatMap(([key, label]) => {
                        const count = exclusionCounts[key as keyof typeof exclusionCounts];
                        return count ? [`${label} ${count}`] : [];
                      }).join(" · ")}
                    </p>
                  )}
                </>
              )}
            </div>
            <form onSubmit={bill} className="mt-6">
              <div className="grid sm:grid-cols-3">
                <TimelineStep index={1}>
                  <Field
                    label="Сар"
                    type="month"
                    required
                    value={period}
                    onChange={(event) => selectPeriod(event.target.value)}
                  />
                </TimelineStep>
                <TimelineStep index={2}>
                  <Field
                    label="Сануулах огноо"
                    hint="Имэйл 09:00-оос илгээгдэнэ"
                    type="date"
                    required
                    value={reminder}
                    onChange={(event) => setReminder(event.target.value)}
                  />
                </TimelineStep>
                <TimelineStep index={3} last>
                  <Field
                    label="Төлөх эцсийн огноо"
                    type="date"
                    required
                    value={due}
                    onChange={(event) => setDue(event.target.value)}
                  />
                </TimelineStep>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                <p className="text-sm text-slate-500">
                  {preview.data ? `${preview.data.count} тоотод` : activeCount !== undefined ? `${activeCount} идэвхтэй тоотод` : "Идэвхтэй тоотуудад"}{" "}
                  <span className="font-semibold text-slate-800">{period}</span>{" "}
                  сарын нэхэмжлэл үүснэ.
                </p>
                <button disabled={pending || preview.loading || !preview.data?.count} className={primary}>
                  {pending ? "Үүсгэж байна..." : "Нэхэмжлэх үүсгэх"}
                </button>
              </div>
            </form>
          </section>
          <Status
            error={report.error}
            loading={report.loading}
            retry={report.refresh}
          />
          {report.data && summary && (
            <section className={`${panel} p-0 sm:p-0`}>
              <div className="p-5 sm:p-6">
                <SectionHeader
                  title={`${period} сарын тайлан`}
                  description={`${report.data.summary.paid} / ${report.data.summary.total} айл төлсөн`}
                  action={
                    <button
                      type="button"
                      onClick={report.refresh}
                      className={`${ghost} h-10 w-10 px-0`}
                      aria-label="Тайлан шинэчлэх"
                      title="Шинэчлэх"
                    >
                      <RefreshCw size={16} />
                    </button>
                  }
                />
                {/* Closure: цуглуулалтын хувийг бүтэн мөрөөр */}
                <div className="mt-5 grid gap-5 sm:grid-cols-3">
                  <StatTile label="Нийт нэхэмжилсэн" value={money(summary.invoiced)} />
                  <StatTile label="Төлөгдсөн" tone="success" value={money(summary.collected)} />
                  <StatTile
                    label="Үлдэгдэл"
                    tone="warning"
                    value={money(invoiced - collected)}
                  />
                </div>
                <div className="mt-5">
                  <div className="flex justify-between text-xs font-semibold text-slate-500">
                    <span>Цуглуулалт</span>
                    <span className="tabular-nums text-slate-800">{rate}%</span>
                  </div>
                  <div
                    className="mt-2 h-2.5 overflow-hidden rounded-full bg-amber-100"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={rate}
                    aria-label="Цуглуулалтын хувь"
                  >
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-[width]"
                      style={{ width: `${rate}%` }}
                    />
                  </div>
                </div>
              </div>
              {charges.length > 0 && (
                <div ref={reportList} tabIndex={-1} className="scroll-mt-24 space-y-4 border-t border-slate-100 p-5 focus:outline-none sm:px-6">
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                    <Field
                      label="Тоот, оршин суугч хайх"
                      type="search"
                      placeholder="95Б 101"
                      value={search}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setPage(1);
                      }}
                    />
                    <label className="block text-sm font-semibold text-slate-700">
                      Байр
                      <select className={input} value={selectedBuilding} onChange={(event) => {
                        setBuilding(event.target.value);
                        setPage(1);
                      }}>
                        <option value="">Бүх байр</option>
                        {buildings.map((name) => <option key={name}>{name}</option>)}
                      </select>
                    </label>
                    <label className="block text-sm font-semibold text-slate-700">
                      Төлөв
                      <select className={input} value={statusFilter} onChange={(event) => {
                        const status = statuses.find(([value]) => value === event.target.value);
                        if (status) setStatusFilter(status[0]);
                        setPage(1);
                      }}>
                        {statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm text-soh-muted" role="status">
                        {matches.length ? `${start + 1}–${start + visibleCharges.length} / ${matches.length} нэхэмжлэл` : "0 нэхэмжлэл"}
                        {filterActive && ` · Нийт ${charges.length}`}
                      </p>
                      {filterActive && (
                        <button className={ghost} type="button" onClick={() => {
                          setSearch("");
                          setBuilding("");
                          setStatusFilter("all");
                          setPage(1);
                        }}>Шүүлтүүр цэвэрлэх</button>
                      )}
                    </div>
                    {pages > 1 && <ReportPages page={currentPage} pages={pages} onChange={setPage} />}
                  </div>
                </div>
              )}
              {visibleCharges.length > 0 ? (
                <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="border-y border-slate-100 bg-slate-50/70">
                      <tr>
                        <th className={`${th} pl-5 sm:pl-6`}>Айл</th>
                        <th className={`${th} text-right`}>Дүн</th>
                        <th className={th}>Төлөх хугацаа</th>
                        <th className={th}>Төлөв</th>
                        <th className={`${th} pr-5 sm:pr-6`}>Имэйл сануулга</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleCharges.map((charge) => {
                        const status = chargeState(charge);
                        const reminderInfo = reminderLabels[charge.reminderStatus];
                        return (
                          <tr
                            key={charge.id}
                            className={`transition hover:bg-slate-50/70 ${
                              status.overdue ? "bg-soh-danger-soft/45" : ""
                            }`}
                          >
                            <td className={`${td} pl-5 sm:pl-6`}>
                              <p className="font-semibold text-slate-900">
                                {charge.household.building} /{" "}
                                {charge.household.unitNumber}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {charge.household.residentName}
                              </p>
                              {charge.title && <p className="mt-1 text-xs font-semibold">{charge.title}</p>}
                              <div className="mt-1 flex flex-wrap items-start gap-x-3">
                                <button type="button" className="rounded text-xs font-semibold text-soh-primary hover:underline" onClick={() => setPrintCharge(charge)}>Хэвлэх</button>
                                <details>
                                  <summary className="cursor-pointer text-xs font-semibold text-soh-primary">Үйлчилгээний задаргаа</summary>
                                  <div className="mt-2 max-w-xs rounded-lg bg-slate-50 p-3">
                                    <ChargeBreakdown charge={charge} />
                                  </div>
                                </details>
                              </div>
                            </td>
                            <td className={`${td} whitespace-nowrap text-right font-semibold tabular-nums`}>
                              {money(charge.amount)}
                            </td>
                            <td className={`${td} whitespace-nowrap`}>
                              {dateLabel(charge.dueAt)}
                            </td>
                            <td className={td}>
                              <div className="flex flex-wrap items-center gap-2">
                                {charge.voidedAt
                                  ? <Badge tone="neutral">Хүчингүй</Badge>
                                  : <ChargeBadge charge={charge} />}
                                {charge.payment && !charge.paidAt && (
                                  <button
                                    type="button"
                                    disabled={pending}
                                    className={`${ghost} min-h-7 px-2 py-0.5 text-xs`}
                                    onClick={() =>
                                      void act(async () => {
                                        await request(
                                          `/associations/${association.id}/payments/${charge.payment!.id}/check`,
                                          { method: "POST" },
                                        );
                                        report.refresh();
                                      })
                                    }
                                  >
                                    <RefreshCw size={12} />
                                    Minu шалгах
                                  </button>
                                )}
                              </div>
                              {charge.voidReason && <p className="mt-1 text-xs text-soh-muted">{charge.voidReason}</p>}
                              {charge.manualPaymentMethod && (
                                <p className="mt-1 text-xs text-soh-muted">
                                  {charge.manualPaymentMethod === "cash" ? "Бэлэн" : "Дансаар"} · {charge.manualPaymentNote}
                                </p>
                              )}
                              {!charge.payment && !charge.paidAt && !charge.voidedAt && (
                                <details className="mt-1">
                                  <summary className="cursor-pointer text-xs font-semibold text-soh-primary">Үйлдэл</summary>
                                  <ChargeActions
                                    base={`/associations/${association.id}`} charge={charge}
                                    onChanged={() => { report.refresh(); preview.refresh(); }}
                                  />
                                </details>
                              )}
                            </td>
                            <td className={`${td} pr-5 sm:pr-6`}>
                              <Badge tone={reminderInfo?.tone ?? "neutral"}>
                                {reminderInfo?.label ?? charge.reminderStatus}
                              </Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {pages > 1 && (
                  <div className="flex justify-end border-t border-slate-100 p-4 sm:px-6">
                    <ReportPages page={currentPage} pages={pages} onChange={(next) => {
                      setPage(next);
                      reportList.current?.focus({ preventScroll: true });
                      reportList.current?.scrollIntoView({ block: "start" });
                    }} />
                  </div>
                )}
                </>
              ) : (
                <div className="border-t border-slate-100">
                  <EmptyState
                    icon={ReceiptText}
                    title={charges.length ? "Шүүлтүүрт тохирох нэхэмжлэл алга." : "Сонгосон сарын нэхэмжлэл алга."}
                    description={charges.length ? "Хайлтын үг эсвэл шүүлтүүрээ өөрчилнө үү." : "Дээрх хэсгээс тухайн сарын нэхэмжлэлийг үүсгэнэ үү."}
                  />
                </div>
              )}
            </section>
          )}
        </>
    </>
  );
}
