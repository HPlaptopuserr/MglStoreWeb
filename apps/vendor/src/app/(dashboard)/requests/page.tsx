"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  CreditCard,
  Download,
  Loader2,
  ReceiptText,
  RotateCcw,
  Truck,
} from "lucide-react";
import { parseVendorSessionUser } from "@/features/session/vendor-session.model";
import { STOCK_REQUEST_STATUS } from "@/features/shipments/stock-request.constants";
import type { StockRequest } from "@/features/shipments/types/stock-request.types";
import { API, authFetch } from "@/lib/api";
import { VENDOR_USER_KEY } from "@/lib/vendor-session-storage";
import { CashierDownloads } from "./CashierDownloads";
import { RequestGuidesDialog } from "./RequestGuides";
import { TaxCheckDialog } from "./TaxCheckDialog";

const requestLinks = [
  {
    href: "/shipments",
    title: "Бараа татах",
    description: "Агуулахаас бараа захиалах",
    icon: Truck,
    iconStyle: "bg-amber-50 text-amber-700",
  },
  {
    href: "/returns",
    title: "Буцаалт",
    description: "Гэмтэл, зөрүүтэй бараа буцаах",
    icon: RotateCcw,
    iconStyle: "bg-slate-100 text-slate-700",
  },
  {
    href: "/card-terminal",
    title: "Картын терминал",
    description: "Терминал холбох хүсэлт",
    icon: CreditCard,
    iconStyle: "bg-blue-50 text-blue-700",
  },
];

const filters = [
  { key: "ALL", label: "Бүгд" },
  { key: "PENDING", label: "Хүлээгдэж буй" },
  { key: "COMPLETED", label: "Дууссан" },
] as const;

const dispatchSteps = [
  { key: "PENDING", label: "Хүлээгдэж буй" },
  { key: "CONFIRMED", label: "Баталгаажсан" },
  { key: "DISPATCHED", label: "Илгээгдсэн" },
  { key: "DELIVERED", label: "Хүргэгдсэн" },
];

function RequestRow({ request }: { request: StockRequest }) {
  const { status, dispatch, requestNumber, requestedAt, warehouse, items, payment } = request;
  const cancelled = dispatch?.status === "CANCELLED";
  const state = STOCK_REQUEST_STATUS[cancelled ? "CANCELLED" : status];
  const StatusIcon = state.icon;
  const progress = dispatchSteps.findIndex(step => step.key === (dispatch?.status ?? "PENDING"));
  const showProgress = !cancelled && status !== "PENDING" && status !== "CANCELLED" && status !== "REJECTED";

  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-all font-bold text-slate-900">#{requestNumber}</h3>
            <span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${state.bgColor} ${state.color}`}>
              <StatusIcon size={14} aria-hidden="true" />
              {state.label}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {warehouse?.name || "Агуулах"} · {items?.length ?? 0} төрлийн бараа
          </p>
        </div>
        <div className="text-sm tabular-nums text-slate-600 sm:text-right">
          {payment?.totalAmount && (
            <p className="font-semibold text-slate-900">{Number(payment.totalAmount).toLocaleString("mn-MN")} ₮</p>
          )}
          <time dateTime={requestedAt}>{new Date(requestedAt).toLocaleDateString("mn-MN")}</time>
        </div>
      </div>
      {showProgress && (
        <ol aria-label="Хүргэлтийн явц" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {dispatchSteps.map((step, index) => (
            <li
              key={step.key}
              aria-current={index === progress ? "step" : undefined}
              className={`border-t-2 pt-1.5 text-xs ${
                index < progress || (index === progress && step.key === "DELIVERED")
                  ? "border-emerald-500 font-semibold text-emerald-700"
                  : index === progress
                    ? "border-amber-400 font-semibold text-amber-800"
                    : "border-slate-200 text-slate-500"
              }`}
            >
              {step.label}
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

function RequestHistory() {
  const [requests, setRequests] = useState<StockRequest[] | null>(null);
  const [filter, setFilter] = useState<(typeof filters)[number]["key"]>("ALL");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    const load = async () => {
      if (running) return;
      running = true;
      try {
        const storedUser: unknown = JSON.parse(localStorage.getItem(VENDOR_USER_KEY) || "null");
        const { organizationId } = parseVendorSessionUser(storedUser);
        if (!organizationId) throw new Error("Missing organization");
        const query = new URLSearchParams({ organizationId });
        const response = await authFetch(`${API}/stock-requests?${query}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Stock requests unavailable");
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw new Error("Invalid stock requests response");
        if (!controller.signal.aborted) {
          setRequests(data);
          setError("");
        }
      } catch {
        if (!controller.signal.aborted) setError("Бараа таталтын түүхийг ачаалж чадсангүй.");
      } finally {
        running = false;
      }
    };
    void load();
    const timer = window.setInterval(load, 20_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [retry]);

  const visible = filter === "ALL" ? requests : requests?.filter(request => request.status === filter);
  return (
    <section aria-labelledby="stock-history-title" className="min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <h2 id="stock-history-title" className="text-lg font-bold text-slate-950">Бараа таталтын түүх</h2>
        {requests && (
          <div role="group" aria-label="Хүсэлтийн төлөв" className="mt-3 flex flex-wrap gap-1.5">
            {filters.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  filter === key ? "bg-slate-900 text-white" : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {label}
                <span className="tabular-nums">{key === "ALL" ? requests.length : requests.filter(request => request.status === key).length}</span>
              </button>
            ))}
          </div>
        )}
      </header>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 bg-rose-50 px-5 py-3 text-sm text-rose-800">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => { setError(""); setRetry(value => value + 1); }}
            className="min-h-10 font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-rose-700"
          >
            Дахин оролдох
          </button>
        </div>
      )}
      {!requests && !error && (
        <p role="status" className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-600">
          <Loader2 size={18} aria-hidden="true" className="motion-safe:animate-spin" />
          Хүсэлтүүдийг ачаалж байна…
        </p>
      )}
      {visible && (visible.length > 0 ? (
        <ul className="divide-y divide-slate-100">
          {visible.map(request => <RequestRow key={request.id} request={request} />)}
        </ul>
      ) : (
        <div className="flex flex-col items-center px-4 py-10 text-center sm:py-14">
          <Truck size={30} className="text-slate-400" aria-hidden="true" />
          <p className="mt-3 text-sm text-slate-600">
            {filter === "ALL" ? "Бараа татах хүсэлт бүртгэгдээгүй байна." : "Энэ төлөвт хүсэлт алга."}
          </p>
          {filter === "ALL" && (
            <Link href="/shipments" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700">
              Шинэ хүсэлт үүсгэх
            </Link>
          )}
        </div>
      ))}
    </section>
  );
}

export default function RequestsHubPage() {
  const [dialog, setDialog] = useState<"guides" | "tax" | null>(null);
  const openTaxCheck = () => setDialog("tax");

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard"
            aria-label="Хяналтын самбар руу буцах"
            className="flex size-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">Хүсэлтүүд</h1>
        </div>
        <a href="#cashier-downloads" className="inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-semibold text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 lg:hidden">
          <Download size={16} aria-hidden="true" /> Кассын програмууд
        </a>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setDialog("guides")}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <BookOpen size={18} aria-hidden="true" /> Бүх заавар
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={openTaxCheck}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <ReceiptText size={18} aria-hidden="true" /> Татвар шалгах
          </button>
        </div>
      </header>
      <nav aria-label="Хүсэлт үүсгэх" className="grid gap-3 md:grid-cols-3">
        {requestLinks.map(({ href, title, description, icon: Icon, iconStyle }) => (
          <Link
            key={href}
            href={href}
            className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${iconStyle}`}>
              <Icon size={22} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold text-slate-900">{title}</span>
              <span className="mt-1 block text-sm text-slate-600">{description}</span>
            </span>
            <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-slate-400" />
          </Link>
        ))}
      </nav>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(21rem,0.62fr)]">
        <RequestHistory />
        <CashierDownloads onCheckTax={openTaxCheck} />
      </div>
      {dialog === "guides" && <RequestGuidesDialog onClose={() => setDialog(null)} />}
      {dialog === "tax" && <TaxCheckDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
