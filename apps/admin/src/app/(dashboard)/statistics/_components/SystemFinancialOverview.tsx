import {
  Banknote,
  CircleDollarSign,
  CreditCard,
  Ellipsis,
  FileCheck2,
  MonitorSmartphone,
  QrCode,
  ShoppingBag,
} from "lucide-react";
import type { StatisticsInsights } from "@/lib/statistics-api";
import { FinancialBreakdownList } from "./FinancialBreakdownList";
import { money, windowLabel } from "./statistics-format";
import { StatisticsTrendBadge } from "./StatisticsTrendBadge";

type FinancialOverview = StatisticsInsights["financialOverview"];

const sourceMeta = [
  {
    key: "posSales",
    label: "Дэлгүүрийн касс (POS)",
    hint: "Кассаар хийсэн борлуулалт",
    icon: MonitorSmartphone,
    tone: "bg-violet-500",
  },
  {
    key: "onlineOrders",
    label: "Онлайн захиалга",
    hint: "Төлбөр нь төлөгдсөн захиалга",
    icon: ShoppingBag,
    tone: "bg-sky-500",
  },
  {
    key: "paidInvoices",
    label: "Нэхэмжлэх",
    hint: "Агуулахын таталт, багцын төлбөр",
    icon: FileCheck2,
    tone: "bg-amber-500",
  },
] as const;

const methodMeta = [
  {
    key: "cash",
    label: "Бэлэн",
    hint: "Бэлэн мөнгөөр",
    icon: Banknote,
    tone: "bg-emerald-500",
  },
  {
    key: "card",
    label: "Карт",
    hint: "Банкны картаар",
    icon: CreditCard,
    tone: "bg-indigo-500",
  },
  {
    key: "qr",
    label: "QR",
    hint: "QR код уншуулж",
    icon: QrCode,
    tone: "bg-cyan-500",
  },
  {
    key: "other",
    label: "Бусад",
    hint: "Зээл, дансны шилжүүлэг, оноо",
    icon: Ellipsis,
    tone: "bg-slate-400",
  },
] as const;

export function SystemFinancialOverview({
  overview,
  loading,
}: {
  overview: FinancialOverview | null;
  loading: boolean;
}) {
  if (loading && !overview) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="h-7 w-72 animate-pulse rounded-lg bg-slate-100" />
        <div className="mt-5 h-28 animate-pulse rounded-2xl bg-slate-100" />
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />
          <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />
        </div>
      </section>
    );
  }

  if (!overview) return null;

  const { paymentMethods, verifiedQPay } = overview;
  const comparison =
    overview.windowDays === "all"
      ? null
      : `өмнөх ${overview.windowDays} хоногтой харьцуулахад`;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-xl font-black text-slate-950">
            <CircleDollarSign
              aria-hidden="true"
              className="h-6 w-6 text-emerald-600"
            />
            Санхүүгийн тойм
          </h3>
          <p className="mt-1 text-sm font-medium text-slate-500">
            MGL системээр хийгдсэн бүх баталгаажсан гүйлгээний нийт дүн.
          </p>
        </div>
        <span className="w-fit shrink-0 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-600">
          {windowLabel(overview.windowDays)}
        </span>
      </div>

      <div className="mt-5 grid gap-5 rounded-2xl bg-emerald-50 p-5 md:grid-cols-[2fr_1fr]">
        <Headline
          label="Нийт дүн"
          value={money(overview.confirmedAmount)}
          trend={overview.amountTrend}
          comparison={comparison}
          large
        />
        <Headline
          label="Гүйлгээний тоо"
          value={overview.confirmedTransactions.toLocaleString("en-US")}
          trend={overview.transactionTrend}
          comparison={comparison}
        />
      </div>

      <div
        className={`mt-4 grid gap-4 ${paymentMethods ? "lg:grid-cols-2" : ""}`}
      >
        <FinancialBreakdownList
          title="Хаанаас орсон бэ?"
          description="Нийт дүнг борлуулалтын сувгаар хуваасан."
          rows={sourceMeta.map((meta) => ({
            ...meta,
            ...overview.sources[meta.key],
          }))}
        />
        {paymentMethods && (
          <FinancialBreakdownList
            title="Яаж төлсөн бэ?"
            description="Мөн нийт дүнг төлбөрийн хэлбэрээр хуваасан."
            rows={methodMeta.map((meta) => ({
              ...meta,
              ...paymentMethods[meta.key],
            }))}
          />
        )}
      </div>

      <details className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
        <summary className="cursor-pointer font-black text-slate-700">
          Энэ дүнг яаж тооцсон бэ?
        </summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 font-medium leading-6">
          <li>
            Энэ нь дэлгүүрүүдийн гүйлгээний нийлбэр. Банкны дансны үлдэгдэл
            эсвэл MGL-ийн цэвэр орлого биш.
          </li>
          <li>
            Хүлээгдэж буй, амжилтгүй, цуцлагдсан болон туршилтын төлбөр ороогүй.
          </li>
          <li>
            Нэг худалдан авалтыг хэд хэдэн хэлбэрээр төлсөн бол дүнг нь хувааж,
            гүйлгээг хэлбэр бүрд тоолсон.
          </li>
          <li>
            Minu үйлчилгээгээр баталгаажсан QR төлбөр:{" "}
            <strong className="font-black text-slate-900">
              {money(verifiedQPay.amount)}
            </strong>{" "}
            ({verifiedQPay.transactions.toLocaleString("en-US")} гүйлгээ). Нийт
            дүн дээр давхар нэмээгүй.
          </li>
        </ul>
      </details>
    </section>
  );
}

function Headline({
  label,
  value,
  trend,
  comparison,
  large = false,
}: {
  label: string;
  value: string;
  trend: number | null;
  comparison: string | null;
  large?: boolean;
}) {
  return (
    <div>
      <p className="text-sm font-bold text-emerald-800">{label}</p>
      <p
        className={`mt-1 break-words font-black tabular-nums tracking-tight text-slate-950 ${
          large ? "text-3xl md:text-4xl" : "text-2xl md:text-3xl"
        }`}
      >
        {value}
      </p>
      {comparison && trend !== null && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
          <StatisticsTrendBadge value={trend} />
          {comparison}
        </div>
      )}
    </div>
  );
}
