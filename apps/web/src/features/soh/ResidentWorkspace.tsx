"use client";
import { useRef, useState, type FormEvent } from "react";
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  History,
  KeyRound,
  MailCheck,
  Phone,
  Plus,
  ReceiptText,
  RefreshCw,
} from "lucide-react";
import { useSohLoad, useSohRequest } from "./hooks";
import { EmailSetup } from "./EmailSetup";
import { ResidentAgreements } from "./ResidentAgreements";
import { ResidentHomes } from "./ResidentHomes";
import { ResidentHomeSearch } from "./ResidentHomeSearch";
import { ResidentProfile } from "./ResidentProfile";
import { ResidentPaymentOptions } from "./ResidentPaymentOptions";
import { ResidentInvoice } from "./ChargeBreakdown";
import { SohPayment } from "./SohPayment";
import {
  money,
  dateLabel,
  type EmailProfile,
  type ResidentHousehold,
  type Payment,
} from "./types";
import {
  EmptyState,
  Field,
  Segmented,
  Status,
  ChargeBadge,
  chargeState,
  ghost,
  panel,
  periodLabel,
  placeLabel,
  primary,
} from "./ui";

type View = "unpaid" | "history";
/** "history" ба "homes" нь зөвхөн app доторх (embedded) dock-оос ашиглагдана. */
export type ResidentView = "main" | "history" | "homes" | "profile";

export function ResidentWorkspace({
  view = "main",
  onViewChange,
  embedded = false,
}: {
  view?: ResidentView;
  onViewChange?: (view: ResidentView) => void;
  embedded?: boolean;
} = {}) {
  const request = useSohRequest();
  const state = useSohLoad<{
    profile: EmailProfile;
    households: ResidentHousehold[];
  }>("/resident");
  const [code, setCode] = useState("");
  const [joinError, setJoinError] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [justJoined, setJustJoined] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [payment, setPayment] = useState<Payment | null>(null);
  const [editEmail, setEditEmail] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const busy = useRef(false);
  async function join(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending("join");
    setJoinError("");
    setJustJoined(false);
    try {
      await request("/join", {
        method: "POST",
        body: JSON.stringify({ code: code.trim() }),
      });
      setCode("");
      setInviteOpen(false);
      setJustJoined(true);
      state.refresh();
    } catch (cause) {
      setJoinError(
        cause instanceof Error ? cause.message : "Холбогдоход алдаа гарлаа.",
      );
    } finally {
      busy.current = false;
      setPending("");
    }
  }
  function openInvite() {
    setInviteOpen(true);
    setJustJoined(false);
    requestAnimationFrame(() => {
      const join = document.getElementById("soh-join");
      join?.scrollIntoView({ block: "nearest" });
      join?.querySelector("input")?.focus({ preventScroll: true });
    });
  }
  function openHouseholdPayments(householdId: string) {
    onViewChange?.("main");
    requestAnimationFrame(() => {
      const account = document.getElementById(`soh-payments-${householdId}`);
      account?.scrollIntoView({ block: "start" });
      account?.focus({ preventScroll: true });
    });
  }
  function pay(id: string) {
    return openPayment(`/charges/${encodeURIComponent(id)}/pay`, id);
  }
  function payBalance(householdId: string, chargeIds: string[]) {
    return openPayment(
      `/households/${encodeURIComponent(householdId)}/pay-balance`,
      `balance-${householdId}`,
      { chargeIds },
    );
  }
  async function openPayment(path: string, key: string, body?: { chargeIds: string[] }) {
    if (busy.current) return;
    busy.current = true;
    setPending(key);
    setError("");
    try {
      setPayment(await request<Payment>(path, {
        method: "POST",
        body: body ? JSON.stringify(body) : undefined,
      }));
    } catch (cause) {
      state.refresh();
      setError(
        cause instanceof Error
          ? cause.message
          : "Төлбөр үүсгэхэд алдаа гарлаа.",
      );
    } finally {
      busy.current = false;
      setPending("");
    }
  }
  const data = state.data;
  if (!data)
    return (
      <Status
        error={state.error}
        loading={state.loading}
        retry={state.refresh}
      />
    );
  if (editEmail)
    return (
      <EmailSetup
        profile={data.profile}
        onCancel={() => setEditEmail(false)}
        onVerified={() => {
          setEditEmail(false);
          state.refresh();
        }}
      />
    );
  if (view === "profile")
    return (
      <ResidentProfile
        embedded={embedded}
        profile={data.profile}
        households={data.households}
        onBack={() => onViewChange?.("main")}
        onEditEmail={() => setEditEmail(true)}
        onAddHome={() => {
          onViewChange?.(embedded ? "homes" : "main");
          openInvite();
        }}
      />
    );
  // Embedded үед шүүлтүүрийг app-ийн dock удирдана (native-тай ижил).
  const historyMode = embedded ? view === "history" : showHistory;
  const showSummary = !embedded || view === "main";
  const showCharges = !embedded || view === "main" || view === "history";
  const showJoin = !embedded || data.households.length === 0;
  const allCharges = data.households.flatMap((household) => household.charges);
  const unpaid = allCharges.filter((charge) => !charge.paidAt);
  const overdue = unpaid.filter((charge) => chargeState(charge).overdue);
  const paidCount = allCharges.length - unpaid.length;
  const totalDue = unpaid.reduce((sum, charge) => sum + Number(charge.amount), 0);
  const nextDue = [...unpaid].sort(
    (a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime(),
  )[0];

  const invitationForm = (
    <form onSubmit={join} className="space-y-2 text-left">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="w-full flex-1">
          <Field
            label="СӨХ-өөс өгсөн урилгын код"
            required
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setJoinError("");
            }}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            placeholder="Кодоо бүтнээр нь оруулна уу"
            hint="Урилга нэг удаа ашиглагдана, 7 хоног хүчинтэй."
          />
        </div>
        <button disabled={Boolean(pending) || !code.trim()} className={`${primary} sm:mt-6`}>
          {pending === "join" ? "Холбож байна..." : "Холбох"}
        </button>
      </div>
      <Status error={joinError} />
    </form>
  );

  const joinForm = (
    <div className="space-y-4">
      <ResidentHomeSearch onLinked={() => {
        setInviteOpen(false);
        setJustJoined(true);
        onViewChange?.("main");
        state.refresh();
      }} />
      <details className="border-t border-slate-100 pt-3 text-left">
        <summary className="cursor-pointer text-sm font-semibold text-soh-primary">Урилгын код ашиглах</summary>
        <div className="mt-3">{invitationForm}</div>
      </details>
    </div>
  );

  if (embedded && view === "homes") {
    return (
      <ResidentHomes
        households={data.households}
        invitationForm={joinForm}
        inviteOpen={inviteOpen}
        showJoinedNotice={justJoined}
        onToggleInvite={() => inviteOpen ? setInviteOpen(false) : openInvite()}
        onOpenPayments={openHouseholdPayments}
        onVerifyEmail={() => setEditEmail(true)}
      />
    );
  }

  // ── App доторх энгийн «Төлбөр» / «Түүх» (хэрэглэгчийн хүсэлт: хялбар байх) ──
  if (embedded && data.households.length > 0 && (view === "main" || view === "history")) {
    const single = data.households.length === 1;
    const rowsFor = (charges: typeof allCharges) =>
      historyMode
        ? charges
            .filter((charge) => charge.paidAt)
            .sort((a, b) => b.period.localeCompare(a.period))
        : charges
            .filter((charge) => !charge.paidAt)
            .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
    return (
      <div className="space-y-5">
        {!historyMode && data.households.map((household) => (
          <div key={household.id} id={`soh-payments-${household.id}`} tabIndex={-1} className="scroll-mt-4 rounded-[28px] focus:outline-none">
            <ResidentPaymentOptions
              household={household}
              pending={pending}
              onPay={(id) => void pay(id)}
              onPayBalance={(id, chargeIds) => void payBalance(id, chargeIds)}
            />
          </div>
        ))}

        {!historyMode && <ResidentAgreements onVerifyEmail={() => setEditEmail(true)} />}
        <Status error={error} />

        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-lg font-extrabold text-soh-ink">
              {historyMode ? "Төлсөн түүх" : unpaid.length > 1 ? "Бүх нэхэмжлэл" : "Нэхэмжлэл"}
            </h2>
            <button
              type="button"
              onClick={state.refresh}
              className={`${ghost} h-9 w-9 px-0`}
              aria-label="Шинэчлэх"
            >
              <RefreshCw size={17} />
            </button>
          </div>
          {data.households.map((household) => {
            const rows = rowsFor(household.charges);
            return (
              <section key={household.id}>
                {!single && (
                  <p className="mb-2 px-1 text-xs font-bold text-soh-hint">
                    {household.association.organization.name} · {placeLabel(household)}
                  </p>
                )}
                {rows.length === 0 ? (
                  <p className="rounded-2xl border border-soh-line bg-white px-4 py-6 text-center text-sm text-soh-muted">
                    {historyMode ? "Төлсөн нэхэмжлэл одоогоор алга." : "Төлөх нэхэмжлэл алга."}
                  </p>
                ) : (
                  // Common region + similarity: нэг карт, мөр бүр ижил хэлбэр, төлвийн өнгөт зураас
                  <ul className="overflow-hidden rounded-2xl border border-soh-line bg-white">
                    {rows.map((charge, index) => {
                      const status = chargeState(charge);
                      const label = periodLabel(charge.period);
                      const stripe = charge.paidAt
                        ? "bg-soh-success"
                        : status.overdue
                          ? "bg-soh-danger"
                          : "bg-soh-warning";
                      const body = (
                        <>
                          <span className={`absolute inset-y-3 left-0 w-1 rounded-r-full ${stripe}`} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-soh-ink">
                              {charge.title || label.month}
                              <span className="ml-1.5 text-xs font-semibold text-soh-faint">{label.year}</span>
                            </span>
                            <span
                              className={`mt-0.5 block text-[13px] ${
                                status.overdue ? "font-semibold text-soh-danger" : "text-soh-muted"
                              }`}
                            >
                              {charge.paidAt
                                ? `Төлсөн · ${dateLabel(charge.paidAt)}`
                                : status.overdue
                                  ? `Хугацаа хэтэрсэн · ${dateLabel(charge.dueAt)}`
                                  : `Хугацаа · ${dateLabel(charge.dueAt)}`}
                            </span>
                          </span>
                          <span className="text-right">
                            <span className="block font-extrabold tabular-nums text-soh-ink">{money(charge.amount)}</span>
                            {charge.paidAt ? (
                              <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-soh-success">
                                <CheckCircle2 size={13} />
                                Төлсөн
                              </span>
                            ) : null}
                          </span>
                        </>
                      );
                      const cls = `relative flex w-full items-center gap-3 py-3.5 pl-5 pr-4 text-left ${
                        index > 0 ? "border-t border-soh-divider" : ""
                      } ${status.overdue && !charge.paidAt ? "bg-soh-danger-soft/40" : ""}`;
                      return (
                        <li key={charge.id}>
                          <ResidentInvoice
                            charge={charge}
                            summary={body}
                            summaryClass={cls}
                            pending={pending}
                            onPay={(id) => void pay(id)}
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
          {!historyMode && single && data.households[0].association.organization.phone && (
            <a
              href={`tel:${data.households[0].association.organization.phone}`}
              className="flex items-center justify-center gap-2 py-1 text-sm text-soh-muted"
            >
              <Phone size={15} className="text-soh-primary" />
              Асуух зүйл байвал СӨХ:{" "}
              <span className="font-bold text-soh-primary">{data.households[0].association.organization.phone}</span>
            </a>
          )}
        </div>
        {payment && (
          <SohPayment
            initial={payment}
            onClose={() => setPayment(null)}
            onPaid={() => {
              setPayment(null);
              state.refresh();
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Figure/ground: нийт үлдэгдэл давамгай, имэйл нь туслах мэдээлэл */}
      {showSummary && (
      <section
        className={`grid overflow-hidden rounded-3xl bg-gradient-to-br from-soh-navy to-soh-navy-light text-white shadow-sm ${
          embedded ? "" : "md:grid-cols-[1.5fr_1fr]"
        }`}
      >
        <div className="p-6 sm:p-7">
          <p className="text-sm font-medium text-soh-primary-100">Нийт төлөх үлдэгдэл</p>
          <p className="mt-2 text-4xl font-bold tracking-tight tabular-nums sm:text-5xl">
            {money(totalDue)}
          </p>
          <div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full bg-white/10 px-3 py-1">
              {unpaid.length} төлөгдөөгүй
            </span>
            {overdue.length > 0 && (
              <span className="rounded-full bg-red-500/90 px-3 py-1">
                {overdue.length} хугацаа хэтэрсэн
              </span>
            )}
            <span className="rounded-full bg-white/10 px-3 py-1">
              {data.households.length} бүртгэлтэй айл
            </span>
          </div>
          {nextDue && (
            <p className="mt-4 flex items-center gap-2 text-sm text-soh-primary-100">
              <CalendarClock size={16} />
              Дараагийн эцсийн хугацаа: {dateLabel(nextDue.dueAt)}
            </p>
          )}
        </div>
        {!embedded && (
        <div className="flex flex-col justify-center gap-1 border-t border-white/10 bg-white/5 p-6 md:border-l md:border-t-0">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-soh-primary-200">
            <MailCheck size={14} />
            Сануулга ирэх имэйл
          </p>
          <p className="mt-1 break-all font-semibold">{data.profile.email}</p>
          <p className="text-sm text-soh-primary-100/80">
            Сарын төлбөрийн сануулга хүлээн авна.
          </p>
          <button
            type="button"
            className="mt-2 self-start rounded text-sm font-semibold text-white underline underline-offset-4 hover:text-soh-primary-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            onClick={() => setEditEmail(true)}
          >
            {data.profile.verified ? "Имэйл солих" : "Имэйл холбох"}
          </button>
        </div>
        )}
      </section>
      )}

      {showSummary && <ResidentAgreements onVerifyEmail={() => setEditEmail(true)} />}

      {showCharges && data.households.length > 0 && (
        <div className="space-y-4">
          {/* Proximity: гарчиг, шүүлтүүр, шинэчлэх нэг мөрөнд */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-slate-900">
              {embedded && historyMode ? "Төлсөн түүх" : "Миний төлбөр"}
            </h2>
            <div className="flex items-center gap-2">
              {!embedded && (
              <Segmented<View>
                label="Нэхэмжлэлийн шүүлтүүр"
                value={showHistory ? "history" : "unpaid"}
                onChange={(view) => setShowHistory(view === "history")}
                options={[
                  { id: "unpaid", label: "Төлбөр", icon: ReceiptText, count: unpaid.length },
                  { id: "history", label: "Түүх", icon: History, count: paidCount },
                ]}
              />
              )}
              <button
                type="button"
                onClick={state.refresh}
                className={`${ghost} h-11 w-11 px-0`}
                aria-label="Шинэчлэх"
                title="Шинэчлэх"
              >
                <RefreshCw size={18} />
              </button>
            </div>
          </div>
          <Status error={error} />
          {data.households.map((household) => {
            const visible = household.charges.filter(
              (charge) => Boolean(charge.paidAt) === historyMode,
            );
            const householdDue = household.charges
              .filter((charge) => !charge.paidAt)
              .reduce((sum, charge) => sum + Number(charge.amount), 0);
            return (
              <section key={household.id} className={`${panel} p-0 sm:p-0`}>
                {/* Common region: айлын толгой + нэхэмжлэлүүд нэг картад */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5 sm:px-6">
                  <div className="flex items-center gap-3">
                    <span className="rounded-xl bg-soh-primary-soft p-2.5 text-soh-primary">
                      <Building2 className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="font-bold text-slate-900">
                        {household.association.organization.name}
                      </h3>
                      <p className="mt-0.5 text-sm text-slate-500">
                        {placeLabel(household)}
                      </p>
                    </div>
                  </div>
                  {!historyMode && householdDue > 0 && (
                    <div className="text-right">
                      <p className="text-xs text-slate-500">Энэ айлын үлдэгдэл</p>
                      <p className="font-bold tabular-nums text-slate-900">
                        {money(householdDue)}
                      </p>
                    </div>
                  )}
                </div>
                <ul className="divide-y divide-slate-100">
                  {visible.map((charge) => {
                    const status = chargeState(charge);
                    return (
                      <li key={charge.id}>
                        <ResidentInvoice
                          charge={charge}
                          pending={pending}
                          onPay={(id) => void pay(id)}
                          summaryClass={`flex items-center gap-3 border-l-4 px-5 py-4 sm:px-6 ${
                            status.overdue
                              ? "border-l-soh-danger bg-soh-danger-soft/45"
                              : charge.paidAt
                                ? "border-l-soh-success"
                                : "border-l-soh-warning"
                          }`}
                          summary={
                            <>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-800">{charge.title || `${charge.period} сарын төлбөр`}</span>
                                  <ChargeBadge charge={charge} />
                                </span>
                                <span className="mt-1 block text-xs text-slate-500">
                                  {charge.paidAt
                                    ? `Төлсөн · ${dateLabel(charge.paidAt)}`
                                    : `Төлөх хугацаа · ${dateLabel(charge.dueAt)}`}
                                </span>
                              </span>
                              <span className="shrink-0 font-bold tabular-nums text-slate-900 sm:text-lg">
                                {money(charge.amount)}
                              </span>
                            </>
                          }
                        />
                      </li>
                    );
                  })}
                  {!visible.length && (
                    <li className="px-5 py-8 text-center text-sm text-slate-500 sm:px-6">
                      {historyMode
                        ? "Төлсөн нэхэмжлэл одоогоор алга."
                        : "Төлөгдөөгүй нэхэмжлэл алга."}
                    </li>
                  )}
                </ul>
                {household.association.organization.phone && (
                  <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3 text-xs text-slate-500 sm:px-6">
                    <Phone size={14} />
                    СӨХ-тэй холбогдох:
                    <a
                      href={`tel:${household.association.organization.phone}`}
                      className="font-semibold text-soh-primary hover:underline"
                    >
                      {household.association.organization.phone}
                    </a>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {showJoin && (
      <div id="soh-join" className="scroll-mt-24">
      {data.households.length === 0 ? (
        // Proximity: заавар ба код оруулах талбар нэг дор
        <section className={panel}>
          <EmptyState
            icon={KeyRound}
            title="Айлтайгаа холбогдоорой"
            description="СӨХ-өө олж, тоотоо холбоод төлбөрөө харна уу."
          >
            {joinForm}
          </EmptyState>
        </section>
      ) : (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-bold text-slate-800">
            <Plus size={18} className="text-soh-primary" />
            Өөр айлтай холбогдох
          </h2>
          <div className="mt-3">{joinForm}</div>
        </section>
      )}
      </div>
      )}
      {payment && (
        <SohPayment
          initial={payment}
          onClose={() => setPayment(null)}
          onPaid={() => {
            setPayment(null);
            state.refresh();
          }}
        />
      )}
    </div>
  );
}
