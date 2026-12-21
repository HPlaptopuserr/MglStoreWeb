"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  MapPin,
  CheckCircle2,
  FileText,
  Loader2,
  Globe,
  Crown,
  Plus,
  ChevronRight,
  ShieldCheck,
  LayoutDashboard,
  Monitor,
  Users,
  Package,
  Settings2,
} from "lucide-react";
import { API, adminFetch } from "@/lib/api";
import { PartnerFinancePanel } from "./PartnerFinancePanel";
import { MonthlyFinancePanel } from "./MonthlyFinancePanel";
import { useAdminAuth } from "@/lib/admin-auth";
import { PartnerOperationsPanel } from "@/features/pos-setup/PartnerOperationsPanel";
import { PartnerContentManager } from "./PartnerContentManager";
import { MerchantDiagnosticsPanel } from "@/components/organisms/partners/merchant-diagnostics/MerchantDiagnosticsPanel";
import { VendorLoginAccountsCard } from "@/components/organisms/partners/VendorLoginAccountsCard";

import type { PartnerProfile, TabKey } from "./partner-content.shared";
import type { VendorLoginMember } from "@/components/organisms/partners/vendor-login-types";
type Section =
  | "overview"
  | "content"
  | "payments"
  | "branches"
  | "access"
  | "management";
type PartnerDetails = PartnerProfile & {
  slug: string;
  status: string;
  type: string;
  taxId: string;
  createdAt: string;
  isInvestor: boolean;
  investmentAmount: string | number | null;
  subdomainEnabled: boolean;
  planType: string | null;
  planActivatedAt: string | null;
  planExpiresAt: string | null;
  trialUsed: boolean;
  members: VendorLoginMember[];
  stats: { users: number; products: number; branches: number; orders: number };
};
const sections = [
  { key: "overview", label: "Тойм", icon: LayoutDashboard },
  { key: "content", label: "Вэб контент", icon: Globe },
  { key: "payments", label: "Касс ба төлбөр", icon: Monitor },
  { key: "branches", label: "Салбар", icon: MapPin },
  { key: "access", label: "Ажилчид ба эрх", icon: Users },
  { key: "management", label: "Багц ба санхүү", icon: Settings2 },
] as const;
function ProfileSectionDeepLink({
  onSelect,
}: {
  onSelect: (section: Section, addUser: boolean) => void;
}) {
  const search = useSearchParams();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    const query = search.toString();
    if (handled.current === query) return;
    handled.current = query;
    // Preserve links from the former monitoring tab.
    const requestedSection =
      search.get("section") === "operations"
        ? "payments"
        : search.get("section");
    const requested = sections.find((item) => item.key === requestedSection);
    if (requested)
      onSelect(
        requested.key,
        requested.key === "access" && search.get("action") === "add-user",
      );
  }, [search, onSelect]);
  return null;
}

export default function PartnerDetailsPage() {
  const { isFullAdmin, user } = useAdminAuth();
  const params = useParams();
  const router = useRouter();
  const [partner, setPartner] = useState<PartnerDetails | null>(null);
  const [section, setSection] = useState<Section>("overview");
  const [initialGrantOpen, setInitialGrantOpen] = useState(false);
  const [merchantDetailsOpen, setMerchantDetailsOpen] = useState(false);
  const [contentInitialTab, setContentInitialTab] = useState<TabKey>("profile");
  const [sectionDirty, setSectionDirty] = useState(false);
  const [loadError, setLoadError] = useState("");
  const changeSection = (next: Section, contentTab: TabKey = "profile") => {
    if (section === next) return;
    if (
      sectionDirty &&
      !window.confirm("Хадгалаагүй өөрчлөлтөө орхиод өөр хэсэг рүү шилжих үү?")
    )
      return;
    setSectionDirty(false);
    if (next === "content") setContentInitialTab(contentTab);
    setSection(next);
    const url = new URL(window.location.href);
    url.searchParams.set("section", next);
    url.searchParams.delete("action");
    window.history.replaceState(
      null,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  };
  const [isLoading, setIsLoading] = useState(true);
  const [branches, setBranches] = useState<
    { id: string; name: string; address: string }[]
  >([]);
  const [branchForm, setBranchForm] = useState({ name: "", address: "" });
  const [branchSaving, setBranchSaving] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);
  const [showBranchForm, setShowBranchForm] = useState(false);

  useEffect(() => {
    const fetchPartner = async () => {
      try {
        const res = await adminFetch(`${API}/partners/${params.id}`, {
          cache: "no-store",
        });

        if (!res.ok) {
          throw new Error("Failed to fetch partner");
        }

        const data = await res.json();
        setPartner(data);
        fetchBranches(data.id);
      } catch (error) {
        console.error("Failed to fetch partner:", error);
        setLoadError(
          "Байгууллагын мэдээллийг ачаалж чадсангүй. Дахин оролдоно уу.",
        );
      } finally {
        setIsLoading(false);
      }
    };

    if (params?.id) {
      fetchPartner();
    }
  }, [params?.id]);

  useEffect(() => {
    if (section === "access" && partner && initialGrantOpen) {
      setInitialGrantOpen(false);
      const url = new URL(window.location.href);
      url.searchParams.delete("action");
      window.history.replaceState(
        null,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    }
  }, [section, partner, initialGrantOpen]);

  const fetchBranches = async (orgId: string) => {
    try {
      const res = await adminFetch(
        `${API}/admin/branches?organizationId=${orgId}`,
      );
      if (res.ok) setBranches(await res.json());
    } catch {}
  };

  const handleAddBranch = async () => {
    if (!partner || !branchForm.name.trim() || !branchForm.address.trim()) {
      setBranchError("Нэр болон хаяг шаардлагатай");
      return;
    }
    setBranchSaving(true);
    setBranchError(null);
    try {
      const res = await adminFetch(`${API}/partners/${partner.id}/branches`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: branchForm.name.trim(),
          address: branchForm.address.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBranchError(data.message || "Алдаа гарлаа");
        return;
      }
      setBranches((prev) => [...prev, data]);
      setPartner((prev) =>
        prev
          ? {
              ...prev,
              stats: {
                ...prev.stats,
                branches: (prev.stats?.branches ?? 0) + 1,
              },
            }
          : prev,
      );
      setBranchForm({ name: "", address: "" });
      setShowBranchForm(false);
    } catch {
      setBranchError("Сүлжээний алдаа гарлаа");
    } finally {
      setBranchSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#f8f9fa] flex items-center justify-center px-4">
        <div className="h-8 w-8 rounded-full border-4 border-indigo-500 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!partner) {
    return (
      <div className="min-h-screen bg-[#f8f9fa] px-4 py-10 sm:p-8 flex flex-col items-center justify-center text-center">
        <Building2 className="w-14 h-14 sm:w-16 sm:h-16 text-slate-300 mb-4" />
        <h2 className="text-xl sm:text-2xl font-bold text-slate-800 mb-2">
          {loadError ? "Мэдээлэл ачаалж чадсангүй" : "Түнш олдсонгүй"}
        </h2>
        <p className="text-sm sm:text-base text-slate-500 mb-6 max-w-md">
          {loadError ||
            "Таны хайсан түншийн мэдээлэл олдсонгүй эсвэл устгагдсан байна."}
        </p>
        <button
          onClick={() => router.back()}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-medium hover:bg-indigo-700 transition-colors"
        >
          <ArrowLeft size={18} />
          Буцах
        </button>
      </div>
    );
  }

  const stats = partner?.stats ?? {
    users: 0,
    products: 0,
    branches: 0,
    orders: 0,
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-5 text-slate-800 sm:px-6 lg:px-8">
      <Suspense fallback={null}>
        <ProfileSectionDeepLink
          onSelect={(next, addUser) => {
            if (
              next !== section &&
              sectionDirty &&
              !window.confirm(
                "Хадгалаагүй өөрчлөлтөө орхиод өөр хэсэг рүү шилжих үү?",
              )
            )
              return;
            setSectionDirty(false);
            setSection(next);
            if (addUser) setInitialGrantOpen(true);
          }}
        />
      </Suspense>
      <div className="mx-auto max-w-7xl space-y-5">
        <nav
          aria-label="Байршил"
          className="flex items-center gap-2 text-sm text-slate-500"
        >
          <Link
            href="/partners"
            onClick={(event) => {
              if (
                sectionDirty &&
                !window.confirm("Хадгалаагүй өөрчлөлтөө орхиод буцах уу?")
              )
                event.preventDefault();
            }}
            className="inline-flex items-center gap-1.5 hover:text-indigo-600"
          >
            <ArrowLeft size={15} />
            Түншүүд
          </Link>
          <ChevronRight size={13} />
          <span className="truncate text-slate-800">{partner.name}</span>
        </nav>
        <header className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="flex min-w-0 items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-100 bg-indigo-50 text-indigo-600">
                {partner.logoUrl ? (
                  <img
                    src={partner.logoUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Building2 size={26} />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
                    {partner.name}
                  </h1>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${partner.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                  >
                    {partner.status === "ACTIVE" ? "Идэвхтэй" : "Идэвхгүй"}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  @{partner.slug}{" "}
                  <span className="mx-1.5 text-slate-300">·</span>{" "}
                  {partner.type === "SUPPLIER"
                    ? "Нийлүүлэгч"
                    : partner.type === "VENDOR"
                      ? "Дэлгүүр"
                      : partner.type}
                </p>
              </div>
            </div>
            <Link
              href={`/partners/${encodeURIComponent(partner.id)}/pos-setup`}
              onClick={(event) => {
                if (
                  sectionDirty &&
                  !window.confirm(
                    "Хадгалаагүй өөрчлөлтөө орхиод касс руу шилжих үү?",
                  )
                )
                  event.preventDefault();
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
            >
              <Monitor size={16} />
              Касс холбох / удирдах
              <ChevronRight size={15} />
            </Link>
          </div>
          <dl className="mt-5 flex flex-wrap gap-x-7 gap-y-2 border-t border-slate-100 pt-4 text-xs">
            <div className="flex gap-2">
              <dt className="text-slate-500">Регистр</dt>
              <dd className="font-medium text-slate-700">
                {partner.taxId || "Оруулаагүй"}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-slate-500">Бүртгэсэн</dt>
              <dd className="font-medium text-slate-700">
                {partner.createdAt
                  ? new Date(partner.createdAt).toLocaleDateString("mn-MN")
                  : "—"}
              </dd>
            </div>
          </dl>
        </header>
        <nav
          aria-label="Байгууллагын хэсгүүд"
          className="sticky top-0 z-20 -mx-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm"
        >
          <div className="flex min-w-max gap-1">
            {sections.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => changeSection(key)}
                aria-pressed={section === key}
                aria-controls="partner-section"
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 ${section === key ? "bg-indigo-50 text-indigo-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"}`}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>
        </nav>
        <section
          id="partner-section"
          aria-label={sections.find((item) => item.key === section)?.label}
          className="space-y-5"
        >
          {section === "overview" && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  {
                    label: "Хэрэглэгч",
                    value: stats.users,
                    icon: Users,
                    target: "access" as const,
                  },
                  {
                    label: "Бүтээгдэхүүн",
                    value: stats.products,
                    icon: Package,
                    target: "content" as const,
                  },
                  {
                    label: "Салбар",
                    value: stats.branches,
                    icon: MapPin,
                    target: "branches" as const,
                  },
                  {
                    label: "Захиалга",
                    value: stats.orders,
                    icon: FileText,
                    target: "overview" as const,
                  },
                ].map(({ label, value, icon: Icon, target }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() =>
                      changeSection(
                        target,
                        target === "content" ? "products" : "profile",
                      )
                    }
                    disabled={target === "overview"}
                    className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left hover:border-indigo-200 focus-visible:outline-2 focus-visible:outline-indigo-600"
                  >
                    <Icon size={19} className="text-slate-400" />
                    <span>
                      <span className="block text-2xl font-semibold tabular-nums text-slate-900">
                        {value ?? 0}
                      </span>
                      <span className="text-xs text-slate-500">{label}</span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
                  <div className="mb-6 flex items-center justify-between">
                    <h2 className="font-semibold text-slate-900">
                      Үндсэн мэдээлэл
                    </h2>
                    <button
                      type="button"
                      onClick={() => changeSection("content")}
                      className="text-sm font-medium text-indigo-600 hover:underline"
                    >
                      Профайл харах →
                    </button>
                  </div>
                  <dl className="grid gap-6 sm:grid-cols-2">
                    {[
                      { label: "Утас", value: partner.phone },
                      { label: "И-мэйл", value: partner.email },
                      { label: "Хаяг", value: partner.address },
                      {
                        label: "Вэбсайт",
                        value: partner.subdomainEnabled
                          ? `${partner.slug}.mglstore.mn`
                          : "Идэвхгүй",
                      },
                    ].map(({ label, value }) => (
                      <div key={label}>
                        <dt className="text-xs font-medium text-slate-500">
                          {label}
                        </dt>
                        <dd className="mt-2 break-words text-sm font-medium text-slate-800">
                          {value || "Оруулаагүй"}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-6 border-t border-slate-100 pt-4 text-sm leading-6 text-slate-500">
                    {partner.shortDescription ||
                      "Байгууллагын танилцуулга оруулаагүй."}
                  </p>
                </section>
                <section className="rounded-2xl border border-slate-200 bg-white p-5">
                  <h2 className="font-semibold text-slate-900">
                    Ажлын хэсгүүд
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Хэрэгтэй хэсгээ сонгож удирдана.
                  </p>
                  <div className="mt-4 divide-y divide-slate-100">
                    {[
                      {
                        label: "Касс, төлбөрийн холболт",
                        description: "Тохиргоо, bridge, QR, оношилгоо",
                        target: "payments" as const,
                        icon: Monitor,
                      },
                      {
                        label: "Хэрэглэгч ба нэвтрэх эрх",
                        description: `${stats.users ?? 0} хэрэглэгч · эрхийн удирдлага`,
                        target: "access" as const,
                        icon: ShieldCheck,
                      },
                      {
                        label: "Багц ба үйлчилгээ",
                        description: partner.planType || "Идэвхтэй багцгүй",
                        target: "management" as const,
                        icon: Crown,
                      },
                    ].map(({ label, description, target, icon: Icon }) => (
                      <button
                        key={target}
                        onClick={() => changeSection(target)}
                        className="flex w-full items-center gap-3 py-4 text-left hover:text-indigo-600"
                      >
                        <Icon size={18} className="shrink-0 text-slate-400" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">
                            {label}
                          </span>
                          <span className="mt-0.5 block text-xs text-slate-500">
                            {description}
                          </span>
                        </span>
                        <ChevronRight size={15} className="text-slate-400" />
                      </button>
                    ))}
                  </div>
                </section>
              </div>
            </>
          )}
          {section === "content" && (
            <PartnerContentManager
              initialTab={contentInitialTab}
              partner={partner}
              onDirtyChange={setSectionDirty}
              onPartnerUpdated={(next) =>
                setPartner((prev) =>
                  prev
                    ? {
                        ...prev,
                        ...next,
                        slug: next.slug ?? prev.slug,
                        stats: {
                          ...prev.stats,
                          products: next.stats?.products ?? prev.stats.products,
                        },
                        members: prev.members,
                      }
                    : prev,
                )
              }
            />
          )}
          {section === "payments" && (
            <>
              <details
                open={merchantDetailsOpen}
                onToggle={(event) =>
                  setMerchantDetailsOpen(event.currentTarget.open)
                }
                className="rounded-2xl border border-slate-200 bg-white"
              >
                <summary className="cursor-pointer rounded-2xl px-5 py-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600">
                  Төлбөрийн данс ба холболтын мэдээлэл
                  <span className="ml-2 text-xs font-normal text-slate-400">
                    Касс / Вэб · Дэлгэрэнгүй
                  </span>
                </summary>
                {merchantDetailsOpen && (
                  <div className="border-t border-slate-100 p-3 sm:p-4">
                    <MerchantDiagnosticsPanel
                      key={partner.id}
                      organizationId={partner.id}
                    />
                  </div>
                )}
              </details>
              <PartnerOperationsPanel
                key={partner.id}
                organizationId={partner.id}
              />
            </>
          )}
          {section === "branches" && (
            <div className="max-w-4xl">
              {" "}
              {/* Branches */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <MapPin size={15} className="text-emerald-500" /> Салбарууд
                  </h3>
                  <button
                    onClick={() => {
                      setShowBranchForm((v) => !v);
                      setBranchError(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-semibold rounded-lg transition-colors"
                  >
                    <Plus size={11} /> Нэмэх
                  </button>
                </div>
                {showBranchForm && (
                  <div className="mb-3 p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    {branchError && (
                      <p className="text-xs text-red-600">{branchError}</p>
                    )}
                    <input
                      type="text"
                      placeholder="Салбарын нэр *"
                      value={branchForm.name}
                      onChange={(e) =>
                        setBranchForm((f) => ({ ...f, name: e.target.value }))
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                    />
                    <input
                      type="text"
                      placeholder="Хаяг *"
                      value={branchForm.address}
                      onChange={(e) =>
                        setBranchForm((f) => ({
                          ...f,
                          address: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={handleAddBranch}
                        disabled={branchSaving}
                        className="flex-1 flex items-center justify-center gap-1 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
                      >
                        {branchSaving ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Plus size={12} />
                        )}{" "}
                        Хадгалах
                      </button>
                      <button
                        onClick={() => {
                          setShowBranchForm(false);
                          setBranchForm({ name: "", address: "" });
                          setBranchError(null);
                        }}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs rounded-lg transition-colors"
                      >
                        Болих
                      </button>
                    </div>
                  </div>
                )}
                {branches.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-3">
                    Салбар бүртгэгдээгүй байна
                  </p>
                ) : (
                  <div className="space-y-2">
                    {branches.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-start gap-2 p-2.5 bg-slate-50 border border-slate-100 rounded-xl"
                      >
                        <MapPin
                          size={13}
                          className="text-emerald-500 mt-0.5 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-800">
                            {b.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {b.address}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {section === "access" && (
            <>
              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                  <ShieldCheck size={18} className="text-indigo-500" />
                  Ажилчид ба нэвтрэх эрх
                </h2>
                <p className="mt-2 text-sm text-slate-500">
                  «Удирдах» товчоор ажилтны албан тушаалыг сонгоно. Ерөнхий захирал
                  болон CEO нь MGL Business апп дээр энэ байгууллагын санхүүгийн тайланг харна.
                </p>
              </div>
              <VendorLoginAccountsCard
                partner={partner}
                initialGrantOpen={initialGrantOpen}
                onMembersUpdated={(members) =>
                  setPartner((prev) =>
                    prev
                      ? {
                          ...prev,
                          members,
                          stats: { ...prev.stats, users: members.length },
                        }
                      : prev,
                  )
                }
              />
            </>
          )}
          {section === "management" && (
            <PartnerFinancePanel
              key={partner.id}
              partner={partner}
              onUpdated={(fields) =>
                setPartner((current) =>
                  current ? { ...current, ...fields } : current,
                )
              }
            />
          )}
          {section === "management" && (isFullAdmin || user?.role === "FINANCE_ADMIN") && (
            <MonthlyFinancePanel key={partner.id} organizationId={partner.id} dirty={sectionDirty} onDirtyChange={setSectionDirty} />
          )}
        </section>
      </div>
    </div>
  );
}
