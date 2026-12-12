"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock3,
  CreditCard,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  displayStatus,
  displayTime,
  setupRequest,
  SetupApiError,
  type OrganizationOperationFeature,
  type PartnerOperations,
} from "./api";
import { primaryClass, secondaryClass } from "./SetupFields";
import { operationHealthLabel, operationIssueText } from "./operation-presentation";

type FeatureGroup = "all" | "cashier" | "restaurant" | "payments" | "people";
const groups: { key: FeatureGroup; label: string; icon: typeof Monitor }[] = [
  { key: "all", label: "Бүх үйлчилгээ", icon: Activity },
  { key: "cashier", label: "Касс ба төхөөрөмж", icon: Monitor },
  { key: "restaurant", label: "Ресторан", icon: UtensilsCrossed },
  { key: "payments", label: "Төлбөр ба eBarimt", icon: CreditCard },
  { key: "people", label: "Апп, ажилтан ба ирц", icon: Users },
];
function featureGroup(feature: OrganizationOperationFeature): FeatureGroup {
  const key = feature.key.toLowerCase();
  if (
    /attendance|staff|member|employee|mobile|app|workforce|hr|tasks/.test(key)
  )
    return "people";
  if (/kitchen|menu|restaurant|table|waiter/.test(key)) return "restaurant";
  if (/pay|card|qpay|ebarimt|tax|fiscal|invoice/.test(key)) return "payments";
  return "cashier";
}
const severityLabels: Record<string, string> = {
  ERROR: "Алдаа",
  WARNING: "Анхааруулга",
  INFO: "Мэдээлэл",
  CRITICAL: "Ноцтой",
};
function serviceLabel(value: string): string {
  const labels: Record<string, string> = {
    DEVICE: "Төхөөрөмж",
    BRIDGE: "Терминалын холбоос",
    CARD: "Карт",
    QR: "QR төлбөр",
    QPAY: "QR төлбөр",
    QR_PAYMENT: "QR төлбөр",
    SALES: "Борлуулалт",
    SHIFT: "Кассын ээлж",
    INVENTORY: "Бараа, үлдэгдэл",
    ORDERS: "Захиалга",
    TASKS: "Ажлын даалгавар",
    POS: "Касс",
    EBARIMT: "eBarimt",
    PRINTER: "Принтер",
    KITCHEN: "Гал тогоо",
    ATTENDANCE: "Ирц",
    STAFF: "Ажилтан",
    MEMBER: "Хэрэглэгч",
    ORGANIZATION: "Байгууллага",
    SETUP: "Тохиргоо",
  };
  return labels[value.toUpperCase()] ?? value;
}
function sourceLabel(value: string): string {
  const labels: Record<string, string> = {
    SIGNED_DEVICE: "Төхөөрөмжийн баталгаатай мэдээлэл",
    DEVICE_SIGNED: "Төхөөрөмжийн баталгаатай мэдээлэл",
    SERVER: "Серверийн бүртгэл",
    SERVER_STATE: "Серверийн бүртгэл",
    SERVER_RECORD: "Серверийн бүртгэл",
    CONFIGURATION: "Тохиргоо",
    AUDIT: "Өөрчлөлтийн бүртгэл",
    AUDIT_LOG: "Өөрчлөлтийн бүртгэл",
    PGW_HEARTBEAT: "Карт уншигчаас ирсэн мэдээлэл",
    HUMAN_CONFIRMATION: "Ажилтны баталгаа",
    DEVICE_HEARTBEAT: "Төхөөрөмжөөс ирсэн мэдээлэл",
    HTTP_OBSERVATION: "Серверийн хүсэлтийн бүртгэл",
    TRANSACTION: "Гүйлгээний бүртгэл",
    NO_OBSERVATION: "Мэдээлэл ирээгүй",
    NONE: "Ажиглалт ирээгүй",
    UNKNOWN: "Эх сурвалж тодорхойгүй",
  };
  return labels[value.toUpperCase()] ?? value;
}
function HealthBadge({ health, source }: { health: string; source?: string }) {
  const label = operationHealthLabel(health, source) ?? displayStatus(health);
  const color = ["HEALTHY", "CONNECTED"].includes(health)
    ? "bg-emerald-50 text-emerald-700"
    : ["ERROR", "FAILED"].includes(health)
      ? "bg-rose-50 text-rose-700"
      : ["ATTENTION", "WARNING"].includes(health)
        ? "bg-amber-50 text-amber-800"
        : "bg-slate-100 text-slate-500";
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${color}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}
function safeActionPath(path?: string): string | null {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  try {
    const url = new URL(path, "https://admin.mglstore.mn");
    return url.origin === "https://admin.mglstore.mn"
      ? `${url.pathname}${url.search}${url.hash}`
      : null;
  } catch {
    return null;
  }
}

export function PartnerOperationsPanel({
  organizationId,
}: {
  organizationId: string;
}) {
  const base = `/admin/pos-monitor/organizations/${encodeURIComponent(organizationId)}/operations`;
  const [data, setData] = useState<PartnerOperations | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [group, setGroup] = useState<FeatureGroup>("all");
  const [search, setSearch] = useState("");
  const [addServicesOpen, setAddServicesOpen] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const addDialogRef = useRef<HTMLDialogElement>(null);
  const [service, setService] = useState("");
  const [severity, setSeverity] = useState("");
  const [expandedLogs, setExpandedLogs] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [change, setChange] = useState<{
    feature: OrganizationOperationFeature;
    enabled: boolean;
    expectedRevision: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const load = useCallback(async () => {
    const result = await setupRequest<PartnerOperations>(base);
    if (result.organization.id !== organizationId)
      throw new Error(
        "Байгууллагын мэдээлэл зөрүүтэй байна. Дахин ачаална уу.",
      );
    setData(result);
    setUpdatedAt(new Date().toISOString());
    setNeedsRefresh(false);
    setError("");
  }, [base, organizationId]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void load()
      .catch((cause: unknown) => {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : "Үйлчилгээний төлөвийг ачаалж чадсангүй.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);
  useEffect(() => {
    if (change || saving || needsRefresh) return;
    const timer = window.setInterval(() => {
      void load().catch(() =>
        setError(
          "Шинэ ажиглалт авах боломжгүй. Доорх мэдээлэл сүүлд шинэчилсэн үеийнх байна.",
        ),
      );
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [load, change, saving, needsRefresh]);
  useEffect(() => {
    if (!addServicesOpen) return;
    const dialog = addDialogRef.current;
    const previousFocus = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [addServicesOpen]);
  useEffect(() => {
    if (!change) return;
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [change]);
  async function refresh() {
    setRefreshing(true);
    setError("");
    try {
      await load();
    } catch (cause: unknown) {
      setError(
        cause instanceof Error ? cause.message : "Мэдээлэл шинэчлэгдсэнгүй.",
      );
    } finally {
      setRefreshing(false);
    }
  }
  async function loadMoreLogs() {
    if (!data?.logCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await setupRequest<PartnerOperations>(
        `${base}?cursor=${encodeURIComponent(data.logCursor)}`,
      );
      if (result.organization.id !== organizationId)
        throw new Error("Бүртгэлийн байгууллага зөрүүтэй байна.");
      setData((current) => {
        const combined = new Map(
          (current?.logs ?? []).map((log) => [`${log.source}:${log.id}`, log]),
        );
        for (const log of result.logs)
          combined.set(`${log.source}:${log.id}`, log);
        return { ...result, logs: [...combined.values()] };
      });
      setExpandedLogs(true);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Өмнөх бүртгэлүүдийг ачаалж чадсангүй.",
      );
    } finally {
      setLoadingMore(false);
    }
  }
  async function confirmChange() {
    if (!change || saving || needsRefresh) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await setupRequest<PartnerOperations>(
        `${base}/features/${encodeURIComponent(change.feature.key)}`,
        {
          expectedRevision: change.expectedRevision,
          enabled: change.enabled,
          ...(change.feature.registerId
            ? { registerId: change.feature.registerId }
            : {}),
        },
        "PATCH",
      );
      if (result.organization.id !== organizationId)
        throw new Error("Өөрчлөлтийн байгууллагыг баталгаажуулж чадсангүй.");
      setData(result);
      setUpdatedAt(new Date().toISOString());
      setNotice(
        `${change.feature.label}: ${change.enabled ? "нээлээ. Касс дээр ашиглаж болно." : "хаалаа. Касс дээр ашиглахгүй."}`,
      );
      setChange(null);
    } catch (cause: unknown) {
      if (
        cause instanceof SetupApiError &&
        [400, 403, 404, 409, 422].includes(cause.status)
      ) {
        await load().catch(() => setNeedsRefresh(true));
        setError(
          cause.code === "OPERATIONS_REVISION_CONFLICT"
            ? `${cause.message} Шинэ тохиргоог шалгаад дахин оролдоно уу.`
            : cause.message,
        );
      } else {
        setNeedsRefresh(true);
        setError(
          `${cause instanceof Error ? cause.message : "Өөрчлөлтийн үр дүнг баталгаажуулж чадсангүй."} Дахин өөрчлөхөөс өмнө мэдээллээ шинэчилнэ үү.`,
        );
      }
      setChange(null);
    } finally {
      setSaving(false);
    }
  }
  const openShiftCount =
    data?.shifts.filter((shift) => shift.status === "OPEN").length ?? 0;
  const shiftsSectionId = `operations-shifts-${organizationId}`;
  const features = (data?.features ?? []).filter(
    (feature) =>
      (group === "all" || featureGroup(feature) === group) &&
      `${feature.label} ${feature.description} ${feature.detail}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  const availableFeatures = (data?.features ?? []).filter(
    (feature) => feature.enabled === false && feature.editable,
  );
  const matchingAvailableFeatures = availableFeatures.filter((feature) =>
    `${feature.label} ${feature.description}`
      .toLocaleLowerCase()
      .includes(addSearch.toLocaleLowerCase()),
  );
  const logs = (data?.logs ?? []).filter(
    (log) =>
      (!service || log.service === service) &&
      (!severity || log.severity === severity),
  );
  const visibleLogs = expandedLogs ? logs : logs.slice(0, 8);
  const services = [
    ...new Set((data?.logs ?? []).map((log) => log.service)),
  ].sort();
  const severities = [
    ...new Set((data?.logs ?? []).map((log) => log.severity)),
  ].sort();
  const issueCount = (data?.features ?? []).filter((feature) =>
    ["ERROR", "ATTENTION", "WARNING", "FAILED", "OFFLINE"].includes(
      feature.health,
    ),
  ).length;
  if (loading)
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-slate-500"
        >
          <Loader2 size={17} className="animate-spin" />
          Байгууллагын үйлчилгээний төлөв ачаалж байна…
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <div key={item} className="h-24 rounded-xl bg-slate-50" />
          ))}
        </div>
      </section>
    );
  return (
    <section
      aria-label="Байгууллагын үйлчилгээний удирдлага"
      className="space-y-5"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-indigo-500">
            {data?.organization.name ?? "Байгууллага"}
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
            Касс ба үйлчилгээ
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Үйлчилгээний ашиглах эрх, төхөөрөмжийн холболт, кассын ээлжээ
            удирдана.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/partners/${encodeURIComponent(organizationId)}/pos-setup`}
            className={primaryClass}
          >
            <Monitor size={16} />
            Касс тохируулах
          </Link>
          <button
            type="button"
            className={secondaryClass}
            disabled={refreshing || saving}
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
            Шинэчлэх
          </button>
        </div>
      </header>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
          <button
            type="button"
            disabled={refreshing || saving}
            className="ml-3 font-medium underline"
            onClick={() => void refresh()}
          >
            Дахин ачаалах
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
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              {
                label: "Асаалттай үйлчилгээ",
                value: data.features.filter(
                  (feature) => feature.enabled === true,
                ).length,
                icon: Settings2,
                note: "Касст ашиглахаар нээсэн боломжууд",
              },
              {
                label: "Шалгах шаардлагатай",
                value: issueCount,
                icon: AlertCircle,
                note: "Төлбөр, холболтын анхааруулгатай үйлчилгээ",
              },
              {
                label: "Нээлттэй кассын ээлж",
                value: data.shifts.filter((shift) => shift.status === "OPEN")
                  .length,
                icon: Clock3,
                note: `Дэлгүүр ${data.shifts.filter((shift) => shift.status === "OPEN" && shift.mode === "RETAIL").length} · Ресторан ${data.shifts.filter((shift) => shift.status === "OPEN" && shift.mode === "RESTAURANT").length} · Өөртөө үйлчлэх ${data.shifts.filter((shift) => shift.status === "OPEN" && shift.mode === "SELF_SERVICE").length}`,
              },
              {
                label: "Ажилтны эрх",
                value: `${data.members.active}${data.members.max === null ? "" : ` / ${data.members.max}`}`,
                icon: Users,
                note:
                  data.members.max === null
                    ? "Бүртгэлтэй идэвхтэй эрх"
                    : "Бүртгэлтэй ажилтан / багцын хязгаар",
              },
            ].map(({ label, value, icon: Icon, note }) => (
              <div
                key={label}
                className="rounded-2xl border border-slate-200 bg-white p-4"
              >
                <p className="flex items-center gap-2 text-xs text-slate-500">
                  <Icon size={15} />
                  {label}
                </p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">
                  {value}
                </p>
                <p className="mt-1 text-xs text-slate-400">{note}</p>
              </div>
            ))}
          </div>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="space-y-4 border-b border-slate-100 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    Кассын үйлчилгээний тохиргоо
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Үйлчилгээ бүрийг эндээс нээж, хаана. Асаалттай эсэх, холболт, төлбөрийн анхааруулгыг тусад нь харуулна.
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <label className="relative block w-full sm:w-64">
                    <span className="sr-only">Үйлчилгээ хайх</span>
                    <Search
                      size={15}
                      className="absolute left-3 top-3 text-slate-400"
                    />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Үйлчилгээ хайх"
                      className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </label>
                  <button
                    type="button"
                    className={primaryClass}
                    disabled={
                      saving ||
                      refreshing ||
                      needsRefresh ||
                      availableFeatures.length === 0
                    }
                    onClick={() => {
                      setAddSearch("");
                      setAddServicesOpen(true);
                    }}
                  >
                    <Plus size={15} /> Хаалттай үйлчилгээг нээх
                    <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[11px] tabular-nums">
                      {availableFeatures.length}
                    </span>
                  </button>
                </div>
              </div>
              <nav
                aria-label="Үйлчилгээний ангилал"
                className="flex flex-wrap gap-2"
              >
                {groups.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={group === key}
                    onClick={() => setGroup(key)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 ${group === key ? "bg-indigo-50 text-indigo-700" : "text-slate-500 hover:bg-slate-50"}`}
                  >
                    <Icon size={14} />
                    {label}
                  </button>
                ))}
              </nav>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <caption className="sr-only">
                  Үйлчилгээний тохиргоо, бодит төлөв болон удирдлага
                </caption>
                <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-2.5">
                      Үйлчилгээ
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Касст ашиглах
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Одоогийн төлөв
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Сүүлд шалгасан
                    </th>
                    <th scope="col" className="px-5 py-2.5 text-right">
                      Удирдлага
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {features.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-8 text-center text-sm text-slate-500"
                      >
                        {search || group !== "all"
                          ? "Шүүлтэд тохирох нээлттэй үйлчилгээ алга."
                          : "Нээлттэй үйлчилгээ алга. “Үйлчилгээ нэмэх” товчоор сонгоно уу."}
                      </td>
                    </tr>
                  ) : (
                    features.map((feature) => {
                      const path = safeActionPath(feature.actionPath);
                      const shiftMode =
                        feature.key === "POS"
                          ? "RETAIL"
                          : feature.key === "RESTAURANT"
                            ? "RESTAURANT"
                            : null;
                      const relevantShiftCount = shiftMode
                        ? data.shifts.filter(
                            (shift) =>
                              shift.status === "OPEN" &&
                              shift.mode === shiftMode,
                          ).length
                        : 0;
                      const blockedByShift =
                        feature.enabled === true && relevantShiftCount > 0;
                      const registerName = feature.registerId
                        ? data.bridge.find(
                            (bridge) =>
                              bridge.registerId === feature.registerId,
                          )?.registerName
                        : null;
                      return (
                        <tr
                          key={`${feature.key}:${feature.registerId ?? "org"}`}
                          className="align-top hover:bg-slate-50/60"
                        >
                          <th
                            scope="row"
                            className="w-[38%] px-5 py-3 font-normal"
                          >
                            <p className="text-sm font-semibold text-slate-900">
                              {feature.label.replace("Bridge / agent", "Төхөөрөмжийн холболт")}
                            </p>
                            {shiftMode && (
                              <p className="mt-1 text-[11px] text-slate-500">
                                {relevantShiftCount
                                  ? `${relevantShiftCount} нээлттэй ээлж`
                                  : "Нээлттэй ээлжгүй"}
                              </p>
                            )}
                            <details className="mt-1 text-xs text-slate-500">
                              <summary className="w-fit cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-indigo-600">
                                Дэлгэрэнгүй
                              </summary>
                              <div className="max-w-md space-y-1.5 pb-1 pt-2 leading-relaxed">
                                {registerName && (
                                  <p className="text-slate-400">
                                    {registerName}
                                  </p>
                                )}
                                <p>{feature.description}</p>
                                {feature.issueCode && <p className="text-[11px] text-slate-400">Тусламжийн код: <code>{feature.issueCode}</code></p>}
                                <p className="text-slate-600">
                                  {feature.detail}
                                </p>
                                <p className="text-[11px] text-slate-400">
                                  {sourceLabel(feature.source)}
                                </p>
                              </div>
                            </details>
                          </th>
                          <td className="whitespace-nowrap px-3 py-3">
                            {feature.enabled !== null ? (
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${feature.enabled ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-500"}`}
                              >
                                {feature.editable ? (feature.enabled ? "Асаалттай" : "Унтраалттай") : "Зөвхөн төлөв"}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <HealthBadge
                              health={feature.health}
                              source={feature.source}
                            />
                            {feature.issueCode && (
                              <div className="mt-2 max-w-64 space-y-1 text-xs leading-relaxed text-amber-900">
                                <p className="font-medium">{operationIssueText(feature.issueCode, feature.detail).title}</p>
                                <p className="text-[11px] text-slate-600">{operationIssueText(feature.issueCode, feature.detail).action}</p>
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-[11px] text-slate-500">
                            {feature.observedAt
                              ? displayTime(feature.observedAt)
                              : "Шалгагдаагүй"}
                          </td>
                          <td className="px-5 py-3">
                            <div className="flex items-center justify-end gap-3 whitespace-nowrap">
                              {path && (
                                <Link
                                  href={path}
                                  aria-label={`${feature.label} удирдах`}
                                  className="inline-flex items-center gap-1 rounded text-xs font-medium text-indigo-600 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600"
                                >
                                  {feature.key === "STAFF_INVITES" ||
                                  feature.key === "ADD_STAFF"
                                    ? "Ажилтан нэмэх"
                                    : "Тохируулах"}{" "}
                                  <ArrowRight size={13} />
                                </Link>
                              )}
                              {feature.editable && feature.enabled !== null && (
                                <button
                                  type="button"
                                  aria-label={`${feature.label} ${feature.enabled ? "хаах" : "нээх"}`}
                                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-40"
                                  disabled={
                                    saving ||
                                    refreshing ||
                                    needsRefresh ||
                                    blockedByShift
                                  }
                                  title={
                                    blockedByShift
                                      ? "Энэ төрлийн кассын нээлттэй ээлжийг мөнгө тулгаж хаасны дараа үйлчилгээг хаана."
                                      : undefined
                                  }
                                  aria-describedby={
                                    blockedByShift
                                      ? `shift-blocker-${feature.key}`
                                      : undefined
                                  }
                                  onClick={() =>
                                    setChange({
                                      feature,
                                      enabled: !feature.enabled,
                                      expectedRevision: data.revision,
                                    })
                                  }
                                >
                                  {feature.enabled ? "Хаах" : "Нээх"}
                                </button>
                              )}
                            </div>
                            {blockedByShift && (
                              <p
                                id={`shift-blocker-${feature.key}`}
                                className="mt-2 text-right text-[11px] text-amber-700"
                              >
                                Үйлчилгээг хаахын өмнө ээлжээ дуусгана.{" "}
                                <a
                                  href={`#${shiftsSectionId}`}
                                  className="rounded font-medium underline focus-visible:outline-2 focus-visible:outline-indigo-600"
                                >
                                  {relevantShiftCount} нээлттэй ээлж харах
                                </a>
                              </p>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 px-5 py-3 text-[11px] text-slate-400">
              Сүүлд шинэчилсэн: {displayTime(updatedAt)} · Зөвхөн баталгаатай эх
              сурвалжаас ирсэн ажиглалтыг харуулна.
            </p>
          </section>
          <div className="grid items-start gap-5 xl:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="flex items-center gap-2 font-semibold text-slate-900">
                <Monitor size={17} className="text-slate-400" />
                Картын терминалын холболт
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Карт уншигч холбогдсон эсэх, сүүлд мэдээлэл ирсэн цаг.
              </p>
              {data.bridge.length === 0 ? (
                <p className="py-7 text-sm text-slate-400">
                  Терминалын холбоос бүртгэгдээгүй.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {data.bridge.map((bridge) => (
                    <div
                      key={bridge.registerId}
                      className="space-y-3 rounded-xl border border-slate-100 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-slate-800">
                          {bridge.registerName}
                        </h4>
                        <HealthBadge health={bridge.state} />
                      </div>
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                        <div>
                          <dt className="text-slate-400">Терминал</dt>
                          <dd className="mt-1 break-all text-slate-700">
                            {bridge.terminalConnected === true
                              ? "Холбогдсон"
                              : bridge.terminalConnected === false
                                ? "Холбогдоогүй"
                                : "Ажиглалт ирээгүй"}
                            {bridge.terminalId ? ` · ${bridge.terminalId}` : ""}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-400">Порт / хувилбар</dt>
                          <dd className="mt-1 text-slate-700">
                            {bridge.serialPath ?? "—"} / {bridge.version ?? "—"}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-slate-400">
                            Сүүлд мэдээлэл ирсэн
                          </dt>
                          <dd className="mt-1 text-slate-700">
                            {displayTime(bridge.lastSeenAt)}
                          </dd>
                        </div>
                      </dl>
                      {bridge.hasUnresolvedOperation && (
                        <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                          Шийдэгдээгүй төлбөр байна. Холбоосыг өөрчлөхөөс өмнө
                          төлбөрийн төлвийг шалгана уу.
                        </p>
                      )}
                      {bridge.lastError && (
                        <p className="break-words text-xs text-rose-700">
                          {bridge.lastError}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section
              id={shiftsSectionId}
              tabIndex={-1}
              className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-5 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-semibold text-slate-900">
                  <Clock3 size={17} className="text-slate-400" />
                  Дуусаагүй кассын ээлжүүд
                </h3>
                <Link
                  href={`/partners/${encodeURIComponent(organizationId)}?section=access`}
                  className="text-xs font-medium text-indigo-600 hover:underline"
                >
                  Ажилтны эрх удирдах →
                </Link>
              </div>
              {openShiftCount > 0 && (
                <p className="mt-3 text-xs leading-relaxed text-slate-500">
                  Доорх ээлжүүдийг тухайн кассын “Ээлж хаах” үйлдлээр мөнгө
                  тулгаж хаана. Дараа нь энд “Шинэчлэх” дарж тухайн үйлчилгээг
                  хаана.
                </p>
              )}
              {data.shifts.length === 0 ? (
                <p className="py-7 text-sm text-slate-400">
                  Нээлттэй ээлж бүртгэгдээгүй.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {data.shifts.map((shift) => (
                    <li
                      key={shift.id}
                      className="flex items-start justify-between gap-3 py-3"
                    >
                      <div>
                        <p className="text-sm font-medium text-slate-800">
                          {shift.registerName}{" "}
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-500">
                            {shift.mode === "RESTAURANT"
                              ? "Ресторан"
                              : shift.mode === "SELF_SERVICE"
                                ? "Өөртөө үйлчлэх"
                                : "Дэлгүүр"}
                          </span>
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {shift.cashierName}
                        </p>
                        <p className="mt-1 text-[11px] text-slate-400">
                          Нээсэн: {displayTime(shift.openedAt)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs ${shift.status === "OPEN" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                      >
                        {shift.status === "OPEN"
                          ? "Нээлттэй"
                          : shift.status === "CLOSED"
                            ? "Хаасан"
                            : shift.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-5">
              <div>
                <h3 className="flex items-center gap-2 font-semibold text-slate-900">
                  <Activity size={17} className="text-slate-400" />
                  Алдаа ба үйл явдлын бүртгэл
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Эх сурвалж, үйлчилгээ, цаг болон лавлах дугаартай бүртгэл.
                </p>
              </div>
              <div className="flex gap-2">
                <label>
                  <span className="sr-only">Бүртгэлийг үйлчилгээгээр шүүх</span>
                  <select
                    className="max-w-44 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs"
                    value={service}
                    onChange={(event) => setService(event.target.value)}
                  >
                    <option value="">Бүх үйлчилгээ</option>
                    {services.map((item) => (
                      <option key={item} value={item}>
                        {serviceLabel(item)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Бүртгэлийг түвшнээр шүүх</span>
                  <select
                    className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs"
                    value={severity}
                    onChange={(event) => setSeverity(event.target.value)}
                  >
                    <option value="">Бүх түвшин</option>
                    {severities.map((item) => (
                      <option key={item} value={item}>
                        {severityLabels[item] ?? item}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </header>
            {visibleLogs.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-400">
                {service || severity
                  ? "Шүүлтэд тохирох бүртгэл алга."
                  : "Бүртгэгдсэн үйл явдал алга. Энэ нь бүх үйлчилгээ хэвийн гэсэн баталгаа болохгүй."}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {visibleLogs.map((log) => (
                  <li
                    key={`${log.source}:${log.id}`}
                    className="flex gap-3 p-4 sm:px-5"
                  >
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${log.severity === "ERROR" || log.severity === "CRITICAL" ? "bg-rose-500" : log.severity === "WARNING" ? "bg-amber-500" : "bg-slate-300"}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-sm font-medium text-slate-800">
                          {serviceLabel(log.service)}{" "}
                          <span className="ml-1 font-mono text-xs text-slate-400">
                            {log.code}
                          </span>
                        </p>
                        <time className="text-[11px] tabular-nums text-slate-400">
                          {displayTime(log.observedAt)}
                        </time>
                      </div>
                      <p className="mt-1 break-words text-sm text-slate-600">
                        {log.message}
                        {log.occurrences && log.occurrences > 1 ? (
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">
                            {log.occurrences} удаа
                          </span>
                        ) : null}
                      </p>
                      <p className="mt-2 break-all text-[11px] text-slate-400">
                        {sourceLabel(log.source)}
                        {log.correlationId
                          ? ` · Лавлах: ${log.correlationId}`
                          : ""}
                        {log.registerId
                          ? ` · Касс: ${data.bridge.find((item) => item.registerId === log.registerId)?.registerName ?? log.registerId}`
                          : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {logs.length > 8 && (
              <div className="border-t border-slate-100 p-3 text-center">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
                  onClick={() => setExpandedLogs((current) => !current)}
                >
                  {expandedLogs
                    ? "Сүүлийн 8 бүртгэл харах"
                    : `Ачаалсан ${logs.length} бүртгэл харах`}
                  <ChevronDown
                    size={13}
                    className={expandedLogs ? "rotate-180" : ""}
                  />
                </button>
              </div>
            )}
            {data.logCursor && (
              <div className="border-t border-slate-100 p-3 text-center">
                <button
                  type="button"
                  disabled={loadingMore || refreshing}
                  className="inline-flex items-center gap-2 text-xs font-medium text-indigo-600 hover:underline disabled:opacity-40"
                  onClick={() => void loadMoreLogs()}
                >
                  {loadingMore && (
                    <Loader2 size={13} className="animate-spin" />
                  )}
                  Өмнөх бүртгэлүүдийг ачаалах
                </button>
              </div>
            )}
          </section>
        </>
      )}
      {addServicesOpen && (
        <dialog
          ref={addDialogRef}
          aria-labelledby="add-services-title"
          onCancel={() => setAddServicesOpen(false)}
          className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border-0 bg-white p-0 shadow-2xl backdrop:bg-slate-950/40"
        >
          <header className="sticky top-0 z-10 border-b border-slate-100 bg-white p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="add-services-title"
                  className="text-lg font-semibold text-slate-900"
                >
                  Үйлчилгээ нэмэх
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Нэмж нээх үйлчилгээгээ сонгоно уу. Нээхээс өмнө өөрчлөлтөө
                  баталгаажуулна.
                </p>
              </div>
              <button
                type="button"
                aria-label="Үйлчилгээ нэмэх цонхыг хаах"
                onClick={() => setAddServicesOpen(false)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-indigo-600"
              >
                <X size={18} />
              </button>
            </div>
            <label className="relative mt-4 block">
              <span className="sr-only">Нэмэх үйлчилгээ хайх</span>
              <Search
                size={15}
                className="absolute left-3 top-3 text-slate-400"
              />
              <input
                autoFocus
                value={addSearch}
                onChange={(event) => setAddSearch(event.target.value)}
                placeholder="Нэмэх үйлчилгээ хайх"
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
          </header>
          <ul className="divide-y divide-slate-100">
            {matchingAvailableFeatures.map((feature) => (
              <li
                key={`${feature.key}:${feature.registerId ?? "org"}`}
                className="flex items-center gap-4 px-5 py-4"
              >
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-semibold text-slate-900">
                    {feature.label}
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    {feature.description}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`${feature.label} нэмэх`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
                  disabled={saving || refreshing || needsRefresh || !data}
                  onClick={() => {
                    if (!data) return;
                    addDialogRef.current?.close();
                    setAddServicesOpen(false);
                    setChange({
                      feature,
                      enabled: true,
                      expectedRevision: data.revision,
                    });
                  }}
                >
                  <Plus size={14} /> Нэмэх
                </button>
              </li>
            ))}
          </ul>
          {matchingAvailableFeatures.length === 0 && (
            <p className="px-5 py-10 text-center text-sm text-slate-500">
              {addSearch
                ? "Хайлтанд тохирох үйлчилгээ алга."
                : "Бүх нэмэх боломжтой үйлчилгээ нээлттэй байна."}
            </p>
          )}
        </dialog>
      )}
      {change && (
        <dialog
          ref={dialogRef}
          aria-labelledby="feature-confirm-title"
          className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border-0 bg-white p-0 shadow-2xl backdrop:bg-slate-950/40"
          onCancel={(event) => {
            if (saving) event.preventDefault();
            else setChange(null);
          }}
        >
          <div className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-slate-500">
                  {data?.organization.name}
                </p>
                <h3
                  id="feature-confirm-title"
                  className="mt-1 text-lg font-semibold text-slate-900"
                >
                  {change.feature.label}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Баталгаажуулалтыг хаах"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                disabled={saving}
                onClick={() => setChange(null)}
              >
                <X size={18} />
              </button>
            </div>
            <p className="mt-4 text-sm text-slate-600">
              {change.feature.description}
            </p>
            <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-slate-50 p-4 text-sm">
              <div>
                <p className="text-xs text-slate-400">Одоогийн тохиргоо</p>
                <strong className="mt-1 block text-slate-700">
                  {change.feature.enabled ? "Нээлттэй" : "Хаалттай"}
                </strong>
              </div>
              <ArrowRight size={17} className="text-slate-400" />
              <div>
                <p className="text-xs text-slate-400">Өөрчлөлтийн дараа</p>
                <strong className="mt-1 block text-indigo-700">
                  {change.enabled ? "Нээлттэй" : "Хаалттай"}
                </strong>
              </div>
            </div>
            {!change.enabled && change.feature.key === "KITCHEN_DISPLAY" && (
              <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
                Гал тогооны дэлгэцийн хандалт хаагдана. Одоогийн захиалгууд
                хадгалагдаж, төлөв нь өөрчлөгдөхгүй. Дахин нээгээд үргэлжлүүлэн
                харж болно.
              </p>
            )}
            {!change.enabled && (
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                <ShieldAlert size={15} className="shrink-0" />
                Энэ боломжийг унтраах нь байгууллагын хэрэглэгчдийн ашиглах
                үйлчилгээнд нөлөөлж болно.
              </p>
            )}
            <p className="mt-3 text-xs text-slate-400">
              Кассын тохиргоо хадгалагдана. Төлбөрийн үр дүнг кассын гүйлгээнээс шалгана.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                className={secondaryClass}
                disabled={saving}
                onClick={() => setChange(null)}
              >
                Болих
              </button>
              <button
                type="button"
                className={primaryClass}
                disabled={saving || needsRefresh}
                onClick={() => void confirmChange()}
              >
                {saving ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={15} />
                )}
                {change.enabled ? "Үйлчилгээг нээх" : "Үйлчилгээг хаах"}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
