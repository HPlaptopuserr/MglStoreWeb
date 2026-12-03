"use client";
import type { ComponentType, ReactNode } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronRight,
  ReceiptText,
  Smartphone,
  UserPlus,
  Users,
} from "lucide-react";
import { useSohLoad } from "./hooks";
import {
  currentMonth,
  money,
  type Association,
  type Building,
  type ChargeReport,
  type Household,
} from "./types";
import { Status, panel, region } from "./ui";
import { OutstandingHouseholds, type OutstandingReport } from "./OutstandingHouseholds";

/*
 * Хяналтын самбар — admin нэвтэрмэгц "юу болж байна, юу хийх вэ" гэдгийг нэг харцаар.
 * Figure/ground: цуглуулалтын хувь ба өртэй айлууд хамгийн тод.
 * Proximity: KPI нэг мөрөнд, үйлдлүүд нэг бүлэгт.
 */

export type DashboardTarget = "buildings" | "households" | "billing" | "settings";

function Kpi({
  icon: Icon,
  label,
  value,
  hint,
  tone = "#07152F",
}: {
  icon: ComponentType<{ size?: number; className?: string }>;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: string;
}) {
  return (
    <div className="rounded-2xl border border-soh-line bg-white p-4">
      <p className="flex items-center gap-2 text-[13px] font-semibold text-soh-muted">
        <Icon size={16} className="text-soh-primary" />
        {label}
      </p>
      <p className="mt-2 text-2xl font-extrabold tabular-nums" style={{ color: tone }}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-soh-hint">{hint}</p>}
    </div>
  );
}

export function AdminDashboard({
  association,
  onNavigate,
}: {
  association: Association;
  onNavigate: (target: DashboardTarget) => void;
}) {
  const base = `/associations/${association.id}`;
  const period = currentMonth();
  const households = useSohLoad<{ households: Household[] }>(`${base}/households`);
  const buildings = useSohLoad<{ buildings: Building[] }>(`${base}/buildings`);
  const report = useSohLoad<ChargeReport>(`${base}/charges?period=${period}`);
  const outstanding = useSohLoad<OutstandingReport>(`${base}/outstanding?period=${period}`);

  const list = households.data?.households ?? [];
  const units = list.length;
  const active = list.filter((item) => item.isActive).length;
  const connected = list.filter((item) => item.residentUserId).length;
  const connectedRate = units ? Math.round((connected / units) * 100) : 0;
  const buildingCount = buildings.data?.buildings.length ?? 0;

  const summary = report.data?.summary;
  const invoiced = Number(summary?.invoiced ?? 0);
  const collected = Number(summary?.collected ?? 0);
  const rate = invoiced > 0 ? Math.min(100, Math.round((collected / invoiced) * 100)) : 0;
  const balances = outstanding.data?.summary;
  const overdueCount = balances?.overdueHouseholds ?? 0;
  const monthlyAmount = (amount: number) => summary ? money(amount) : report.loading ? "…" : "—";

  // Continuity: эхлэх алхамууд — дуусмагц алга болно.
  const setup: { label: string; done: boolean; target?: DashboardTarget }[] = [
    { label: "Байгууллага бүртгэх", done: true },
    { label: "Minu данс холбох", done: Boolean(association.merchantCode), target: "settings" },
    { label: "Байр, тоот бүртгэх", done: buildingCount > 0 || units > 0, target: "buildings" },
    {
      label: "Сарын нэхэмжлэл үүсгэх",
      done: association.autoBilling || Boolean(report.data?.charges.length),
      target: "billing",
    },
  ];
  const next = setup.find((step) => !step.done);
  const loading = households.loading || buildings.loading || report.loading;
  const error = households.error || buildings.error || report.error || outstanding.error;
  // Ачаалж чадаагүй үед "0" гэж худал харуулахгүй.
  const show = (value: ReactNode, failed = Boolean(households.error)) =>
    loading ? "…" : failed ? "—" : value;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-soh-primary">Хяналт</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-soh-ink">
          {association.organization.name}
        </h1>
        <p className="mt-0.5 text-sm text-soh-muted">{period} сарын байдал</p>
      </div>

      {error && (
        <Status
          error={error}
          retry={() => {
            households.refresh();
            report.refresh();
            outstanding.refresh();
            buildings.refresh();
          }}
        />
      )}

      {next && !loading && (
        <section className="rounded-2xl border border-soh-primary-200 bg-gradient-to-br from-white to-soh-primary-soft p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-soh-ink">СӨХ-өө ажиллуулж эхлэх</h2>
              <p className="mt-0.5 text-sm text-soh-muted">
                {setup.filter((step) => step.done).length}/{setup.length} алхам дууссан
              </p>
            </div>
            {next.target && (
              <button
                type="button"
                onClick={() => onNavigate(next.target!)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-soh-primary px-4 text-sm font-bold text-white hover:bg-soh-primary-strong"
              >
                {next.label}
                <ChevronRight size={16} />
              </button>
            )}
          </div>
          <ol className="mt-4 grid gap-2 sm:grid-cols-4">
            {setup.map((step, index) => (
              <li
                key={step.label}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px] font-semibold ${
                  step.done
                    ? "border-soh-success/20 bg-soh-success-soft text-soh-success"
                    : step === next
                      ? "border-soh-primary bg-white text-soh-ink"
                      : "border-soh-line bg-white text-soh-hint"
                }`}
              >
                {step.done ? (
                  <CheckCircle2 size={16} className="shrink-0" />
                ) : (
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-soh-primary-soft text-[10px] font-bold text-soh-primary">
                    {index + 1}
                  </span>
                )}
                <span className="truncate">{step.label}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Proximity: KPI-ууд нэг мөрөнд */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi icon={Building2} label="Байр" value={show(buildingCount, Boolean(buildings.error))} hint={`${units} тоот бүртгэлтэй`} />
        <Kpi icon={Users} label="Идэвхтэй айл" value={show(active)} hint={`${units - active} нэхэмжлэхгүй`} />
        <Kpi
          icon={Smartphone}
          label="Mini app холбогдсон"
          value={show(`${connectedRate}%`)}
          hint={`${connected}/${units} айл`}
          tone={connectedRate >= 60 ? "#0F7A4D" : "#A15C00"}
        />
        <Kpi
          icon={AlertTriangle}
          label="Хугацаа хэтэрсэн айл"
          value={balances ? overdueCount : outstanding.loading ? "…" : "—"}
          hint={outstanding.data && `${outstanding.data.households.length} айл үлдэгдэлтэй`}
          tone={overdueCount ? "#C62828" : "#0F7A4D"}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* Figure/ground + closure: цуглуулалтын хувь бүтэн мөрөөр */}
        <section className={panel}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-soh-ink">Энэ сарын цуглуулалт</h2>
              <p className="mt-0.5 text-sm text-soh-muted">
                {summary?.total
                  ? `${summary.paid}/${summary.total} айл төлсөн`
                  : summary ? "Энэ сард нэхэмжлэл үүсээгүй" : report.loading ? "Ачаалж байна…" : "Мэдээлэл алга"}
              </p>
            </div>
            <span className="text-3xl font-extrabold tabular-nums text-soh-primary">
              {summary ? `${rate}%` : report.loading ? "…" : "—"}
            </span>
          </div>
          {summary && <div
            className="mt-4 h-3 overflow-hidden rounded-full bg-soh-warning-soft"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={rate}
            aria-label="Цуглуулалтын хувь"
          >
            <div className="h-full rounded-full bg-soh-success motion-safe:transition-[width]" style={{ width: `${rate}%` }} />
          </div>}
          <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="text-soh-muted">Нэхэмжилсэн</dt>
              <dd className="mt-0.5 font-bold tabular-nums text-soh-ink">{monthlyAmount(invoiced)}</dd>
            </div>
            <div>
              <dt className="text-soh-muted">Төлөгдсөн</dt>
              <dd className="mt-0.5 font-bold tabular-nums text-soh-success">{monthlyAmount(collected)}</dd>
            </div>
            <div>
              <dt className="text-soh-muted">Энэ сарын үлдэгдэл</dt>
              <dd className="mt-0.5 font-bold tabular-nums text-soh-warning">{monthlyAmount(invoiced - collected)}</dd>
            </div>
          </dl>
          <dl className={`${region} mt-4 space-y-2 text-sm`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <dt className="font-bold text-soh-ink">Бүх сарын нийт үлдэгдэл</dt>
              <dd className="text-lg font-extrabold tabular-nums text-soh-ink">
                {balances ? money(balances.total) : outstanding.loading ? "…" : "—"}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 text-soh-muted">
              <dt>Өмнөх саруудын үлдэгдэл</dt>
              <dd className="font-semibold tabular-nums text-soh-ink">
                {balances ? money(balances.previous) : outstanding.loading ? "…" : "—"}
              </dd>
            </div>
            {balances && Number(balances.future) > 0 && (
              <div className="flex flex-wrap justify-between gap-x-3 text-soh-muted">
                <dt>Ирэх саруудын үлдэгдэл</dt>
                <dd className="font-semibold tabular-nums text-soh-ink">{money(balances.future)}</dd>
              </div>
            )}
          </dl>
          <div className="mt-5 flex flex-wrap gap-2 border-t border-soh-divider pt-4">
            <button
              type="button"
              onClick={() => onNavigate("billing")}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-soh-primary px-4 text-sm font-bold text-white hover:bg-soh-primary-strong"
            >
              <ReceiptText size={16} />
              Нэхэмжлэл үүсгэх
            </button>
            <button
              type="button"
              onClick={() => onNavigate("buildings")}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-soh-line bg-white px-4 text-sm font-semibold text-soh-ink-soft hover:bg-soh-canvas"
            >
              <Building2 size={16} />
              Байр нэмэх
            </button>
            <button
              type="button"
              onClick={() => onNavigate("households")}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-soh-line bg-white px-4 text-sm font-semibold text-soh-ink-soft hover:bg-soh-canvas"
            >
              <UserPlus size={16} />
              Айл нэмэх
            </button>
          </div>
        </section>

        <OutstandingHouseholds
          base={base}
          period={period}
          households={outstanding.data?.households}
          loading={outstanding.loading}
        />
      </div>
    </div>
  );
}
