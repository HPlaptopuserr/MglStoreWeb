"use client";

import { PreparedProductsPanel } from "./PreparedProductsPanel";
import { ProductRecipeEditor } from "@/features/recipes/ProductRecipeEditor";
import {
  SupplyCategoryFilter,
  supplyFilterLabels,
} from "./SupplyCategoryFilter";
import { SupplyDialog } from "./SupplyDialog";
import { SupplyRegisterDialog } from "./SupplyRegisterDialog";
import { SupplyReceipts } from "./SupplyReceipts";
import { SupplyOverviewChart } from "./SupplyOverviewChart";
import { SupplyPosReport } from "./SupplyPosReport";
import { NewSupplyMaterialDialog } from "./NewSupplyMaterialDialog";
import {
  lockedRecipeMaterialIds,
  type SupplyProductChoice,
} from "./supply-recipes";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import {
  BarChart3,
  ChevronDown,
  CircleAlert,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  summarizeSupplyMonth,
  analyzePosRecipeConsumption,
  isSupplyMaterialCategory,
  SUPPLY_MATERIAL_CATEGORIES,
  type RecipeSaleSource,
  type SupplyPosBinding,
  SUPPLY_UNITS,
  type SupplyMonthResponse,
  type SupplyUnit,
} from "@mgl/types";
import { useOrg } from "@/components/org/OrgContext";
import { useMenuProductActions } from "@/components/restaurant/MenuProductControls";
import { API, authFetch } from "@/lib/api";
import { readSupplyResponse, supplyMonthEndpoint } from "./supply-api";
import {
  compareSupplyNames,
  inferMaterialCategories,
  matchesSupplyFilter,
  menuSalesForReport,
  productCategory,
  supplyCategoryLabels,
  unitLabels,
  type SupplyFilter,
} from "./supply-categories";
import {
  localBusinessDate,
  parseSupplyDraft,
  toSupplyDraft,
  type MaterialDraft,
  type UsageDraft,
} from "./supply-draft";

import {
  decodeSupplyDraftBackup,
  supplyDraftKey,
  supplyDraftSignature,
} from "./supply-draft-storage";

type ProductChoice = SupplyProductChoice;
type ResponseData = SupplyMonthResponse & {
  products: ProductChoice[];
  archivedRecipes?: ProductChoice[];
};
const sheetField =
  "min-h-10 w-full min-w-0 border border-transparent bg-transparent px-2 py-2 text-sm text-slate-900 outline-none hover:bg-slate-50 focus:border-indigo-500 focus:bg-indigo-50/40 focus:ring-1 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500";
const mobileLabel =
  "block px-2 pt-2 text-left text-xs font-normal text-slate-500 md:hidden";
const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-bold hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";
const primary =
  "min-h-10 rounded-md bg-indigo-600 px-5 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40";
const qty = (value: number | null | undefined) =>
  value == null
    ? "…"
    : new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 6 }).format(
        value,
      );
const money = (value: number | null | undefined) =>
  value == null
    ? "Дутуу мэдээлэл"
    : `${new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 2 }).format(value)} ₮`;

export function MonthlySupplyScreen() {
  const { user } = useOrg();
  const manager =
    user.orgRole === "OWNER" ||
    user.orgRole === "ADMIN" ||
    user.role === "ADMIN" ||
    user.role === "SUPER_ADMIN";
  if (!manager)
    return (
      <p role="alert" className="rounded-xl bg-rose-50 p-5 text-rose-800">
        Зөвхөн байгууллагын эзэмшигч, админ сарын хангамжийг удирдана.
      </p>
    );
  return <MonthlySupplyContent key={user.organizationId} />;
}
function MonthlySupplyContent() {
  const { user } = useOrg();
  const today = localBusinessDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [materials, setMaterials] = useState<MaterialDraft[]>([]);
  const [products, setProducts] = useState<ProductChoice[]>([]);
  const [archivedRecipes, setArchivedRecipes] = useState<ProductChoice[]>([]);
  const [view, setView] = useState<"materials" | "recipes">("materials");
  const [filter, setFilter] = useState<SupplyFilter>("ALL");
  const [popup, setPopup] = useState<"overview" | "pos" | "add" | null>(null);
  const [recipeProduct, setRecipeProduct] = useState<ProductChoice | null>(
    null,
  );
  const [posBindings, setPosBindings] = useState<SupplyPosBinding[]>([]);
  const [posSources, setPosSources] = useState<RecipeSaleSource[]>([]);
  const [uncapturedSaleLines, setUncapturedSaleLines] = useState(0);
  const [posRefreshError, setPosRefreshError] = useState("");
  const [version, setVersion] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState(false);
  const [expandedMaterialId, setExpandedMaterialId] = useState<string | null>(
    null,
  );
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [autoSaving, setAutoSaving] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<MaterialDraft | null>(
    null,
  );
  const [saveError, setSaveError] = useState("");
  const [backupError, setBackupError] = useState("");
  const draftKey = supplyDraftKey(user.id, user.organizationId || "", month);
  const loadedKey = useRef<string | null>(null);
  const inFlight = useRef(false);
  const currentVersion = useRef(0);
  const latestDraft = useRef({ materials, posBindings, draftKey });
  latestDraft.current = { materials, posBindings, draftKey };
  const saveLatest = useRef<(automatic: boolean) => Promise<boolean>>(
    async () => false,
  );
  const menuActions = useMenuProductActions(setProducts, (message, action) => {
    if (action === "remove") setReload((value) => value + 1);
    setRecipeProduct(null);
    setNotice(message);
    setError("");
  });
  const busy = loading || saving || autoSaving || menuActions.pending !== null;
  const defaultDate = today.startsWith(month) ? today : `${month}-01`;
  const productCategories = new Map(
    products.map((product) => [product.id, productCategory(product)]),
  );
  const visibleProducts = products.filter((product) =>
    matchesSupplyFilter(productCategories.get(product.id), filter),
  );
  const inferred = inferMaterialCategories(
    materials,
    products,
    posSources,
    posBindings,
  );
  const materialRows = materials.map((item, index) => ({
    item,
    index,
    // Keep a renamed row in place until the user finishes typing.
    sortName: item.id === editingMaterial?.id ? editingMaterial : item,
    automaticCategory: inferred.get(item.id),
    category: item.category ?? inferred.get(item.id),
  }));
  const visibleRows = materialRows
    .filter((row) => matchesSupplyFilter(row.category, filter))
    .sort((a, b) => compareSupplyNames(a.sortName, b.sortName));
  const categoryFilter = (
    <SupplyCategoryFilter
      categories={
        view === "recipes"
          ? [...productCategories.values()]
          : materialRows.map((row) => row.category)
      }
      value={filter}
      onChange={setFilter}
    />
  );
  const visibleSales = posSources.filter((source) =>
    matchesSupplyFilter(
      productCategories.get(source.productId) ?? productCategory(source),
      filter,
    ),
  );
  const menuSales = menuSalesForReport(visibleSales, visibleProducts);
  const soldCount = menuSales.length;
  const lockedMaterials = useMemo(
    () => lockedRecipeMaterialIds(products, posSources, posBindings),
    [products, posSources, posBindings],
  );
  const parsed = parseSupplyDraft(month, materials, posBindings);
  const analysis = parsed.ok
    ? analyzePosRecipeConsumption(
        parsed.value.materials,
        posBindings,
        posSources,
      )
    : { consumptions: [], issues: [] };
  const summaries = parsed.ok
    ? summarizeSupplyMonth(parsed.value, analysis.consumptions)
    : materials.map(() => null);
  const visibleSummaries = visibleRows.map(({ index }) => summaries[index]);
  const visibleIssues =
    filter !== "ALL" && parsed.ok
      ? analyzePosRecipeConsumption(
          parsed.value.materials,
          posBindings,
          visibleSales,
        ).issues
      : analysis.issues;
  const negativeCount = visibleSummaries.filter(
    (item) => item && item.remainingQuantity < 0,
  ).length;
  const applySavedMonth = (result: SupplyMonthResponse) => {
    setMaterials(toSupplyDraft(result.data.materials));
    setPosBindings(result.data.posBindings ?? []);
    setPosSources(result.posSources);
    setUncapturedSaleLines(result.uncapturedSaleLines);
    currentVersion.current = result.version;
    setVersion(result.version);
    setUpdatedAt(result.updatedAt);
  };
  const resetNegative = async (materialId?: string) => {
    if (busy || dirty || !loaded || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await authFetch(
        `${API}/restaurant/supply-month/reset-negative?${new URLSearchParams({ organizationId: user.organizationId || "", month })}`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedVersion: currentVersion.current,
            ...(materialId ? { materialId } : {}),
          }),
        },
      ).then(readSupplyResponse<SupplyMonthResponse & { resetCount: number }>);
      applySavedMonth(result);
      setNotice(
        result.resetCount
          ? `${result.resetCount} түүхий эдийн сөрөг үлдэгдлийг 0 болголоо. Тохируулга бүртгэгдсэн.`
          : "Тэглэх сөрөг үлдэгдэл алга байна.",
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Сөрөг үлдэгдлийг тэглэж чадсангүй",
      );
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  const totalPurchaseCost = parsed.ok
    ? visibleSummaries.reduce(
        (sum, item) => sum + Math.round((item?.purchaseCost ?? 0) * 100),
        0,
      ) / 100
    : null;
  const totalStockCost =
    parsed.ok && visibleSummaries.every((item) => item?.stockCost !== null)
      ? visibleSummaries.reduce(
          (sum, item) => sum + Math.round((item?.stockCost ?? 0) * 100),
          0,
        ) / 100
      : null;
  const endpoint = supplyMonthEndpoint(user.organizationId || "", month);

  useEffect(() => {
    const controller = new AbortController();
    loadedKey.current = null;
    setLoading(true);
    setLoaded(false);
    setSaveError("");
    setBackupError("");
    setError("");
    setNotice("");
    void authFetch(endpoint, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(readSupplyResponse<ResponseData>)
      .then((data) => {
        if (controller.signal.aborted) return;
        let backup = null;
        try {
          backup = decodeSupplyDraftBackup(
            window.localStorage.getItem(draftKey),
          );
        } catch {
          setBackupError(
            "Браузерт түр хадгалах боломжгүй байна. Хуудсаа хаахаас өмнө серверт хадгална уу.",
          );
        }
        setMaterials(backup?.materials ?? toSupplyDraft(data.data.materials));
        setPosBindings(backup?.posBindings ?? data.data.posBindings ?? []);
        setPosSources(data.posSources ?? []);
        setUncapturedSaleLines(data.uncapturedSaleLines ?? 0);
        setPosRefreshError("");
        currentVersion.current = backup?.version ?? data.version;
        setVersion(currentVersion.current);
        setUpdatedAt(data.updatedAt);
        setProducts(data.products);
        setArchivedRecipes(data.archivedRecipes ?? []);
        setDirty(Boolean(backup));
        setEditing(Boolean(backup));
        if (backup) {
          setView("materials");
          if (backup.version !== data.version)
            setSaveError(
              "Серверийн мэдээлэл өөрчлөгдсөн байна. Түр хадгалсан мэдээлэл хэвээр байгаа тул шалгалгүй дарж хадгалахгүй.",
            );
        }
        loadedKey.current = draftKey;
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error ? cause.message : "Мэдээлэл авч чадсангүй",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [endpoint, reload, draftKey]);

  useEffect(() => {
    if (!loaded || loading || saving || menuActions.pending) return;
    const controller = new AbortController();
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const result = await authFetch(endpoint, {
          cache: "no-store",
          signal: controller.signal,
        }).then(readSupplyResponse<ResponseData>);
        if (!controller.signal.aborted) {
          setPosSources(result.posSources ?? []);
          setUncapturedSaleLines(result.uncapturedSaleLines ?? 0);
          setProducts(result.products);
          setArchivedRecipes(result.archivedRecipes ?? []);
          const savedIds = new Set(
            result.data.materials.map((material) => material.id),
          );
          setMaterials((current) =>
            current.map((material) =>
              savedIds.has(material.id) && !material.identityLocked
                ? { ...material, identityLocked: true }
                : material,
            ),
          );
          setPosRefreshError("");
        }
      } catch {
        if (!controller.signal.aborted)
          setPosRefreshError(
            "POS хэрэглээг шинэчилж чадсангүй. Сүүлийн амжилттай тооцоог харуулж байна.",
          );
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => {
      void refresh();
    }, 15000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [loaded, loading, saving, endpoint, menuActions.pending]);

  const change = (next: MaterialDraft[]) => {
    setMaterials(next);
    setDirty(true);
    setNotice("");
    setSaveError("");
  };
  const addMaterial = (item: MaterialDraft) => {
    const next = [...materials, item];
    const result = parseSupplyDraft(month, next, posBindings);
    if (!result.ok) throw new Error(result.message);
    if (!matchesSupplyFilter(item.category ?? undefined, filter))
      setFilter("ALL");
    change(next);
  };
  const edit = (id: string, patch: Partial<MaterialDraft>) =>
    change(
      materials.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );

  const usage = (item: MaterialDraft, id: string, patch: Partial<UsageDraft>) =>
    edit(item.id, {
      usages: item.usages.map((row) =>
        row.id === id ? { ...row, ...patch } : row,
      ),
    });
  const mayDiscard = () => {
    if (inFlight.current) return false;
    if (
      dirty &&
      !window.confirm(
        "Түр хадгалсан өөрчлөлтөө устгаж, серверийн мэдээллийг авах уу?",
      )
    )
      return false;
    try {
      window.localStorage.removeItem(draftKey);
    } catch {
      /* Keep server controls usable when storage is unavailable. */
    }
    setDirty(false);
    return true;
  };
  const persist = async (automatic: boolean) => {
    if (
      inFlight.current ||
      loading ||
      !loaded ||
      !dirty ||
      loadedKey.current !== draftKey
    )
      return false;
    if (!parsed.ok) {
      if (!automatic) setSaveError(parsed.message);
      return false;
    }
    const sentSignature = supplyDraftSignature(materials, posBindings);
    const sentKey = draftKey;
    inFlight.current = true;
    if (automatic) setAutoSaving(true);
    else setSaving(true);
    setSaveError("");
    try {
      const data = await authFetch(endpoint, {
        method: "PUT",
        body: JSON.stringify({
          expectedVersion: currentVersion.current,
          data: parsed.value,
        }),
      }).then(readSupplyResponse<SupplyMonthResponse>);
      if (loadedKey.current !== sentKey) return false;
      currentVersion.current = data.version;
      setVersion(data.version);
      setUpdatedAt(data.updatedAt);
      setPosSources(data.posSources ?? []);
      setUncapturedSaleLines(data.uncapturedSaleLines ?? 0);
      // Preserve newer keystrokes and keep the editor/dialog open when a save finishes.
      const unchanged =
        supplyDraftSignature(
          latestDraft.current.materials,
          latestDraft.current.posBindings,
        ) === sentSignature;
      setMaterials((current) =>
        current.map((item) => {
          const saved = data.data.materials.find(
            (entry) => entry.id === item.id,
          );
          return saved && saved.name === item.name && saved.unit === item.unit
            ? { ...item, adjustments: saved.adjustments, identityLocked: true }
            : item;
        }),
      );
      setDirty(!unchanged);
      if (unchanged) {
        const added = materials.find((item) => !item.identityLocked);
        if (added) setNotice(`${added.name} нэмэгдлээ.`);
        try {
          window.localStorage.removeItem(sentKey);
        } catch {
          /* The server copy is already safe. */
        }
      }
      return unchanged;
    } catch (cause) {
      if (loadedKey.current === sentKey)
        setSaveError(
          cause instanceof Error ? cause.message : "Хадгалж чадсангүй",
        );
      return false;
    } finally {
      inFlight.current = false;
      setSaving(false);
      setAutoSaving(false);
    }
  };
  saveLatest.current = persist;
  const showRecipes = async () => {
    if (dirty && !(await persist(false))) return;
    if (filter === "UNASSIGNED") setFilter("ALL");
    setPopup(null);
    setView("recipes");
  };
  const openRecipe = async (product: ProductChoice) => {
    if (busy || (dirty && !(await persist(false)))) return;
    setRecipeProduct(product);
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await persist(false);
  };
  useEffect(() => {
    if (!loaded || loadedKey.current !== draftKey || !dirty) return;
    try {
      window.localStorage.setItem(
        draftKey,
        JSON.stringify({ materials, posBindings, version }),
      );
      setBackupError("");
    } catch {
      setBackupError(
        "Браузерт түр хадгалж чадсангүй. Серверийн хадгалалт дуустал хуудсаа бүү хаагаарай.",
      );
    }
  }, [materials, posBindings, version, dirty, loaded, draftKey]);
  useEffect(() => {
    if (!loaded || !dirty || busy || editingMaterial || !parsed.ok || saveError)
      return;
    const timer = window.setTimeout(() => {
      void saveLatest.current(true);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    materials,
    posBindings,
    version,
    loaded,
    dirty,
    busy,
    editingMaterial,
    parsed.ok,
    saveError,
  ]);

  const registerButton = (item: MaterialDraft) => (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${item.name || "Түүхий эд"} бүртгэл нээх`}
      onClick={() => setExpandedMaterialId(item.id)}
      className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-indigo-500 md:text-xs"
    >
      Нэмэх
      <Plus className="size-4" aria-hidden="true" />
    </button>
  );

  return (
    <section className="min-w-0 space-y-3 text-slate-800">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1
          aria-label="Түүхий эд материал"
          className="text-lg font-bold tracking-tight lg:sr-only xl:not-sr-only 2xl:text-xl"
        >
          <span className="sm:hidden">Түүхий эд</span>
          <span className="hidden sm:inline">Түүхий эд материал</span>
        </h1>
        {loaded && !loading && (
          <div
            role="group"
            className="flex flex-wrap gap-2 max-sm:order-1"
            aria-label="Нөөцийн бүртгэлийн хэсэг"
          >
            <button
              type="button"
              aria-label="Түүхий эдийн нөөц"
              aria-pressed={view === "materials"}
              onClick={() => setView("materials")}
              className={view === "materials" ? primary : button}
            >
              <span className="hidden 2xl:inline">Түүхий эдийн нөөц</span>
              <span className="2xl:hidden">Нөөц</span>
            </button>
            <button
              type="button"
              aria-pressed={view === "recipes"}
              disabled={busy}
              onClick={() => void showRecipes()}
              className={view === "recipes" ? primary : button}
            >
              Орц, жор · {products.length}
            </button>
          </div>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <input
            type="month"
            aria-label="Тайлангийн сар"
            min="2000-01"
            max="2099-12"
            value={month}
            disabled={busy}
            onChange={(event) => {
              if (
                /^20\d{2}-(0[1-9]|1[0-2])$/.test(event.target.value) &&
                mayDiscard()
              )
                setMonth(event.target.value);
            }}
            className="min-h-10 w-40 min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 sm:w-44 2xl:w-48"
          />
          <button
            type="button"
            disabled={busy}
            aria-label="Дахин ачаалах"
            title="Дахин ачаалах"
            onClick={() => {
              if (mayDiscard()) setReload((n) => n + 1);
            }}
            className="flex size-10 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-40"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
          </button>
        </div>
      </header>
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}
      {loaded && !loading && recipeProduct && (
        <ProductRecipeEditor
          product={{ ...recipeProduct, price: recipeProduct.price ?? 0 }}
          menuActions={menuActions}
          initialSupplyMonth={month}
          onSupplyChanged={(result) => {
            if (result.month === month) applySavedMonth(result);
          }}
          onClose={() => setRecipeProduct(null)}
          onSaved={() => {
            setRecipeProduct(null);
            setReload((value) => value + 1);
          }}
        />
      )}
      {loading ? (
        <p role="status" className="py-10 text-center">
          Сарын мэдээлэл ачаалж байна…
        </p>
      ) : loaded && view === "recipes" ? (
        <>
          {categoryFilter}
          <PreparedProductsPanel
            products={visibleProducts}
            archivedRecipes={archivedRecipes.filter((product) =>
              matchesSupplyFilter(productCategory(product), filter),
            )}
            onEdit={openRecipe}
          />
        </>
      ) : loaded ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {categoryFilter}
            <div className="flex flex-wrap items-center gap-2">
              {editing ? (
                <button
                  type="button"
                  disabled={busy}
                  className={button}
                  onClick={() => {
                    if (mayDiscard()) {
                      setEditing(false);
                      setReload((value) => value + 1);
                    }
                  }}
                >
                  {dirty ? "Болих" : "Дуусгах"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className={button}
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  Засах
                </button>
              )}
              <button
                type="button"
                disabled={busy || materials.length >= 100}
                aria-haspopup="dialog"
                onClick={() => setPopup("add")}
                className={`${primary} inline-flex items-center gap-2`}
              >
                <Plus className="size-4" aria-hidden="true" />
                Түүхий эд нэмэх
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs 2xl:text-sm">
              <div
                className="flex flex-wrap items-center gap-1.5"
                title="Эхний үлдэгдэл + сарын орлого"
              >
                <dt className="text-slate-500">Нөөцийн өртөг</dt>
                <dd className="font-semibold tabular-nums">
                  {money(totalStockCost)}
                </dd>
              </div>
              <div className="flex items-center gap-1.5">
                <dt className="text-slate-500">Сарын авалт</dt>
                <dd className="font-semibold tabular-nums">
                  {money(totalPurchaseCost)}
                </dd>
              </div>
            </dl>
            {negativeCount > 0 && (
              <div className="flex items-center gap-1 text-xs font-semibold text-rose-700 2xl:text-sm">
                <span>{negativeCount} сөрөг үлдэгдэл</span>
                {filter === "ALL" && (
                  <button
                    type="button"
                    disabled={busy || dirty}
                    onClick={() => void resetNegative()}
                    className="min-h-9 rounded-md px-1 text-xs text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
                    title="Сөрөг үлдэгдлүүдийг тохируулгаар 0 болгох"
                  >
                    {saving ? "Тэглэж байна…" : "Бүгдийг тэглэх"}
                  </button>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setPopup("overview")}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-slate-300 px-2.5 text-xs font-bold hover:bg-slate-50 max-sm:flex-1 2xl:px-4 2xl:text-sm"
              >
                <BarChart3
                  className="size-4 text-indigo-600"
                  aria-hidden="true"
                />
                Нөөцийн ашиглалт
              </button>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={`POS зарцуулалт · ${soldCount}`}
                onClick={() => setPopup("pos")}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-slate-300 px-2.5 text-xs font-bold hover:bg-slate-50 max-sm:flex-1 2xl:px-4 2xl:text-sm"
              >
                <ReceiptText
                  className="size-4 text-indigo-600"
                  aria-hidden="true"
                />
                <span className="sm:hidden">POS · {soldCount}</span>
                <span className="hidden sm:inline">
                  POS зарцуулалт · {soldCount}
                </span>
                {(visibleIssues.length > 0 ||
                  uncapturedSaleLines > 0 ||
                  posRefreshError) && (
                  <CircleAlert
                    className="size-4 text-amber-600"
                    aria-label="Анхаарах мэдээлэлтэй"
                  />
                )}
              </button>
            </div>
          </div>
          <form
            id="monthly-supply-form"
            noValidate
            onSubmit={(event) => void save(event)}
            className="space-y-3"
          >
            {(saveError || backupError) && (
              <p
                role="alert"
                className="rounded-md bg-rose-50 px-4 py-2 text-sm text-rose-800"
              >
                {saveError || backupError}
              </p>
            )}
            <fieldset
              disabled={saving}
              className="min-w-0 space-y-3 disabled:opacity-60"
            >
              {visibleRows.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
                  {materials.length
                    ? "Энэ ангилалд түүхий эд алга."
                    : "Энэ сард түүхий эд бүртгээгүй байна."}
                </p>
              ) : (
                <>
                  {!editing && (
                    <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white md:hidden">
                      {visibleRows.map(({ item, index, category }) => (
                        <li
                          key={item.id}
                          className="flex items-center gap-3 px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-sm font-semibold">
                              {item.name}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              {category
                                ? supplyCategoryLabels[category]
                                : "Ангилаагүй"}
                            </p>
                          </div>
                          <div className="text-right text-xs text-slate-500">
                            Үлдэгдэл
                            <p
                              className={`mt-1 text-sm font-semibold tabular-nums ${(summaries[index]?.remainingQuantity ?? 0) < 0 ? "text-rose-700" : "text-slate-900"}`}
                            >
                              {qty(summaries[index]?.remainingQuantity)}{" "}
                              {unitLabels[item.unit]}
                            </p>
                          </div>
                          {registerButton(item)}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div
                    className={`overflow-x-auto rounded-lg border border-slate-300 bg-white ${editing ? "" : "hidden md:block"}`}
                  >
                    <table
                      className={`w-full border-collapse text-sm max-md:block [&_td]:border [&_td]:border-slate-200 [&_th]:border [&_th]:border-slate-300 ${editing ? "md:min-w-[1050px]" : "md:min-w-[930px]"}`}
                    >
                      <caption className="sr-only">
                        Түүхий эдийн хөдөлгөөн
                      </caption>
                      <thead className="bg-slate-100 text-xs font-semibold text-slate-600 max-md:sr-only">
                        <tr>
                          {[
                            "№",
                            "Түүхий эдийн нэр",
                            "Ангилал",
                            "Нэгж",
                            "Эхний үлдэгдэл",
                            "Нэгж үнэ, ₮",
                            "Авсан хэмжээ",
                            "Зарцуулсан",
                            "Эцсийн үлдэгдэл",
                            "Сарын авалт, ₮",
                            "Үйлдэл",
                          ].map((title) => (
                            <th
                              key={title}
                              scope="col"
                              aria-sort={
                                title === "Түүхий эдийн нэр"
                                  ? "ascending"
                                  : undefined
                              }
                              className="px-2 py-2.5 text-left"
                            >
                              {title}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="max-md:block max-md:divide-y-4 max-md:divide-slate-100">
                        {visibleRows.map(
                          (
                            {
                              item,
                              index: itemIndex,
                              category,
                              automaticCategory,
                            },
                            rowIndex,
                          ) => (
                            <tr
                              key={item.id}
                              className={`max-md:grid max-md:grid-cols-2 ${
                                expandedMaterialId === item.id
                                  ? "bg-indigo-50/40"
                                  : "hover:bg-slate-50/70"
                              }`}
                            >
                              <td className="w-10 bg-slate-50 px-3 text-center text-xs tabular-nums text-slate-500 max-md:hidden">
                                {rowIndex + 1}
                              </td>
                              <td className="min-w-0 max-md:col-span-2 max-md:bg-slate-50 md:min-w-32">
                                {editing ? (
                                  <input
                                    aria-label={`${rowIndex + 1}. Түүхий эдийн нэр`}
                                    disabled={autoSaving}
                                    required
                                    maxLength={160}
                                    value={item.name}
                                    onFocus={() => setEditingMaterial(item)}
                                    onBlur={() => setEditingMaterial(null)}
                                    onChange={(event) =>
                                      edit(item.id, {
                                        name: event.target.value,
                                      })
                                    }
                                    placeholder="Түүхий эдийн нэр"
                                    className={`${sheetField} font-medium`}
                                  />
                                ) : (
                                  <span className="block break-words px-2 py-2 font-medium text-slate-800">
                                    {item.name}
                                  </span>
                                )}
                              </td>
                              <td
                                className={
                                  editing ? "min-w-0 md:min-w-32" : "min-w-24"
                                }
                              >
                                <span className={mobileLabel}>Ангилал</span>
                                {editing ? (
                                  <select
                                    aria-label={`${item.name} · Ангилал`}
                                    value={item.category ?? ""}
                                    disabled={autoSaving}
                                    onChange={(event) => {
                                      const value = event.target.value;
                                      edit(item.id, {
                                        category: isSupplyMaterialCategory(
                                          value,
                                        )
                                          ? value
                                          : null,
                                      });
                                    }}
                                    className={sheetField}
                                  >
                                    <option value="">
                                      {automaticCategory
                                        ? `Авто · ${supplyCategoryLabels[automaticCategory]}`
                                        : "Ангилаагүй"}
                                    </option>
                                    {SUPPLY_MATERIAL_CATEGORIES.map((key) => (
                                      <option key={key} value={key}>
                                        {supplyCategoryLabels[key]}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="block px-2 py-2 text-xs font-medium text-slate-700">
                                    {category
                                      ? supplyCategoryLabels[category]
                                      : "Ангилаагүй"}
                                  </span>
                                )}
                              </td>
                              <td className={editing ? "md:w-20" : "w-14"}>
                                <span className={mobileLabel}>Нэгж</span>
                                {editing && !item.identityLocked ? (
                                  <select
                                    aria-label={`${item.name} · Хэмжих нэгж`}
                                    value={item.unit}
                                    onFocus={() => setEditingMaterial(item)}
                                    onBlur={() => setEditingMaterial(null)}
                                    disabled={
                                      autoSaving ||
                                      item.receipts.length > 0 ||
                                      item.usages.length > 0 ||
                                      lockedMaterials.has(item.id)
                                    }
                                    onChange={(event) =>
                                      edit(item.id, {
                                        unit: event.target.value as SupplyUnit,
                                      })
                                    }
                                    className={sheetField}
                                  >
                                    {SUPPLY_UNITS.map((unit) => (
                                      <option key={unit} value={unit}>
                                        {unitLabels[unit]}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="block px-2 text-center text-xs text-slate-600 max-md:py-2 max-md:text-left max-md:text-sm">
                                    {unitLabels[item.unit]}
                                  </span>
                                )}
                              </td>
                              <td className="md:w-24">
                                <span className={mobileLabel}>
                                  Эхний үлдэгдэл
                                </span>
                                {editing ? (
                                  <input
                                    aria-label={`${item.name} · Эхний үлдэгдэл (${unitLabels[item.unit]})`}
                                    type="number"
                                    min="0"
                                    step={
                                      item.unit === "pcs" ? "1" : "0.000001"
                                    }
                                    value={item.openingQuantity}
                                    onChange={(event) =>
                                      edit(item.id, {
                                        openingQuantity: event.target.value,
                                      })
                                    }
                                    className={`${sheetField} text-right tabular-nums`}
                                  />
                                ) : (
                                  <span className="block px-2 text-right tabular-nums text-slate-600">
                                    {item.openingQuantity}
                                  </span>
                                )}
                              </td>
                              <td className="md:w-32 md:min-w-28">
                                <span className={mobileLabel}>Нэгж үнэ, ₮</span>
                                {editing ? (
                                  <input
                                    aria-label={`${item.name} · Авсан нэгж үнэ (₮/${unitLabels[item.unit]})`}
                                    title={`Эхний үлдэгдлийн 1 ${unitLabels[item.unit]}-ийг авсан үнэ`}
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    placeholder={`₮/${unitLabels[item.unit]}`}
                                    value={item.openingUnitPrice ?? ""}
                                    onChange={(event) =>
                                      edit(item.id, {
                                        openingUnitPrice: event.target.value,
                                      })
                                    }
                                    className={`${sheetField} text-right tabular-nums`}
                                  />
                                ) : (
                                  <span className="block px-2 text-right tabular-nums text-slate-600">
                                    {item.openingUnitPrice
                                      ? qty(Number(item.openingUnitPrice))
                                      : "—"}
                                  </span>
                                )}
                                {(summaries[itemIndex]?.receivedQuantity ?? 0) >
                                  0 && (
                                  <p className="px-2 pb-1 text-right text-[10px] text-slate-500">
                                    {summaries[itemIndex]?.unitCost == null
                                      ? "Үнэ дутуу"
                                      : `Дундаж ${money(summaries[itemIndex]?.unitCost)}`}
                                  </p>
                                )}
                              </td>
                              <td className="px-3 text-right tabular-nums max-md:pb-2">
                                <span className={mobileLabel}>
                                  Авсан хэмжээ
                                </span>
                                {qty(summaries[itemIndex]?.receivedQuantity)}
                              </td>
                              <td className="px-3 text-right tabular-nums max-md:pb-2">
                                <span className={mobileLabel}>Зарцуулсан</span>
                                {qty(summaries[itemIndex]?.usedQuantity)}
                                {(summaries[itemIndex]?.posUsedQuantity ?? 0) >
                                  0 && (
                                  <span className="block text-[10px] text-slate-500">
                                    POS:{" "}
                                    {qty(summaries[itemIndex]?.posUsedQuantity)}
                                  </span>
                                )}
                              </td>
                              <td
                                className={`bg-slate-50/80 px-3 text-right font-bold tabular-nums max-md:pb-2 ${summaries[itemIndex] && summaries[itemIndex].remainingQuantity < 0 ? "text-rose-700" : "text-slate-900"}`}
                              >
                                <span className={mobileLabel}>
                                  Эцсийн үлдэгдэл
                                </span>
                                {qty(summaries[itemIndex]?.remainingQuantity)}
                                {(summaries[itemIndex]?.remainingQuantity ??
                                  0) < 0 && (
                                  <button
                                    type="button"
                                    disabled={busy || dirty}
                                    onClick={() => void resetNegative(item.id)}
                                    aria-label={`${item.name} сөрөг үлдэгдлийг 0 болгох`}
                                    className="mt-1 block w-full whitespace-nowrap rounded border border-indigo-200 bg-white px-2 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
                                  >
                                    0 болгох
                                  </button>
                                )}
                                {!!item.adjustments?.length && (
                                  <details className="mt-1 text-left text-xs font-normal text-slate-600">
                                    <summary className="cursor-pointer">
                                      Тохируулга +
                                      {qty(
                                        summaries[itemIndex]
                                          ?.adjustedQuantity ?? 0,
                                      )}
                                    </summary>
                                    <ul className="mt-2 space-y-1">
                                      {item.adjustments.map((row) => (
                                        <li key={row.id}>
                                          +{qty(row.quantity)}{" "}
                                          {unitLabels[item.unit]} ·{" "}
                                          {new Date(
                                            row.createdAt,
                                          ).toLocaleString("mn-MN", {
                                            timeZone: "Asia/Ulaanbaatar",
                                          })}
                                        </li>
                                      ))}
                                    </ul>
                                  </details>
                                )}
                              </td>
                              <td className="px-3 text-right tabular-nums max-md:break-words max-md:pb-2 md:whitespace-nowrap">
                                <span className={mobileLabel}>
                                  Сарын авалт, ₮
                                </span>
                                {money(summaries[itemIndex]?.purchaseCost)}
                              </td>
                              <td className="max-md:col-span-2">
                                <div className="flex items-center justify-end gap-1 px-1">
                                  {registerButton(item)}
                                  {editing && (
                                    <Remove
                                      label={`${item.name} устгах`}
                                      onClick={() => {
                                        if (lockedMaterials.has(item.id)) {
                                          window.alert(
                                            "Энэ материал жорын орцтой холбогдсон эсвэл борлуулалтад зарцуулагдсан байна.",
                                          );
                                          return;
                                        }
                                        if (
                                          window.confirm(
                                            "Энэ түүхий эд болон тухайн сарын орлого, зарцуулалтын мөрүүдийг хасах уу?",
                                          )
                                        ) {
                                          setPosBindings((current) =>
                                            current.filter(
                                              (binding) =>
                                                binding.materialId !== item.id,
                                            ),
                                          );
                                          change(
                                            materials.filter(
                                              (row) => row.id !== item.id,
                                            ),
                                          );
                                        }
                                      }}
                                    />
                                  )}
                                </div>
                              </td>
                            </tr>
                          ),
                        )}
                      </tbody>
                      <tfoot className="bg-slate-100 font-bold max-md:hidden">
                        <tr>
                          <th
                            colSpan={9}
                            scope="row"
                            className="px-3 py-3 text-right text-xs"
                          >
                            НИЙТ ХУДАЛДАН АВАЛТ
                          </th>
                          <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                            {money(totalPurchaseCost)}
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              )}
            </fieldset>
            {(editing || dirty || saving || autoSaving) && (
              <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-4 py-2 shadow-sm">
                <p role="status" className="text-sm font-medium text-slate-600">
                  {autoSaving || saving
                    ? "Хадгалж байна…"
                    : dirty
                      ? !parsed.ok
                        ? parsed.message
                        : "Хадгалах хүлээгдэж байна"
                      : updatedAt
                        ? `Хадгалсан · ${new Date(updatedAt).toLocaleString("mn-MN")}`
                        : "Автоматаар хадгална"}
                </p>
                <button
                  type="submit"
                  disabled={busy || !dirty}
                  className={primary}
                >
                  {saving || autoSaving
                    ? "Хадгалж байна…"
                    : saveError
                      ? "Дахин хадгалах"
                      : "Одоо хадгалах"}
                </button>
              </div>
            )}
          </form>
          {materials.map((item, itemIndex) =>
            item.id === expandedMaterialId ? (
              <SupplyRegisterDialog
                key={item.id}
                title={item.name || "Түүхий эд"}
                month={month}
                saving={saving}
                status={
                  autoSaving || saving
                    ? "Хадгалж байна…"
                    : dirty && !parsed.ok
                      ? parsed.message
                      : "Автоматаар хадгална"
                }
                canSave={!busy && dirty}
                error={saveError || backupError || error}
                onClose={() => setExpandedMaterialId(null)}
              >
                <fieldset disabled={saving} className="min-w-0">
                  <SupplyReceipts
                    receipts={item.receipts}
                    unit={item.unit}
                    date={defaultDate}
                    total={money(summaries[itemIndex]?.purchaseCost)}
                    onChange={(receipts) => edit(item.id, { receipts })}
                  />
                  <details
                    className="group border-t border-slate-100"
                    aria-label={`${item.name || itemIndex + 1} зарцуулалт`}
                  >
                    <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                      <span>Бусад зарцуулалт</span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                        {item.usages.length}
                      </span>
                      <ChevronDown className="ml-auto size-4 text-slate-400 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                    </summary>
                    <div className="space-y-3 px-5 pb-4">
                      <p className="text-xs text-slate-500">
                        POS-оос бусад зарцуулалт
                      </p>
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse border border-slate-300 bg-white text-sm max-md:block md:min-w-[760px]">
                          <thead className="bg-slate-100 max-md:sr-only">
                            <tr>
                              <th
                                scope="col"
                                className="px-3 py-2 text-left text-xs font-semibold"
                              >
                                Огноо
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-2 text-left text-xs font-semibold"
                              >
                                Бүтээгдэхүүн
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-2 text-left text-xs font-semibold"
                              >
                                Нэр
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-2 text-left text-xs font-semibold"
                              >
                                Хэмжээ
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-2 text-left text-xs font-semibold"
                              ></th>
                            </tr>
                          </thead>
                          <tbody className="max-md:block max-md:divide-y-4 max-md:divide-slate-100">
                            {item.usages.map((row, index) => (
                              <tr
                                key={row.id}
                                className="max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto]"
                              >
                                <SheetCell
                                  mobileTitle="Огноо"
                                  title={`Зарцуулалт ${itemIndex + 1}.${index + 1}. Огноо`}
                                >
                                  <input
                                    type="date"
                                    value={row.date}
                                    onChange={(event) =>
                                      usage(item, row.id, {
                                        date: event.target.value,
                                      })
                                    }
                                    className={sheetField}
                                  />
                                </SheetCell>
                                <SheetCell
                                  mobileTitle="Бүтээгдэхүүн"
                                  title={`Зарцуулалт ${itemIndex + 1}.${index + 1}. Бүтээгдэхүүн`}
                                >
                                  <select
                                    value={row.productId || ""}
                                    onChange={(event) => {
                                      const product = products.find(
                                        (entry) =>
                                          entry.id === event.target.value,
                                      );
                                      usage(item, row.id, {
                                        productId: product?.id ?? null,
                                        ...(product
                                          ? {
                                              dishName: product.name,
                                            }
                                          : {}),
                                      });
                                    }}
                                    className={sheetField}
                                  >
                                    <option value="">Гараар оруулах</option>
                                    {row.productId &&
                                      !products.some(
                                        (product) =>
                                          product.id === row.productId,
                                      ) && (
                                        <option value={row.productId}>
                                          {row.dishName}
                                        </option>
                                      )}
                                    {(["KITCHEN", "COFFEE_SHOP"] as const).map(
                                      (key) => (
                                        <optgroup
                                          key={key}
                                          label={supplyCategoryLabels[key]}
                                        >
                                          {products
                                            .filter(
                                              (product) =>
                                                productCategories.get(
                                                  product.id,
                                                ) === key,
                                            )
                                            .map((product) => (
                                              <option
                                                key={product.id}
                                                value={product.id}
                                              >
                                                {product.name}
                                              </option>
                                            ))}
                                        </optgroup>
                                      ),
                                    )}
                                  </select>
                                </SheetCell>
                                <SheetCell
                                  mobileTitle="Нэр"
                                  title={`Зарцуулалт ${itemIndex + 1}.${index + 1}. Нэр`}
                                >
                                  <input
                                    required
                                    maxLength={160}
                                    value={row.dishName}
                                    disabled={Boolean(row.productId)}
                                    onChange={(event) =>
                                      usage(item, row.id, {
                                        dishName: event.target.value,
                                      })
                                    }
                                    className={sheetField}
                                  />
                                </SheetCell>
                                <SheetCell
                                  mobileTitle={`Хэмжээ (${unitLabels[item.unit]})`}
                                  title={`Зарцуулалт ${itemIndex + 1}.${index + 1}. Тоо (${unitLabels[item.unit]})`}
                                >
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={row.quantity}
                                    onChange={(event) =>
                                      usage(item, row.id, {
                                        quantity: event.target.value,
                                      })
                                    }
                                    className={sheetField}
                                  />
                                </SheetCell>
                                <td className="w-10 max-md:flex max-md:items-end">
                                  <Remove
                                    label={`Зарцуулалт ${itemIndex + 1}.${index + 1} хасах`}
                                    onClick={() =>
                                      edit(item.id, {
                                        usages: item.usages.filter(
                                          (entry) => entry.id !== row.id,
                                        ),
                                      })
                                    }
                                  />
                                </td>
                              </tr>
                            ))}
                            {item.usages.length === 0 && (
                              <tr>
                                <td
                                  colSpan={5}
                                  className="px-3 py-4 text-xs text-slate-400"
                                >
                                  Бүртгэл оруулаагүй байна.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      <button
                        type="button"
                        disabled={item.usages.length >= 300}
                        onClick={() =>
                          edit(item.id, {
                            usages: [
                              ...item.usages,
                              {
                                id: crypto.randomUUID(),
                                date: defaultDate,
                                quantity: "",
                                productId: null,
                                dishName: "",
                              },
                            ],
                          })
                        }
                        className={button}
                      >
                        <Plus className="size-4" />
                        Зарцуулалт нэмэх
                      </button>
                    </div>
                  </details>
                </fieldset>
                {summaries[itemIndex] && (
                  <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-4">
                    <div className="grid grid-cols-3 gap-3 text-xs text-slate-500">
                      <div>
                        Эхний үлдэгдэл
                        <p className="mt-1 font-bold tabular-nums text-slate-800">
                          {qty(summaries[itemIndex].openingQuantity)}{" "}
                          {unitLabels[item.unit]}
                        </p>
                      </div>
                      <div>
                        Нэмэгдсэн
                        <p className="mt-1 font-bold tabular-nums text-indigo-600">
                          +{qty(summaries[itemIndex].receivedQuantity)}{" "}
                          {unitLabels[item.unit]}
                        </p>
                      </div>
                      <div>
                        Зарцуулсан
                        <p className="mt-1 font-bold tabular-nums text-amber-700">
                          −{qty(summaries[itemIndex].usedQuantity)}{" "}
                          {unitLabels[item.unit]}
                        </p>
                      </div>
                    </div>
                    {summaries[itemIndex].dishes.length > 0 && (
                      <details className="mt-3 text-xs text-slate-600">
                        <summary className="cursor-pointer font-semibold">
                          Зарцуулалтын задаргаа
                        </summary>
                        <ul className="mt-2 space-y-1">
                          {summaries[itemIndex].dishes.map((dish) => (
                            <li key={dish.productId || dish.name}>
                              {dish.name}: {qty(dish.quantity)}{" "}
                              {unitLabels[item.unit]}
                              {dish.soldServings
                                ? ` · POS ${qty(dish.soldServings)} зарагдсан`
                                : ""}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {summaries[itemIndex].remainingQuantity < 0 && (
                      <p className="mt-2 text-sm font-bold text-rose-700">
                        Сөрөг үлдэгдэлтэй. Орлогоо шалгана уу.
                      </p>
                    )}
                  </div>
                )}
              </SupplyRegisterDialog>
            ) : null,
          )}
          {popup === "add" && (
            <NewSupplyMaterialDialog
              month={month}
              initialCategory={
                isSupplyMaterialCategory(filter) ? filter : undefined
              }
              onCreate={addMaterial}
              onClose={() => setPopup(null)}
            />
          )}
          {popup === "overview" && (
            <SupplyDialog
              title="Нөөцийн ашиглалт"
              subtitle={`${month} · ${supplyFilterLabels[filter]}`}
              onClose={() => setPopup(null)}
            >
              <SupplyOverviewChart rows={visibleSummaries} valid={parsed.ok} />
            </SupplyDialog>
          )}
          {popup === "pos" && !recipeProduct && (
            <SupplyDialog
              title="POS борлуулалт, орцын тооцоо"
              subtitle={`${month} · ${supplyFilterLabels[filter]}`}
              onClose={() => setPopup(null)}
              error={saveError || backupError}
              busy={saving}
              footer={
                <>
                  <p className="text-xs text-slate-500">
                    {autoSaving || saving
                      ? "Хадгалж байна…"
                      : "POS · 15 секунд тутам шинэчилнэ"}
                  </p>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => void showRecipes()}
                  >
                    Орц, жор удирдах
                  </button>
                  {dirty && (
                    <button
                      type="submit"
                      form="monthly-supply-form"
                      disabled={busy}
                      className={primary}
                    >
                      Одоо хадгалах
                    </button>
                  )}
                </>
              }
            >
              <SupplyPosReport
                products={visibleProducts}
                sources={visibleSales}
                sales={menuSales}
                onEdit={openRecipe}
                materials={materials}
                bindings={posBindings}
                issues={visibleIssues}
                uncapturedSaleLines={uncapturedSaleLines}
                refreshError={posRefreshError}
                disabled={busy}
                onChange={(bindings) => {
                  setPosBindings(bindings);
                  setSaveError("");
                  setDirty(true);
                  setNotice("");
                }}
              />
            </SupplyDialog>
          )}
        </>
      ) : (
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
          Мэдээлэл ачаалсны дараа бүртгэлээ оруулна уу.
        </p>
      )}
    </section>
  );
}

function Remove({
  label,
  onClick,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      title={label}
      onClick={onClick}
      className="flex min-h-10 min-w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-500"
    >
      <Trash2 className="size-4" />
    </button>
  );
}

function SheetCell({
  title,
  mobileTitle,
  children,
}: {
  title: string;
  mobileTitle: string;
  children: ReactNode;
}) {
  return (
    <td className="min-w-0 max-md:[&:nth-child(-n+3)]:col-span-2">
      <label className="block">
        <span className="sr-only">{title}</span>
        <span aria-hidden="true" className={mobileLabel}>
          {mobileTitle}
        </span>
        {children}
      </label>
    </td>
  );
}
