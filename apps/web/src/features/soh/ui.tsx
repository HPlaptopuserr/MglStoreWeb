import type { ComponentType, InputHTMLAttributes, ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, Minus, Plus } from "lucide-react";
import type { Charge } from "./types";

/*
 * Gestalt-д суурилсан дизайны дүрэм:
 * - Similarity: нэг төрлийн үйлдэл/төлөв нэг өнгө, нэг хэлбэртэй (tone map).
 * - Proximity: бүлэг доторх зай 2–4, бүлэг хоорондын зай 5–8.
 * - Common region: холбоотой мэдээллийг нэг карт/дэвсгэрт багтаана.
 * - Figure/ground: хуудас бүрт нэг л тод primary үйлдэл.
 */

const focus =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary-light focus-visible:ring-offset-2";

export const primary = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-soh-primary px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-soh-primary-strong active:translate-y-px disabled:pointer-events-none disabled:opacity-50 ${focus}`;
export const secondary = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 active:translate-y-px disabled:pointer-events-none disabled:opacity-50 ${focus}`;
export const ghost = `inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-soh-primary transition hover:bg-soh-primary-soft disabled:pointer-events-none disabled:opacity-50 ${focus}`;
export const input =
  "mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-soh-primary-light focus:ring-2 focus:ring-soh-primary-100 disabled:bg-slate-50 disabled:text-slate-500";
export const panel =
  "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6";
/** Карт доторх дэд бүлэг (common region-ийн 2-р түвшин). */
export const region = "rounded-xl bg-slate-50 p-4 ring-1 ring-inset ring-slate-200/70";

export function Field({
  label,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-slate-700">{label}</span>
      <input {...props} className={input} />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const badgeTone: Record<Tone, string> = {
  success: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  warning: "bg-amber-50 text-amber-800 ring-amber-600/25",
  danger: "bg-red-50 text-red-700 ring-red-600/20",
  info: "bg-sky-50 text-sky-700 ring-sky-600/20",
  neutral: "bg-slate-100 text-slate-600 ring-slate-500/15",
};
const dotTone: Record<Tone, string> = {
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-red-500",
  info: "bg-sky-500",
  neutral: "bg-slate-400",
};

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${badgeTone[tone]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dotTone[tone]}`} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Нэхэмжлэлийн төлөвийг бүх дэлгэц дээр ижил өнгө, ижил үгээр (similarity). */
export function chargeState(charge: Pick<Charge, "paidAt" | "dueAt">): {
  tone: Tone;
  label: string;
  overdue: boolean;
} {
  if (charge.paidAt) return { tone: "success", label: "Төлсөн", overdue: false };
  if (new Date(charge.dueAt) < new Date())
    return { tone: "danger", label: "Хугацаа хэтэрсэн", overdue: true };
  return { tone: "warning", label: "Төлөгдөөгүй", overdue: false };
}

/**
 * Нэхэмжлэлийн төлөвийн badge — native (Flutter `sohStateStyle`)-тэй яг ижил
 * өнгөний хос. Бусад зориулалтын badge нь `Badge`-ээ ашиглана.
 */
const chargeBadgeColor = {
  success: "bg-soh-success-soft text-soh-success ring-soh-success/20",
  warning: "bg-soh-warning-soft text-soh-warning ring-soh-warning/20",
  danger: "bg-soh-danger-soft text-soh-danger ring-soh-danger/20",
} as const;
const chargeBadgeDot = {
  success: "bg-soh-success",
  warning: "bg-soh-warning",
  danger: "bg-soh-danger",
} as const;

export function ChargeBadge({ charge }: { charge: Pick<Charge, "paidAt" | "dueAt"> }) {
  const { tone, label } = chargeState(charge);
  const key = tone as keyof typeof chargeBadgeColor;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${chargeBadgeColor[key]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${chargeBadgeDot[key]}`} aria-hidden="true" />
      {label}
    </span>
  );
}

/** "12А байр" + орц + тоот — байрны нэрэнд "байр" орсон бол давхардуулахгүй. */
export function placeLabel(place: { building: string; entrance?: string; unitNumber: string }) {
  const building = /байр/i.test(place.building) ? place.building : `${place.building} байр`;
  return [building, place.entrance && `${place.entrance} орц`, `${place.unitNumber} тоот`]
    .filter(Boolean)
    .join(" · ");
}

/** "2026-10" → { month: "10-р сар", year: "2026" } — хүнд ойлгомжтой нэр. */
export function periodLabel(period: string) {
  const [year, month] = period.split("-");
  const number = Number(month);
  return { month: number ? `${number}-р сар` : period, year: year ?? "" };
}

const noticeTone = {
  error: { box: "border-red-200 bg-red-50 text-red-800", icon: AlertCircle },
  success: { box: "border-emerald-200 bg-emerald-50 text-emerald-800", icon: CheckCircle2 },
  info: { box: "border-sky-200 bg-sky-50 text-sky-800", icon: Info },
} as const;

export function Notice({
  tone,
  children,
  action,
}: {
  tone: keyof typeof noticeTone;
  children: ReactNode;
  action?: ReactNode;
}) {
  const { box, icon: Icon } = noticeTone[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${box}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 leading-6">{children}</div>
      {action}
    </div>
  );
}

export function Status({
  error,
  loading,
  children,
  retry,
}: {
  error?: string;
  loading?: boolean;
  children?: ReactNode;
  retry?: () => void;
}) {
  if (loading)
    return (
      <div
        className="flex items-center justify-center gap-3 p-10 text-sm text-slate-500"
        role="status"
      >
        <Loader2 className="h-5 w-5 animate-spin text-soh-primary" />
        Ачаалж байна...
      </div>
    );
  if (error)
    return (
      <Notice
        tone="error"
        action={
          retry && (
            <button
              type="button"
              className="shrink-0 font-semibold underline underline-offset-2"
              onClick={retry}
            >
              Дахин оролдох
            </button>
          )
        }
      >
        {error}
      </Notice>
    );
  return children;
}

type Icon = ComponentType<{ className?: string; size?: number }>;

export function SectionHeader({
  icon: IconComponent,
  title,
  description,
  action,
  as: Heading = "h2",
}: {
  icon?: Icon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  as?: "h2" | "h3";
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        {IconComponent && (
          <span className="rounded-xl bg-soh-primary-soft p-2.5 text-soh-primary">
            <IconComponent className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0">
          <Heading className="text-lg font-bold text-slate-900">{title}</Heading>
          {description && (
            <p className="mt-1 text-sm leading-6 text-slate-500">{description}</p>
          )}
        </div>
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

/** Сегментэн сонголт: сонголтуудыг нэг хүрээнд багтаана (common region). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { id: T; label: string; icon?: Icon; count?: number }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-slate-200/60 p-1"
    >
      {options.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.id)}
            className={`inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-semibold transition ${focus} ${
              active
                ? "bg-white text-soh-primary-strong shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {option.icon && <option.icon size={16} />}
            {option.label}
            {option.count !== undefined && (
              <span
                className={`rounded-full px-1.5 text-xs tabular-nums ${
                  active ? "bg-soh-primary-100 text-soh-primary-strong" : "bg-white/70 text-slate-500"
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Алхамуудыг нэг шугамаар холбож урсгалыг харуулна (continuity). */
export function Steps({
  items,
  current,
  dark = false,
}: {
  items: string[];
  current: number;
  dark?: boolean;
}) {
  return (
    <ol className="flex items-center gap-2" aria-label="Алхамууд">
      {items.map((item, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li
            key={item}
            className={`flex items-center gap-2 last:flex-none ${active ? "shrink-0 sm:min-w-0 sm:flex-1 sm:shrink" : "min-w-0 flex-1"}`}
            aria-current={active ? "step" : undefined}
          >
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                done
                  ? "bg-soh-primary text-white"
                  : active
                    ? dark
                      ? "bg-white text-soh-navy"
                      : "bg-soh-primary text-white ring-4 ring-soh-primary-100"
                    : dark
                      ? "bg-white/10 text-soh-primary-100"
                      : "bg-slate-100 text-slate-500"
              }`}
            >
              {done ? <CheckCircle2 size={14} /> : index + 1}
            </span>
            <span
              className={`truncate text-sm font-semibold ${active ? "" : "hidden sm:inline"} ${
                dark
                  ? active
                    ? "text-white"
                    : "text-soh-primary-100/80"
                  : active || done
                    ? "text-slate-900"
                    : "text-slate-400"
              }`}
            >
              {item}
            </span>
            {index < items.length - 1 && (
              <span
                aria-hidden="true"
                className={`h-px min-w-4 flex-1 ${
                  dark ? "bg-white/20" : done ? "bg-soh-primary-light" : "bg-slate-200"
                }`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? Math.round(value) : min));

/**
 * Тоо оруулах нэгдсэн талбар (similarity: бүх тоо ижил хэлбэр).
 * `compact` — өгүүлбэр дотор багтах жижиг хувилбар, шошго нь зөвхөн screen reader-т.
 */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  compact = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  compact?: boolean;
}) {
  return (
    <label className={compact ? "inline-block align-middle" : "block"}>
      <span className={compact ? "sr-only" : "text-sm font-semibold text-slate-700"}>{label}</span>
      <span
        className={`flex items-stretch overflow-hidden rounded-xl border border-slate-200 bg-white focus-within:border-soh-primary focus-within:ring-2 focus-within:ring-soh-primary-soft ${
          compact ? "h-9 w-[88px]" : "mt-1.5 h-11"
        }`}
      >
        <button
          type="button"
          aria-label={`${label} хасах`}
          onClick={() => onChange(clamp(value - 1, min, max))}
          className={`${compact ? "px-2" : "px-3"} text-slate-500 hover:bg-slate-50 disabled:opacity-40`}
          disabled={value <= min}
        >
          <Minus size={compact ? 14 : 16} />
        </button>
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(clamp(Number(event.target.value), min, max))}
          className="w-full min-w-0 border-x border-slate-200 text-center text-sm font-bold tabular-nums text-slate-900 outline-none"
        />
        <button
          type="button"
          aria-label={`${label} нэмэх`}
          onClick={() => onChange(clamp(value + 1, min, max))}
          className={`${compact ? "px-2" : "px-3"} text-slate-500 hover:bg-slate-50 disabled:opacity-40`}
          disabled={value >= max}
        >
          <Plus size={compact ? 14 : 16} />
        </button>
      </span>
    </label>
  );
}

const statTone: Record<Tone, string> = {
  success: "text-emerald-700",
  warning: "text-amber-700",
  danger: "text-red-700",
  info: "text-sky-700",
  neutral: "text-slate-900",
};

export function StatTile({
  label,
  value,
  tone = "neutral",
  hint,
}: {
  label: string;
  value: ReactNode;
  tone?: Tone;
  hint?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-2 text-sm text-slate-500">
        <span className={`h-2 w-2 rounded-full ${dotTone[tone]}`} aria-hidden="true" />
        {label}
      </p>
      <p className={`mt-1.5 truncate text-2xl font-bold tabular-nums ${statTone[tone]}`}>
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function EmptyState({
  icon: IconComponent,
  title,
  description,
  children,
}: {
  icon: Icon;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-8 text-center">
      <span className="rounded-2xl bg-soh-primary-soft p-4 text-soh-primary">
        <IconComponent className="h-8 w-8" />
      </span>
      <h3 className="mt-4 text-base font-bold text-slate-900">{title}</h3>
      {description && (
        <p className="mt-1.5 text-sm leading-6 text-slate-500">{description}</p>
      )}
      {children && <div className="mt-5 w-full">{children}</div>}
    </div>
  );
}
