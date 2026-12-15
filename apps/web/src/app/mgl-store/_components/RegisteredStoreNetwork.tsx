"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  MapPin,
  Navigation,
  Search,
  Store,
  X,
} from "lucide-react";
import { StoreNetworkMap } from "./StoreNetworkMap";
import {
  groupStoreLocations,
  hasMongoliaCoordinates,
  type RegisteredStoreBranch,
  type StoreLocationGroup,
} from "./registered-stores";

// The public store network uses production data in local previews as well.
const STORE_NETWORK_API =
  process.env.NEXT_PUBLIC_STORE_NETWORK_API_URL?.replace(/\/$/, "") ||
  "https://mgl-api.onrender.com/api";

const StoreStreetMap = dynamic(
  () => import("./StoreStreetMap").then((module) => module.StoreStreetMap),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        className="grid h-[320px] place-items-center rounded-2xl bg-blue-50 text-sm text-blue-700 sm:h-[400px]"
      >
        Гудамж, замын зураг ачаалж байна…
      </div>
    ),
  },
);

function SelectedStore({ branch }: { branch: RegisteredStoreBranch }) {
  const hasLocation = hasMongoliaCoordinates(branch);
  return (
    <article
      className="mt-4 rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5"
      aria-label="Сонгосон дэлгүүрийн мэдээлэл"
      aria-live="polite"
    >
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
          <Store aria-hidden className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[10px] font-bold tracking-[0.12em] text-blue-700">
            СОНГОСОН ДЭЛГҮҮР
          </p>
          <h3 className="mt-1 break-words text-base font-black leading-6 text-slate-950">
            {branch.name}
          </h3>
          <p className="mt-0.5 break-words text-xs text-slate-500">
            {branch.organization.name}
          </p>
        </div>
      </div>
      <p className="mt-3 flex items-start gap-2 text-sm leading-6 text-slate-600">
        <MapPin aria-hidden className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
        <span className="break-words">
          {branch.address || "Хаяг бүртгэгдээгүй"}
        </span>
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {branch.profileHref !== null && (
          <Link
            href={
              branch.profileHref ??
              `/organizations/${encodeURIComponent(branch.organization.slug || branch.organization.id)}`
            }
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            Дэлгүүрийн мэдээлэл{" "}
            <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
          </Link>
        )}
        {hasLocation ? (
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${branch.lat},${branch.lng}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <Navigation aria-hidden className="h-3.5 w-3.5" />
            Чиглэл авах
          </a>
        ) : (
          <span className="text-xs text-slate-500">
            Газрын зураг дээрх байршил шинэчлэх шаардлагатай.
          </span>
        )}
      </div>
    </article>
  );
}

export function RegisteredStoreNetwork() {
  const [branches, setBranches] = useState<RegisteredStoreBranch[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [locatedOnly, setLocatedOnly] = useState(false);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [mapView, setMapView] = useState<"street" | "overview">("street");
  const mapPanel = useRef<HTMLDivElement>(null);

  const selectBranch = (id: string) => {
    setActiveId(id);
    setMapView("street");
    if (window.matchMedia("(max-width: 1023px)").matches) {
      mapPanel.current?.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    async function loadBranches() {
      try {
        const request = {
          cache: "no-store",
          signal: controller.signal,
        } as const;
        let response = await fetch(
          `${STORE_NETWORK_API}/forms/ii8jbLVL/stores/map`,
          request,
        );
        // Keep existing public branches available while the registration endpoint deploys.
        if (response.status === 404) {
          response = await fetch(`${STORE_NETWORK_API}/branches/map`, request);
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data: RegisteredStoreBranch[] = await response.json();
        if (!Array.isArray(data)) throw new Error("Invalid branch response");
        if (!controller.signal.aborted) setBranches(data);
      } catch {
        if (!controller.signal.aborted)
          setError("Дэлгүүрийн мэдээллийг татаж чадсангүй.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadBranches();
    return () => controller.abort();
  }, [attempt]);

  const normalizedQuery = query.trim().toLocaleLowerCase("mn");
  const searchedBranches = branches.filter((branch) =>
    `${branch.name} ${branch.organization.name} ${branch.address}`
      .toLocaleLowerCase("mn")
      .includes(normalizedQuery),
  );
  const groups = groupStoreLocations(searchedBranches);
  const selectedGroup = groups.find((group) => group.id === groupId);
  const visibleBranches = searchedBranches.filter(
    (branch) =>
      (!locatedOnly || hasMongoliaCoordinates(branch)) &&
      (!selectedGroup ||
        selectedGroup.branches.some((member) => member.id === branch.id)),
  );
  const activeBranch =
    visibleBranches.find((branch) => branch.id === activeId) ||
    visibleBranches.find(hasMongoliaCoordinates) ||
    visibleBranches[0];
  const locatedCount = branches.filter(hasMongoliaCoordinates).length;

  const selectGroup = (group: StoreLocationGroup) => {
    setGroupId(group.id);
    setLocatedOnly(true);
    selectBranch(group.branches[0].id);
  };

  return (
    <section
      aria-labelledby="store-network-heading"
      className="overflow-hidden rounded-[1.5rem] border border-slate-200 bg-white shadow-[0_24px_70px_-40px_rgba(15,23,42,0.25)] sm:rounded-[2rem]"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-5 py-5 sm:px-7 sm:py-6">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-blue-700">
            MGL STORE · МАНАЙ СҮЛЖЭЭ
          </p>
          <h2
            id="store-network-heading"
            className="mt-1.5 text-xl font-black tracking-tight text-slate-950 sm:text-2xl"
          >
            Дэлгүүрүүдээ нэг дороос
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-slate-500 sm:text-sm">
            Дэлгүүрээ сонгоод яг байршлыг гудамж, замтай газрын зураг дээр
            хараарай.
          </p>
        </div>
        <div className="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3">
          <Store aria-hidden className="h-5 w-5 text-blue-700" />
          <div>
            <p className="text-xl font-black leading-none text-slate-950">
              {loading || error ? "—" : branches.length}
            </p>
            <p className="mt-1 text-[10px] font-semibold text-slate-500">
              бүртгэлтэй дэлгүүр
            </p>
          </div>
        </div>
      </div>
      <div className="grid lg:grid-cols-[1.6fr_1fr]">
        <div
          ref={mapPanel}
          className="min-w-0 scroll-mt-44 bg-slate-50/60 p-4 sm:p-6"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Газрын зургийн харагдац"
              className="flex rounded-xl border border-slate-200 bg-white p-1"
            >
              {(
                [
                  { value: "street", label: "Яг байршил" },
                  { value: "overview", label: "Монголын тойм" },
                ] as const
              ).map((view) => (
                <button
                  key={view.value}
                  type="button"
                  aria-pressed={mapView === view.value}
                  onClick={() => setMapView(view.value)}
                  className={`min-h-10 rounded-lg px-3 text-xs font-bold focus-visible:outline-2 focus-visible:outline-blue-700 ${mapView === view.value ? "bg-blue-700 text-white" : "text-slate-500 hover:bg-slate-50"}`}
                >
                  {view.label}
                </button>
              ))}
            </div>
            {mapView === "street" &&
              activeBranch &&
              hasMongoliaCoordinates(activeBranch) && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${activeBranch.lat},${activeBranch.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg text-xs font-bold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-700"
                >
                  Google Maps дээр нээх{" "}
                  <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
                </a>
              )}
          </div>
          {mapView === "overview" ? (
            <StoreNetworkMap
              branches={searchedBranches}
              activeBranch={activeBranch}
              onSelectGroup={selectGroup}
            />
          ) : activeBranch && hasMongoliaCoordinates(activeBranch) ? (
            <StoreStreetMap
              branches={visibleBranches}
              activeBranch={activeBranch}
              onSelect={selectBranch}
            />
          ) : (
            <div
              role="status"
              className="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500"
            >
              <MapPin aria-hidden className="h-7 w-7 text-slate-300" />
              <p>
                {loading
                  ? "Дэлгүүрийн байршлыг ачаалж байна…"
                  : activeBranch
                    ? "Энэ дэлгүүрийн газрын зураг дээрх байршил бүртгэгдээгүй байна."
                    : "Байршилтай дэлгүүр сонгоно уу."}
              </p>
            </div>
          )}
          {loading ? (
            <div
              role="status"
              className="mt-4 rounded-2xl border border-slate-100 bg-white p-5 text-sm text-slate-500"
            >
              Дэлгүүрүүдийг ачаалж байна…
            </div>
          ) : activeBranch ? (
            <SelectedStore branch={activeBranch} />
          ) : (
            <div className="mt-4 rounded-2xl border border-slate-100 bg-white p-5 text-sm leading-6 text-slate-500">
              {error
                ? "Мэдээллийг дахин ачаалаад дэлгүүрээ сонгоорой."
                : "Дэлгүүр сонгоход дэлгэрэнгүй мэдээлэл энд харагдана."}
            </div>
          )}
        </div>
        <div className="min-w-0 border-t border-slate-100 p-4 sm:p-6 lg:border-l lg:border-t-0">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-sm font-black text-slate-950">
              Дэлгүүрийн жагсаалт
            </h3>
            <span className="text-xs font-medium text-slate-400">
              {visibleBranches.length} дэлгүүр
            </span>
          </div>
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-100">
            <Search aria-hidden className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="sr-only">
              Дэлгүүрийн нэр, байгууллага, хаягаар хайх
            </span>
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setGroupId(null);
              }}
              placeholder="Нэр, байршлаар хайх…"
              className="min-h-11 w-full min-w-0 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
            />
          </label>
          <div
            className="mt-3 flex gap-1 rounded-xl bg-slate-100 p-1"
            role="group"
            aria-label="Дэлгүүрийн шүүлтүүр"
          >
            <button
              type="button"
              aria-pressed={!locatedOnly}
              onClick={() => {
                setLocatedOnly(false);
                setGroupId(null);
              }}
              className={`min-h-9 flex-1 rounded-lg px-2 text-xs font-bold focus-visible:outline-2 focus-visible:outline-blue-700 ${!locatedOnly ? "bg-white text-blue-700 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
            >
              Бүгд · {branches.length}
            </button>
            <button
              type="button"
              aria-pressed={locatedOnly}
              onClick={() => {
                setLocatedOnly(true);
                setGroupId(null);
              }}
              className={`min-h-9 flex-1 rounded-lg px-2 text-xs font-bold focus-visible:outline-2 focus-visible:outline-blue-700 ${locatedOnly ? "bg-white text-blue-700 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
            >
              Байршилтай · {locatedCount}
            </button>
          </div>
          {selectedGroup && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-700">
              <span>
                Сонгосон байршил · {selectedGroup.branches.length} дэлгүүр
              </span>
              <button
                type="button"
                aria-label="Байршлын шүүлтүүр арилгах"
                onClick={() => setGroupId(null)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded focus-visible:outline-2 focus-visible:outline-blue-700"
              >
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <div
            className="mt-3 max-h-[380px] space-y-1 overflow-y-auto overscroll-contain pr-1"
            aria-label="Бүртгэлтэй дэлгүүрийн жагсаалт"
            tabIndex={0}
          >
            {loading ? (
              <p
                role="status"
                className="py-8 text-center text-sm text-slate-500"
              >
                Дэлгүүрүүдийг ачаалж байна…
              </p>
            ) : error ? (
              <div
                role="alert"
                className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"
              >
                <p>{error}</p>
                <button
                  type="button"
                  className="mt-2 min-h-10 rounded-lg px-2 font-bold underline focus-visible:outline-2"
                  onClick={() => {
                    setLoading(true);
                    setError(null);
                    setAttempt((value) => value + 1);
                  }}
                >
                  Дахин оролдох
                </button>
              </div>
            ) : visibleBranches.length === 0 ? (
              <div role="status" className="py-8 text-center">
                <Search
                  aria-hidden
                  className="mx-auto h-6 w-6 text-slate-300"
                />
                <p className="mt-3 text-sm text-slate-500">
                  {branches.length
                    ? normalizedQuery
                      ? "Хайлтад тохирох дэлгүүр олдсонгүй."
                      : "Байршил бүртгэгдсэн дэлгүүр алга."
                    : "Одоогоор бүртгэлтэй дэлгүүр алга."}
                </p>
              </div>
            ) : (
              visibleBranches.map((branch) => {
                const selected = branch.id === activeBranch?.id;
                return (
                  <button
                    key={branch.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => selectBranch(branch.id)}
                    className={`flex min-h-[76px] w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700 ${selected ? "border-blue-200 bg-blue-50/80" : "border-transparent hover:bg-slate-50"}`}
                  >
                    <span
                      className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${selected ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-400"}`}
                    >
                      {selected ? (
                        <Check aria-hidden className="h-4 w-4" />
                      ) : (
                        <Store aria-hidden className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-bold leading-5 text-slate-900">
                        {branch.name}
                      </span>
                      <span className="mt-1 block truncate text-xs text-slate-500">
                        {branch.address || branch.organization.name}
                      </span>
                    </span>
                    <ArrowRight
                      aria-hidden
                      className={`h-3.5 w-3.5 shrink-0 ${selected ? "text-blue-700" : "text-slate-300"}`}
                    />
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-4 sm:px-7">
        <p className="text-xs leading-5 text-slate-500">
          Дэлгүүрийн эзэмшигч бол байршлаа өөрөө шинэчлээрэй.
        </p>
        <Link
          href="/forms/ii8jbLVL/location"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 text-xs font-bold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <MapPin aria-hidden className="h-3.5 w-3.5" />
          Дэлгүүрийн байршлаа нэмэх{" "}
          <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
        </Link>
      </div>
    </section>
  );
}
