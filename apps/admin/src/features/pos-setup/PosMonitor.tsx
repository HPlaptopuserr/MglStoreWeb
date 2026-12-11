"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PartnerOperationsPanel } from "./PartnerOperationsPanel";
import { ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import {
  displayStatus,
  displayTime,
  setupRequest,
  type MonitorList,
  type MonitorAlertGroup,
  type MonitorRow,
} from "./api";

const healthColor: Record<string, string> = {
  HEALTHY: "bg-emerald-50 text-emerald-700",
  ERROR: "bg-rose-50 text-rose-700",
  ATTENTION: "bg-amber-50 text-amber-800",
  OFFLINE: "bg-slate-200 text-slate-800",
};
function Badge({ value }: { value: string }) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${healthColor[value] ?? "bg-slate-100 text-slate-600"}`}
    >
      {displayStatus(value)}
    </span>
  );
}
export function PosMonitor() {
  const [rows, setRows] = useState<MonitorRow[]>([]);
  const [alertGroups, setAlertGroups] = useState<MonitorAlertGroup[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [scopeReady, setScopeReady] = useState(false);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState("");
  const [health, setHealth] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<MonitorRow | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [lastLoaded, setLastLoaded] = useState<string | null>(null);
  useEffect(() => {
    setOrganizationId(
      new URLSearchParams(window.location.search).get("organizationId") ?? "",
    );
    setScopeReady(true);
  }, []);
  const load = useCallback(
    async (cursor?: string) => {
      const query = new URLSearchParams();
      if (organizationId) query.set("organizationId", organizationId);
      if (mode) query.set("mode", mode);
      if (health) query.set("status", health);
      if (cursor) query.set("cursor", cursor);
      const data = await setupRequest<MonitorList>(
        `/admin/pos-monitor/registers?${query}`,
      );
      setRows((current) => (cursor ? [...current, ...data.rows] : data.rows));
      setAlertGroups((current) =>
        cursor
          ? [...current, ...(data.alertGroups ?? [])]
          : (data.alertGroups ?? []),
      );
      setNextCursor(data.nextCursor ?? null);
      setLastLoaded(new Date().toISOString());
    },
    [organizationId, mode, health],
  );
  useEffect(() => {
    if (!scopeReady) return;
    let active = true;
    setLoading(true);
    setError("");
    void load()
      .catch((cause: unknown) => {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : "Мэдээлэл ачаалж чадсангүй",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const timer = window.setInterval(() => {
      void load().catch(() => {
        if (active)
          setError(
            "Шинэ төлөв авах боломжгүй. Доорх мэдээлэл сүүлд шинэчилсэн үеийнх байна.",
          );
      });
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [load, scopeReady]);
  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetail(null);
    void setupRequest<{ row: MonitorRow }>(
      `/admin/pos-monitor/registers/${encodeURIComponent(selected)}`,
    )
      .then((data) => {
        if (active) setDetail(data.row);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : "Дэлгэрэнгүйг ачаалж чадсангүй",
          );
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selected, lastLoaded]);
  async function refresh(cursor?: string) {
    setRefreshing(true);
    setError("");
    try {
      await load(cursor);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error ? cause.message : "Мэдээлэл ачаалж чадсангүй",
      );
    } finally {
      setRefreshing(false);
    }
  }
  const filtered = rows.filter((row) =>
    `${row.organizationName} ${row.branchName ?? ""} ${row.registerName}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase()),
  );
  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href={
              organizationId
                ? `/partners/${encodeURIComponent(organizationId)}`
                : "/partners"
            }
            className="inline-flex items-center gap-1 text-sm text-slate-500"
          >
            <ArrowLeft size={15} />
            Түншүүд
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">
            {organizationId
              ? "Касс ба үйлчилгээний хяналт"
              : "Кассуудын хяналт"}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Тохиргооны явц, төхөөрөмжийн сүүлийн төлөв, үйлчилгээний алдаа
          </p>
        </div>
        <button
          disabled={refreshing}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm disabled:opacity-50"
          onClick={() => void refresh()}
        >
          <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          Шинэчлэх
        </button>
      </header>
      {organizationId && (
        <>
          <PartnerOperationsPanel
            key={organizationId}
            organizationId={organizationId}
          />
          <div className="border-t border-slate-200 pt-5">
            <h2 className="text-lg font-semibold text-slate-900">
              Кассын төхөөрөмжүүд
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Төхөөрөмж бүрийн тохиргоо, сүүлийн мэдээлэл болон асуудал.
            </p>
          </div>
        </>
      )}
      <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span>Байгууллага, салбар, кассын нэр</span>
          <input
            className="w-full rounded-xl border border-slate-300 px-3 py-2"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Нэрээр хайх"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span>Үйл ажиллагаа</span>
          <select
            className="w-full rounded-xl border border-slate-300 px-3 py-2"
            value={mode}
            onChange={(event) => setMode(event.target.value)}
          >
            <option value="">Бүгд</option>
            <option value="RETAIL">Дэлгүүр</option>
            <option value="RESTAURANT">Ресторан</option>
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Төхөөрөмжийн төлөв</span>
          <select
            className="w-full rounded-xl border border-slate-300 px-3 py-2"
            value={health}
            onChange={(event) => setHealth(event.target.value)}
          >
            <option value="">Бүгд</option>
            {[
              "HEALTHY",
              "ATTENTION",
              "ERROR",
              "OFFLINE",
              "UNKNOWN",
              "NOT_CONFIGURED",
            ].map((value) => (
              <option key={value} value={value}>
                {displayStatus(value)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
        </p>
      )}
      <p className="text-xs text-slate-500">
        Сүүлд шинэчилсэн: {displayTime(lastLoaded)} · 30 секунд тутам шинэчилнэ.
        Холболт тасарвал хуучин мэдээллийг одоогийн баталгаа гэж үзэхгүй.
      </p>
      {alertGroups.length > 0 && (
        <aside
          aria-label="Салбарын холболтын анхааруулга"
          className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <h2 className="font-semibold">Салбарын холболтыг шалгах</h2>
          {alertGroups.map((group) => (
            <p key={`${group.code}:${group.registerIds.join(",")}`}>
              {group.branchName}: {group.count} кассын төхөөрөмжөөс 5 минутаас
              удаан мэдээлэл ирээгүй. Салбарын интернет болон төхөөрөмжүүдийн
              асаалт, холболтыг шалгана уу.
            </p>
          ))}
        </aside>
      )}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[850px] text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              {[
                "Байгууллага / салбар",
                "Касс",
                "Тохиргоо",
                "Төхөөрөмж",
                "Сүүлд мэдээлэл ирсэн",
                "Асуудал",
                "Үйлдэл",
              ].map((title) => (
                <th key={title} scope="col" className="px-4 py-3 font-medium">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="p-8">
                  <span
                    role="status"
                    className="inline-flex items-center gap-2"
                  >
                    <Loader2 size={16} className="animate-spin" />
                    Ачаалж байна…
                  </span>
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-slate-500">
                  {search || mode || health
                    ? "Шүүлтэд тохирох касс олдсонгүй."
                    : "Бүртгэлтэй касс байхгүй байна. Түншийн profile-оос касс холбож эхэлнэ."}
                </td>
              </tr>
            ) : (
              filtered.map((row) => (
                <tr key={row.registerId} className="border-t border-slate-100">
                  <td className="px-4 py-4">
                    <Link
                      href={`/partners/${encodeURIComponent(row.organizationId)}`}
                      className="font-medium text-indigo-700"
                    >
                      {row.organizationName}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {row.branchName ?? "Салбаргүй"}
                    </p>
                  </td>
                  <td className="px-4 py-4">
                    <strong>{row.registerName}</strong>
                    <p className="text-xs text-slate-500">
                      {row.mode === "RESTAURANT" ? "Ресторан" : "Дэлгүүр"}
                    </p>
                  </td>
                  <td className="px-4 py-4">
                    <Badge value={row.setupStatus ?? "NOT_CONFIGURED"} />
                  </td>
                  <td className="px-4 py-4">
                    <Badge value={row.health} />
                  </td>
                  <td className="px-4 py-4 text-xs">
                    {displayTime(row.lastSeenAt)}
                    <p className="text-slate-500">
                      {row.softwareVersion ?? "Хувилбар тодорхойгүй"}
                    </p>
                  </td>
                  <td className="px-4 py-4">
                    {row.issues.filter((issue) => issue.status === "OPEN")
                      .length || "—"}
                  </td>
                  <td className="px-4 py-4">
                    <button
                      className="text-indigo-600 underline"
                      onClick={() => setSelected(row.registerId)}
                    >
                      Дэлгэрэнгүй
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {nextCursor && (
        <button
          disabled={refreshing}
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm"
          onClick={() => void refresh(nextCursor)}
        >
          Цааш ачаалах
        </button>
      )}
      {selected && (
        <section
          aria-label="Кассын дэлгэрэнгүй"
          className="space-y-4 rounded-2xl border border-indigo-200 bg-white p-5"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">
              {detail?.registerName ?? "Кассын дэлгэрэнгүй"}
            </h2>
            <button
              className="text-sm text-slate-500 underline"
              onClick={() => setSelected(null)}
            >
              Хаах
            </button>
          </div>
          {detailLoading ? (
            <p role="status">Дэлгэрэнгүй ачаалж байна…</p>
          ) : (
            detail && (
              <>
                <div className="flex flex-wrap gap-3">
                  <Badge value={detail.health} />
                  <span className="text-sm">
                    Тохиргоо: {displayStatus(detail.setupStatus)}
                  </span>
                  <Link
                    className="text-sm text-indigo-600 underline"
                    href={`/partners/${encodeURIComponent(detail.organizationId)}/pos-setup`}
                  >
                    Тохиргоо удирдах
                  </Link>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {detail.services.map((service) => (
                    <div
                      key={service.service}
                      className="space-y-2 rounded-xl border border-slate-200 p-3"
                    >
                      <h3 className="text-sm font-semibold">
                        {service.service}
                      </h3>
                      <Badge value={service.health} />
                      <p className="text-xs text-slate-500">
                        Ажигласан: {displayTime(service.observedAt)}
                      </p>
                      {service.issueCode && (
                        <p className="text-xs text-rose-700">
                          {service.issueCode}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
                <h3 className="text-sm font-semibold">Асуудлын түүх</h3>
                {detail.issues.length ? (
                  <ul className="divide-y divide-slate-100">
                    {detail.issues.map((issue) => (
                      <li key={issue.id} className="py-3 text-sm">
                        <strong>{issue.code}</strong> · {issue.severity} ·{" "}
                        {issue.status === "RESOLVED"
                          ? "Шийдэгдсэн"
                          : "Нээлттэй"}
                        <p className="text-xs text-slate-500">
                          {displayTime(issue.lastSeenAt)}
                        </p>
                        {issue.nextAction && (
                          <p className="mt-1">{issue.nextAction}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-500">
                    Бүртгэгдсэн асуудал байхгүй. Энэ нь мэдээлэл ирээгүй
                    үйлчилгээ хэвийн гэсэн баталгаа болохгүй.
                  </p>
                )}
              </>
            )
          )}
        </section>
      )}
    </main>
  );
}
