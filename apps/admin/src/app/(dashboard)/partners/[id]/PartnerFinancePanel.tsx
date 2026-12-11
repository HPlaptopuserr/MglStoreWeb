"use client";

import {
  useCallback,
  useEffect,
  useState,
  type ComponentProps,
  type FormEvent,
} from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Crown,
  ExternalLink,
  Globe,
  History,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  X,
} from "lucide-react";
import { API, adminFetch } from "@/lib/api";
import {
  PlanGrantDialog,
  PlanGrantHistory,
} from "@/components/organisms/plan-grant";

export interface PartnerFinancialFields {
  isInvestor: boolean;
  investmentAmount: string | number | null;
  subdomainEnabled: boolean;
  planType: string | null;
  planActivatedAt: string | null;
  planExpiresAt: string | null;
  trialUsed: boolean;
}
type FinancePartner = PartnerFinancialFields & {
  id: string;
  name: string;
  slug: string;
};
type PlanData = {
  plans: ComponentProps<typeof PlanGrantDialog>["plans"];
  history: ComponentProps<typeof PlanGrantHistory>["history"];
};
type InvestmentAction = "REGISTER" | "ADD" | "REMOVE" | null;
const secondary =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50";
const primary =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50";
const planLabels: Record<string, string> = {
  trial: "Үнэгүй туршилт",
  silver_1m: "Silver · 1 сар",
  silver_6m: "Silver · 6 сар",
  gold_1m: "Gold · 1 сар",
  gold_6m: "Gold · 6 сар",
  platinum_1m: "Platinum · 1 сар",
  platinum_6m: "Platinum · 6 сар",
  "1m": "Pro · 1 сар",
  "3m": "Pro · 3 сар",
  "6m": "Pro · 6 сар",
  "1y": "Pro · Энэ оныг дуустал",
};
const historyStatuses: Record<string, string> = {
  PAID: "Баталгаажсан",
  PENDING: "Хүлээгдэж буй",
  EXPIRED: "Дууссан",
  CANCELLED: "Цуцлагдсан",
};
function timestamp(value: string | null): number | null {
  const result = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(result) ? result : null;
}
function dateLabel(value: string | null): string {
  const parsed = timestamp(value);
  if (parsed === null) return "Бүртгэгдээгүй";
  const parts = new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Ulaanbaatar",
  }).formatToParts(new Date(parsed));
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}.${part("month")}.${part("day")}`;
}
function money(value: number): string {
  return `${value.toLocaleString("mn-MN", { maximumFractionDigits: 2 })} ₮`;
}
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
async function jsonRequest(
  path: string,
  body?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await adminFetch(
    `${API}${path}`,
    body
      ? {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const data = object(await response.json().catch(() => null));
  if (!response.ok)
    throw new Error(
      typeof data.message === "string"
        ? data.message
        : "Хүсэлт амжилтгүй боллоо. Дахин оролдоно уу.",
    );
  return data;
}
function financialFields(
  value: Record<string, unknown>,
): PartnerFinancialFields {
  if (
    typeof value.isInvestor !== "boolean" ||
    typeof value.subdomainEnabled !== "boolean"
  )
    throw new Error(
      "Санхүүгийн мэдээллийн хариу дутуу байна. Дахин шинэчилнэ үү.",
    );
  return {
    isInvestor: value.isInvestor,
    investmentAmount:
      typeof value.investmentAmount === "string" ||
      typeof value.investmentAmount === "number"
        ? value.investmentAmount
        : null,
    subdomainEnabled: value.subdomainEnabled,
    planType: typeof value.planType === "string" ? value.planType : null,
    planActivatedAt:
      typeof value.planActivatedAt === "string" ? value.planActivatedAt : null,
    planExpiresAt:
      typeof value.planExpiresAt === "string" ? value.planExpiresAt : null,
    trialUsed: value.trialUsed === true,
  };
}

export function PartnerFinancePanel({
  partner,
  onUpdated,
}: {
  partner: FinancePartner;
  onUpdated: (fields: Partial<PartnerFinancialFields>) => void;
}) {
  const [planData, setPlanData] = useState<PlanData | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [showGrant, setShowGrant] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [investmentAction, setInvestmentAction] =
    useState<InvestmentAction>(null);
  const [investmentInput, setInvestmentInput] = useState("");
  const [removalName, setRemovalName] = useState("");
  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const data = await jsonRequest(
        `/admin/vendors/${encodeURIComponent(partner.id)}/plan-history`,
      );
      if (
        data.success !== true ||
        !Array.isArray(data.plans) ||
        !Array.isArray(data.history)
      )
        throw new Error("Багцын олголтын түүхийг ачаалж чадсангүй.");
      setPlanData({
        plans: data.plans as PlanData["plans"],
        history: data.history as PlanData["history"],
      });
    } catch (cause: unknown) {
      setHistoryError(
        cause instanceof Error ? cause.message : "Түүхийг ачаалж чадсангүй.",
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [partner.id]);
  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);
  const loadFinancials = async () => {
    const data = await jsonRequest(
      `/partners/${encodeURIComponent(partner.id)}`,
    );
    onUpdated(financialFields(data));
    setNeedsRefresh(false);
    if (needsRefresh) {
      setInvestmentAction(null);
      setInvestmentInput("");
    }
  };
  async function refresh() {
    setBusy("refresh");
    setError("");
    setNotice("");
    try {
      await Promise.all([loadFinancials(), loadHistory()]);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Мэдээллийг шинэчилж чадсангүй.",
      );
    } finally {
      setBusy(null);
    }
  }
  const expiry = timestamp(partner.planExpiresAt);
  const activated = timestamp(partner.planActivatedAt);
  const daysLeft =
    expiry === null ? null : Math.ceil((expiry - Date.now()) / 86_400_000);
  const expired = expiry !== null && expiry <= Date.now();
  const activePlan = Boolean(partner.planType && expiry !== null && !expired);
  const planName = partner.planType
    ? (planLabels[partner.planType] ??
      planData?.plans.find((item) => item.id === partner.planType)?.name ??
      "Тусгай багц")
    : "Багц олгоогүй";
  const planState = !partner.planType
    ? "Идэвхтэй багцгүй"
    : expired
      ? "Хугацаа дууссан"
      : expiry === null
        ? "Хугацаа тодорхойгүй"
        : "Идэвхтэй";
  const investment =
    partner.investmentAmount === null || partner.investmentAmount === ""
      ? null
      : Number(partner.investmentAmount);
  const validInvestment =
    investment !== null && Number.isFinite(investment) && investment >= 0;
  const amount = Number(investmentInput);
  const validAmount =
    investmentInput.trim() !== "" &&
    Number.isFinite(amount) &&
    amount > 0 &&
    amount <= Number.MAX_SAFE_INTEGER &&
    (investmentAction !== "ADD" ||
      (validInvestment &&
        Number.isFinite(investment! + amount) &&
        investment! + amount <= Number.MAX_SAFE_INTEGER));
  const nextInvestment =
    investmentAction === "ADD" ? (investment ?? 0) + amount : amount;
  const domain = `${partner.slug}.mglstore.mn`;
  const domainLink = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(partner.slug)
    ? `https://${domain}`
    : null;
  const history = planData?.history ?? [];
  const historyRows = showAllHistory ? history : history.slice(0, 5);
  const remainingPercent =
    expiry !== null && activated !== null && expiry > activated
      ? Math.max(
          0,
          Math.min(100, ((expiry - Date.now()) / (expiry - activated)) * 100),
        )
      : null;

  function openInvestment(action: InvestmentAction) {
    setInvestmentAction(action);
    setInvestmentInput("");
    setRemovalName("");
    setError("");
    setNotice("");
  }
  async function saveInvestment(event: FormEvent) {
    event.preventDefault();
    if (!investmentAction || needsRefresh || busy !== null) return;
    const removing = investmentAction === "REMOVE";
    if (removing && removalName.trim() !== partner.name) {
      setError("Байгууллагын нэрийг яг тааруулж бичнэ үү.");
      return;
    }
    if (!removing && !validAmount) {
      setError("0-ээс их, хүчинтэй дүн оруулна уу.");
      return;
    }
    const before = partner.isInvestor
      ? validInvestment
        ? money(investment!)
        : "Дүн бүртгэгдээгүй"
      : "Хөрөнгө оруулагчаар бүртгэгдээгүй";
    const after = removing
      ? "Хөрөнгө оруулагч биш · бүртгэсэн дүн арилна"
      : `${money(nextInvestment)} · Хөрөнгө оруулагч`;
    if (
      !window.confirm(
        `${partner.name}\n\nӨмнө: ${before}\nДараа: ${after}\n\nЭнэ өөрчлөлтийг хадгалах уу?`,
      )
    )
      return;
    setBusy("investment");
    setError("");
    setNotice("");
    try {
      const body: Record<string, unknown> = {
        isInvestor: !removing,
        investmentAmount: removing ? null : amount,
        ...(investmentAction === "ADD" ? { addAmount: true } : {}),
      };
      const data = await jsonRequest(
        `/partners/${encodeURIComponent(partner.id)}/investor`,
        body,
      );
      if (
        typeof data.isInvestor !== "boolean" ||
        !(
          data.investmentAmount === null ||
          typeof data.investmentAmount === "string" ||
          typeof data.investmentAmount === "number"
        )
      )
        throw new Error(
          "Хариу мэдээлэл дутуу байна. Шинэчилж дүнг шалгана уу.",
        );
      onUpdated({
        isInvestor: data.isInvestor,
        investmentAmount: data.investmentAmount,
      });
      setInvestmentAction(null);
      setInvestmentInput("");
      setNotice(
        removing
          ? "Хөрөнгө оруулагчийн төлөв цуцлагдлаа."
          : "Хөрөнгө оруулалтын бүртгэл шинэчлэгдлээ.",
      );
    } catch (cause: unknown) {
      setNeedsRefresh(true);
      setError(
        `${cause instanceof Error ? cause.message : "Хөрөнгө оруулалтын өөрчлөлтийг баталгаажуулж чадсангүй."} Дахин хадгалахаас өмнө мэдээллээ шинэчилж дүнг шалгана уу.`,
      );
    } finally {
      setBusy(null);
    }
  }
  async function toggleDomain() {
    if (needsRefresh || busy !== null) return;
    const enabled = !partner.subdomainEnabled;
    if (
      !window.confirm(
        `${partner.name}\n${domain}\n\n${partner.subdomainEnabled ? "Идэвхтэй → Идэвхгүй. Энэ хаягаар сайт нээгдэхгүй болно." : "Идэвхгүй → Идэвхтэй."}\n\nБаталгаажуулах уу?`,
      )
    )
      return;
    setBusy("domain");
    setError("");
    setNotice("");
    try {
      const data = await jsonRequest(
        `/admin/partners/${encodeURIComponent(partner.id)}/subdomain`,
        { enabled },
      );
      if (typeof data.subdomainEnabled !== "boolean")
        throw new Error(
          "Домэйны төлөвийг баталгаажуулж чадсангүй. Шинэчилнэ үү.",
        );
      onUpdated({
        subdomainEnabled: data.subdomainEnabled,
        ...(typeof data.planExpiresAt === "string" ||
        data.planExpiresAt === null
          ? { planExpiresAt: data.planExpiresAt }
          : {}),
      });
      setNotice(enabled ? "Вэб хаяг идэвхжлээ." : "Вэб хаяг идэвхгүй боллоо.");
    } catch (cause: unknown) {
      setError(
        cause instanceof Error ? cause.message : "Домэйны тохиргоо амжилтгүй.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-950">
            Багц ба санхүү
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Үйлчилгээний эрх, вэб хаяг, хөрөнгө оруулалтын бүртгэл.
          </p>
        </div>
        <button
          type="button"
          className={secondary}
          disabled={busy !== null || historyLoading}
          onClick={() => void refresh()}
        >
          <RefreshCw
            size={15}
            className={busy === "refresh" ? "animate-spin" : ""}
          />
          Шинэчлэх
        </button>
      </div>
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <p>{error}</p>
          <button
            type="button"
            disabled={busy !== null}
            className="font-medium underline"
            onClick={() => void refresh()}
          >
            Дахин шинэчлэх
          </button>
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(280px,1fr)]">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-br from-indigo-50/80 via-white to-white p-5 sm:p-6">
            <div>
              <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-500">
                <Crown size={15} className="text-indigo-500" />
                Одоогийн багц
              </p>
              <h3 className="mt-3 text-2xl font-semibold tracking-tight text-slate-950">
                {planName}
              </h3>
              <p className="mt-1.5 text-sm text-slate-500">
                {activePlan
                  ? daysLeft !== null && daysLeft <= 7
                    ? "Үйлчилгээний хугацаа удахгүй дуусна."
                    : "Үйлчилгээний эрхийн хугацаа хүчинтэй байна."
                  : expired
                    ? "Үргэлжлүүлэн ашиглах бол багцын эрхийг сунгана уу."
                    : "Багцын эрх олгосны дараа хугацаа энд харагдана."}
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${activePlan ? "bg-emerald-50 text-emerald-700" : expired ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}
            >
              {planState}
            </span>
          </div>
          <div className="p-5 sm:p-6">
            <dl className="grid gap-5 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-slate-500">Идэвхжүүлсэн</dt>
                <dd className="mt-2 font-medium tabular-nums text-slate-800">
                  {dateLabel(partner.planActivatedAt)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Дуусах огноо</dt>
                <dd
                  className={`mt-2 font-medium tabular-nums ${expired ? "text-rose-700" : "text-slate-800"}`}
                >
                  {dateLabel(partner.planExpiresAt)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Үлдсэн хугацаа</dt>
                <dd className="mt-2 font-semibold tabular-nums text-slate-900">
                  {!partner.planType || daysLeft === null
                    ? "—"
                    : expired
                      ? "Дууссан"
                      : `${daysLeft} хоног`}
                </dd>
              </div>
            </dl>
            {remainingPercent !== null && partner.planType && (
              <div
                className="mt-5 h-1.5 overflow-hidden rounded-full bg-slate-100"
                aria-hidden="true"
              >
                <div
                  className={`h-full rounded-full ${expired ? "bg-rose-400" : daysLeft !== null && daysLeft <= 7 ? "bg-amber-400" : "bg-indigo-500"}`}
                  style={{ width: `${remainingPercent}%` }}
                />
              </div>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-xs text-slate-500">
                {partner.trialUsed
                  ? "Туршилтын эрх ашигласан"
                  : "Туршилтын эрх ашиглаагүй"}
              </p>
              <button
                type="button"
                className={primary}
                disabled={
                  busy !== null ||
                  needsRefresh ||
                  historyLoading ||
                  !planData?.plans.length ||
                  Boolean(historyError)
                }
                onClick={() => setShowGrant(true)}
              >
                <Plus size={15} />
                {partner.planType ? "Багц олгох / сунгах" : "Багц олгох"}
              </button>
            </div>
          </div>
        </section>
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
              <Globe size={20} />
            </span>
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${partner.subdomainEnabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
            >
              {partner.subdomainEnabled ? "Идэвхтэй" : "Идэвхгүй"}
            </span>
          </div>
          <h3 className="mt-4 text-sm font-semibold text-slate-900">
            Байгууллагын вэб хаяг
          </h3>
          <p className="mt-2 break-all text-lg font-medium tracking-tight text-slate-900">
            {domain}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            Вэб хаягийн төлөв нь багцын хугацаанаас тусдаа. Хугацаа дууссан
            эсэхийг зүүн талын багцаас шалгана.
          </p>
          <div className="mt-auto flex flex-wrap items-center gap-3 pt-6">
            {partner.subdomainEnabled && domainLink && (
              <a
                href={domainLink}
                target="_blank"
                rel="noopener noreferrer"
                className={secondary}
              >
                Сайт нээх
                <ExternalLink size={14} />
              </a>
            )}
            <button
              type="button"
              disabled={busy !== null || needsRefresh}
              className="text-sm font-medium text-slate-500 underline decoration-slate-300 underline-offset-4 hover:text-slate-800 disabled:opacity-50"
              onClick={() => void toggleDomain()}
            >
              {busy === "domain"
                ? "Хадгалж байна…"
                : partner.subdomainEnabled
                  ? "Хаягийг идэвхгүй болгох"
                  : "Хаягийг идэвхжүүлэх"}
            </button>
          </div>
        </section>
      </div>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <TrendingUp size={20} />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold text-slate-900">
                  Хөрөнгө оруулалтын бүртгэл
                </h3>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${partner.isInvestor ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500"}`}
                >
                  {partner.isInvestor ? "Хөрөнгө оруулагч" : "Бүртгэлгүй"}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-500">
                Бүртгэсэн хөрөнгийн дүн. Багцын төлбөр, орлого болон дансны
                үлдэгдлээс тусдаа.
              </p>
              <p className="mt-4 text-3xl font-semibold tracking-tight tabular-nums text-slate-950">
                {partner.isInvestor
                  ? validInvestment
                    ? money(investment!)
                    : "Дүн бүртгэгдээгүй"
                  : "—"}
              </p>
            </div>
          </div>
          <button
            type="button"
            className={secondary}
            disabled={
              busy !== null ||
              needsRefresh ||
              investmentAction !== null ||
              (partner.isInvestor && !validInvestment)
            }
            onClick={() =>
              openInvestment(partner.isInvestor ? "ADD" : "REGISTER")
            }
          >
            <Plus size={15} />
            {partner.isInvestor ? "Хөрөнгө нэмэх" : "Хөрөнгө оруулагч бүртгэх"}
          </button>
        </div>
        {investmentAction && (
          <form
            onSubmit={(event) => void saveInvestment(event)}
            className="mt-5 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5"
          >
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-sm font-semibold text-slate-900">
                {investmentAction === "REMOVE"
                  ? "Хөрөнгө оруулагчийн төлөв цуцлах"
                  : investmentAction === "ADD"
                    ? "Бүртгэсэн хөрөнгийн дүн дээр нэмэх"
                    : "Хөрөнгө оруулалт бүртгэх"}
              </h4>
              <button
                type="button"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 disabled:opacity-50"
                disabled={busy !== null}
                aria-label="Засах хэсгийг хаах"
                onClick={() => setInvestmentAction(null)}
              >
                <X size={17} />
              </button>
            </div>
            {investmentAction === "REMOVE" ? (
              <>
                <p className="text-sm text-rose-800">
                  Хөрөнгө оруулагчийн төлөв болон бүртгэсэн дүн арилна.
                  Баталгаажуулахын тулд байгууллагын нэрийг бичнэ үү:{" "}
                  <strong>{partner.name}</strong>
                </p>
                <label className="block text-sm text-slate-700">
                  Байгууллагын нэр
                  <input
                    autoFocus
                    disabled={busy !== null}
                    className="mt-2 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 outline-none focus:ring-2 focus:ring-indigo-500"
                    value={removalName}
                    onChange={(event) => setRemovalName(event.target.value)}
                    autoComplete="off"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="block max-w-md text-sm font-medium text-slate-700">
                  {investmentAction === "ADD"
                    ? "Нэмэх дүн (₮)"
                    : "Бүртгэх дүн (₮)"}
                  <input
                    autoFocus
                    required
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    disabled={busy !== null}
                    className="mt-2 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-lg tabular-nums outline-none focus:ring-2 focus:ring-indigo-500"
                    value={investmentInput}
                    onChange={(event) => setInvestmentInput(event.target.value)}
                    placeholder="0.00"
                  />
                </label>
                <div className="flex flex-wrap items-center gap-3 rounded-lg bg-white p-3 text-sm">
                  <span className="text-slate-500">
                    Өмнө:{" "}
                    {partner.isInvestor && validInvestment
                      ? money(investment!)
                      : "Бүртгэлгүй"}
                  </span>
                  <ArrowUpRight size={16} className="text-slate-400" />
                  <strong className="text-slate-900">
                    Дараа:{" "}
                    {validAmount ? money(nextInvestment) : "Дүн оруулна уу"}
                  </strong>
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className={
                  investmentAction === "REMOVE"
                    ? "inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                    : primary
                }
                disabled={
                  busy !== null ||
                  needsRefresh ||
                  (investmentAction === "REMOVE"
                    ? removalName.trim() !== partner.name
                    : !validAmount)
                }
              >
                {busy === "investment" && (
                  <Loader2 size={15} className="animate-spin" />
                )}
                {investmentAction === "REMOVE"
                  ? "Цуцлахыг баталгаажуулах"
                  : "Өөрчлөлтийг хадгалах"}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                className={secondary}
                onClick={() => setInvestmentAction(null)}
              >
                Болих
              </button>
            </div>
          </form>
        )}
        {partner.isInvestor && !investmentAction && (
          <details className="mt-5 border-t border-slate-100 pt-4">
            <summary className="w-fit cursor-pointer text-xs font-medium text-slate-400 hover:text-rose-600 focus-visible:outline-2 focus-visible:outline-indigo-600">
              Хөрөнгө оруулагчийн төлөвийг цуцлах
            </summary>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-900">
              <p className="flex items-center gap-2">
                <ShieldAlert size={16} />
                Энэ үйлдэл бүртгэсэн хөрөнгийн дүнг арилгана.
              </p>
              <button
                type="button"
                disabled={busy !== null}
                className="font-semibold underline underline-offset-4 disabled:opacity-50"
                onClick={() => openInvestment("REMOVE")}
              >
                Цуцлах үйлдлийг нээх
              </button>
            </div>
          </details>
        )}
      </section>
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5 sm:px-6">
          <div>
            <h3 className="flex items-center gap-2 font-semibold text-slate-900">
              <History size={17} className="text-slate-400" />
              Багцын төлбөр ба олголт
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Баталгаажсан төлбөр болон admin-аас олгосон эрхийн түүх.
            </p>
          </div>
          <span className="text-xs tabular-nums text-slate-400">
            {planData ? `${history.length} бүртгэл` : ""}
          </span>
        </header>
        {historyError ? (
          <div role="alert" className="space-y-3 p-6 text-sm">
            <p className="text-rose-700">{historyError}</p>
            <button
              type="button"
              className={secondary}
              disabled={historyLoading}
              onClick={() => void loadHistory()}
            >
              <RefreshCw size={14} />
              Дахин ачаалах
            </button>
          </div>
        ) : historyLoading && !planData ? (
          <div
            role="status"
            className="flex items-center gap-2 p-8 text-sm text-slate-500"
          >
            <Loader2 size={17} className="animate-spin" />
            Багцын түүхийг ачаалж байна…
          </div>
        ) : history.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-10 text-center">
            <History size={27} className="text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-600">
              Багцын хөдөлгөөн бүртгэгдээгүй
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Төлбөр эсвэл эрх олголт бүртгэгдсэний дараа энд харагдана.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    {["Огноо", "Багц / олголт", "Дүн", "Төлөв", "Хугацаа"].map(
                      (label) => (
                        <th
                          key={label}
                          scope="col"
                          className="px-5 py-3 font-medium sm:px-6"
                        >
                          {label}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {historyRows.map((record) => (
                    <tr key={record.id}>
                      <td className="whitespace-nowrap px-5 py-4 text-xs tabular-nums text-slate-500 sm:px-6">
                        {dateLabel(record.createdAt)}
                      </td>
                      <td className="px-5 py-4 sm:px-6">
                        <p className="font-medium text-slate-800">
                          {planLabels[record.planType] ??
                            record.planName ??
                            "Багц"}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {record.grantedByAdmin
                            ? "Admin-аас эрх олгосон"
                            : "Төлбөртэй идэвхжүүлэлт"}
                        </p>
                        {record.grantNote && (
                          <p className="mt-1 max-w-sm whitespace-normal text-xs text-slate-400">
                            {record.grantNote}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 font-medium tabular-nums text-slate-800 sm:px-6">
                        {Number.isFinite(record.amount) && record.amount > 0
                          ? money(record.amount)
                          : "Төлбөргүй"}
                      </td>
                      <td className="px-5 py-4 sm:px-6">
                        <span
                          className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${record.status === "PAID" ? "bg-emerald-50 text-emerald-700" : record.status === "PENDING" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500"}`}
                        >
                          {historyStatuses[record.status] ?? "Тодорхойгүй"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-xs tabular-nums text-slate-500 sm:px-6">
                        {dateLabel(record.expiresAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {history.length > 5 && (
              <div className="border-t border-slate-100 px-5 py-3 text-center">
                <button
                  type="button"
                  className="inline-flex items-center gap-2 text-sm font-medium text-indigo-600 hover:underline"
                  onClick={() => setShowAllHistory((current) => !current)}
                >
                  {showAllHistory
                    ? "Сүүлийн 5 бүртгэл харах"
                    : `Бүх ${history.length} бүртгэл харах`}
                  <ChevronDown
                    size={14}
                    className={showAllHistory ? "rotate-180" : ""}
                  />
                </button>
              </div>
            )}
          </>
        )}
      </section>
      {showGrant && planData && (
        <PlanGrantDialog
          orgId={partner.id}
          orgName={partner.name}
          plans={planData.plans}
          onClose={() => setShowGrant(false)}
          onSuccess={() => {
            setShowGrant(false);
            void refresh();
          }}
        />
      )}
    </div>
  );
}
