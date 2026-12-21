"use client";
import { useRestaurantQrFiscalReceipts } from "@/hooks/useRestaurantQrFiscalReceipts";

import type { DeferredCardCheckout, MinuTerminalBlock } from "@mgl/types";
import { getDeferredRestaurantCards, deferRestaurantCard, acknowledgeDeferredRestaurantCard, releaseRestaurantCardTerminal, RestaurantPosApiError } from "@/lib/restaurant-pos-api";
import { getSelfServiceCardConfirmation } from "@/lib/self-service-card-confirmation";
import { parseSelfServicePendingPayment } from "@/lib/self-service-payment-recovery";
import Link from "next/link";
import { SelfServiceCheckoutLayout } from "./SelfServiceCheckoutLayout";
import { ProductImage } from "./ProductImage";
import { KitchenPrinterSettingsButton } from "./KitchenPrinterSettingsButton";
import { ProductImagePreviewDialog } from "./ProductImagePreviewDialog";
import {
  ProductImageFeedbackProvider,
  ProductImageNotice,
} from "./ProductImageFeedback";

import {
  ArrowLeft,
  BadgeCheck,
  BadgePercent,
  Banknote,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  CreditCard,
  Expand,
  Loader2,
  KeyRound,
  Minus,
  PackageOpen,
  Plus,
  Printer,
  QrCode,
  ReceiptText,
  RefreshCw,
  Search,
  ShoppingBag,
  Store,
  Trash2,
  Utensils,
  UserRound,
  X,
  ZoomIn,
} from "lucide-react";
import { CardPaymentCountdown, QrGenerator } from "@mgl/ui";
import {
  hasEmployeePricing,
  MINU_CARD_WAIT_MS,
  waitForMinuCardPayment,
  withCardPaymentDeadline,
  calculateCafeRegularCustomerUnitDiscount,
  calculateTakeawayPackagingFee,
  type CardAttempt,
  type PosReceipt,
  type PosShift,
  type SalePaymentLine,
} from "@mgl/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOrg } from "@/components/org/OrgContext";
import { employeePricesChanged, employeePricingSelection, restaurantCartTotals, restaurantLinePrice } from "@/lib/restaurant-employee-pricing";
import {
  cancelRestaurantQPayInvoice,
  checkoutRestaurantContractMeal,
  chargeRestaurantClientBridge,
  createRestaurantCardAttempt,
  createRestaurantCardSale,
  createRestaurantCashSale,
  createRestaurantQPayInvoice,
  createRestaurantQPaySale,
  getAllRestaurantPosRegisters,
  getRestaurantMealContractOptions,
  getRestaurantMenuCategories,
  getRestaurantCardAttemptStatus,
  getRestaurantPosProducts,
  getRestaurantPosRegisters,
  getRestaurantQPayInvoiceStatus,
  lookupCafeRegularCustomer,
  openRestaurantPosShift,
  saveRestaurantTicket,
  submitRestaurantClientBridgeResult,
  verifyRestaurantMealContract,
  type RestaurantMealCheckoutResult,
  type RestaurantMealContractOption,
  type RestaurantMealVerification,
  type RestaurantPosProduct,
  type CafeRegularCustomer,
  type RestaurantPosQPayInvoice,
  type RestaurantPosRegister,
  type RestaurantMenuCategory,
  type RestaurantTicket,
} from "@/lib/restaurant-pos-api";
import {
  attachEbarimtReceipt,
  issueLocalEbarimtReceipt,
  lookupEbarimtTin,
  mapEbarimtPayload,
  sendLocalEbarimtData,
  type AttachEbarimtPayload,
  type EbarimtBuyer,
  type EbarimtTinLookupResult,
} from "@/lib/ebarimt";
import { formatRestaurantOrderNumber } from "@/lib/restaurant-order-number";
import {
  formatReceiptMoney as formatMoney,
  printThermalPosReceipt,
} from "@/lib/thermal-receipt-printing";
import { printKitchenTicket } from "@/lib/kitchen-ticket-printing";
import {
  clearSelfServicePendingPayment,
  loadSelfServicePendingPayment,
  saveSelfServicePendingPayment,
  type SelfServiceCartLine,
  type SelfServicePendingCardCheckout,
  type SelfServicePendingCheckout,
} from "@/lib/self-service-payment-recovery";

type Screen = "welcome" | "menu" | "checkout" | "payment" | "card" | "success";
type OrderMode = "DINE_IN" | "TO_GO";
type PaymentMethod = "QPAY" | "CARD" | "CASH" | "CONTRACT";
type Category = string;

type CartLine = SelfServiceCartLine;
type PendingCheckout = SelfServicePendingCheckout;
type PendingCardCheckout = SelfServicePendingCardCheckout;

type CardPaymentRun = {
  abortController: AbortController;
  cancelled: boolean;
  terminalCancelRequested: boolean;
};

const REGISTER_STORAGE_KEY = "org_restaurant_pos_register_id";
const MENU_REFRESH_INTERVAL_MS = 15_000;
const DEMO_CASH_PAYMENT_ENABLED = process.env.NODE_ENV !== "production";
const CARD_PAYMENT_CANCELLED_MESSAGE = "Картын төлбөр цуцлагдлаа.";
const LONG_RUNNING_CARD_PROVIDERS = new Set([
  "PUSH_ECR",
  "MINU_AGENT",
  "ANDROID_PGW",
]);

function reconcileCartWithProducts(
  current: CartLine[],
  products: RestaurantPosProduct[],
  orderMode: OrderMode | null,
) {
  if (current.length === 0) {
    return { cart: current, changed: false, notice: "" };
  }

  const productsById = new Map(
    products.map((product) => [product.id, product]),
  );
  let removedCount = 0;
  let takeawayRemovedCount = 0;
  let cappedCount = 0;
  let priceChanged = false;
  let changed = false;

  const cart = current.flatMap<CartLine>((line) => {
    const product = productsById.get(line.product.id);
    const availableQty = Math.max(
      0,
      Math.floor(Number(product?.stockQty) || 0),
    );

    if (
      product &&
      orderMode === "TO_GO" &&
      product.isTakeawayAvailable === false
    ) {
      takeawayRemovedCount += 1;
      changed = true;
      return [];
    }

    if (
      !product ||
      !product.isActive ||
      Number(product.price) <= 0 ||
      availableQty <= 0
    ) {
      removedCount += 1;
      changed = true;
      return [];
    }

    const qty = Math.min(line.qty, availableQty);
    if (qty !== line.qty) {
      cappedCount += 1;
      changed = true;
    }
    if (Number(product.price) !== Number(line.product.price)) {
      priceChanged = true;
      changed = true;
    }
    if (product !== line.product) changed = true;

    return [{ product, qty }];
  });

  const notices = [
    takeawayRemovedCount > 0
      ? `${takeawayRemovedCount} бүтээгдэхүүн авч явах боломжгүй тул сагснаас хасагдлаа.`
      : "",
    removedCount > 0
      ? `${removedCount} бүтээгдэхүүн дууссан тул сагснаас хасагдлаа.`
      : "",
    cappedCount > 0
      ? `${cappedCount} бүтээгдэхүүний тоог шинэ үлдэгдэлд таарууллаа.`
      : "",
    priceChanged ? "Бүтээгдэхүүний шинэ үнэ сагсанд туслаа." : "",
  ].filter(Boolean);

  return { cart, changed, notice: notices.join(" ") };
}

function categoryEmoji(category: string, label: string) {
  const normalized = `${category} ${label}`.toLocaleLowerCase("mn");
  if (category === "ALL") return "🍽️";
  if (normalized.includes("1-р") || normalized.includes("шөл")) return "🍲";
  if (normalized.includes("2-р") || normalized.includes("хуур")) return "🍛";
  if (normalized.includes("сет")) return "🍱";
  if (
    normalized.includes("уух") ||
    normalized.includes("ундаа") ||
    normalized.includes("кофе")
  ) {
    return "🥤";
  }
  if (normalized.includes("зууш") || normalized.includes("салат")) return "🥗";
  return "🥘";
}

async function loadSelfServiceProducts(branchId: string) {
  const products = await getRestaurantPosProducts(branchId, {
    restaurantMenuOnly: false,
  });
  return products.filter(
    (product) => product.isActive && Number(product.price) > 0,
  );
}

const getEffectiveCardProvider = (register?: RestaurantPosRegister | null) =>
  register?.cardProviderType ||
  (register?.minuAgentEnabled ? "MINU_AGENT" : null);

const createClientSaleId = () => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `self-service-${crypto.randomUUID()}`;
  }
  return `self-service-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const createSelfServiceSaleLines = (
  lines: CartLine[],
  customer?: CafeRegularCustomer | null,
) =>
  lines.map((line) => ({
    productId: line.product.id,
    qty: line.qty,
    ...restaurantLinePrice(line.product.id, Number(line.product.price),
      customer ? calculateCafeRegularCustomerUnitDiscount(Number(line.product.price), customer.discountPercent) : 0,
      customer),
    taxRate: Number(line.product.taxRate) || 0,
  }));

function SetupState({
  loading,
  error,
  onRetry,
}: {
  loading: boolean;
  error: string;
  onRetry: () => void;
}) {
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-[#f3f5f2] px-6 text-[#11231d]">
      <div className="w-full max-w-md rounded-[32px] border border-black/5 bg-white p-8 text-center shadow-[0_24px_80px_rgba(15,35,29,0.10)]">
        {loading ? (
          <>
            <Loader2 className="mx-auto h-10 w-10 animate-spin text-[#13795b]" />
            <h1 className="mt-5 text-xl font-black">Кассыг бэлдэж байна</h1>
            <p className="mt-2 text-sm font-semibold text-slate-500">
              Бүтээгдэхүүн болон төлбөрийн тохиргоог ачаалж байна.
            </p>
          </>
        ) : (
          <>
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
              <Store className="h-7 w-7" />
            </div>
            <h1 className="mt-5 text-xl font-black">
              Касс ажиллахад бэлэн биш байна
            </h1>
            <p className="mt-3 text-sm font-semibold leading-6 text-slate-500">
              {error}
            </p>
            <div className="mt-6 grid gap-3">
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#11231d] px-5 text-sm font-black text-white transition hover:bg-[#1b382f]"
              >
                <RefreshCw className="h-4 w-4" />
                Дахин шалгах
              </button>
              <Link
                href="/dashboard/settings"
                className="inline-flex h-12 items-center justify-center rounded-2xl border border-slate-200 px-5 text-sm font-black text-slate-700 transition hover:bg-slate-50"
              >
                Кассын тохиргоо
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export function SelfServiceCheckoutScreen() {
  return (
    <ProductImageFeedbackProvider>
      <SelfServiceCheckoutContent />
    </ProductImageFeedbackProvider>
  );
}

function SelfServiceCheckoutContent() {
  const { user, features } = useOrg();
  const isCafe = features.selfServiceMode === "CAFE";
  const discountProfileLabel = isCafe ? "Байнгын хэрэглэгч" : "Ажилтан";
  const discountProfileGenitive = isCafe ? "Байнгын хэрэглэгчийн" : "Ажилтны";
  const discountProfileObject = isCafe
    ? "Байнгын хэрэглэгчийг"
    : "Ажилтны бүртгэлийг";
  const [screen, setScreen] = useState<Screen>("welcome");
  const [orderMode, setOrderMode] = useState<OrderMode | null>(null);
  const [register, setRegister] = useState<RestaurantPosRegister | null>(null);
  useRestaurantQrFiscalReceipts(register);
  const [shift, setShift] = useState<PosShift | null>(null);
  const [products, setProducts] = useState<RestaurantPosProduct[]>([]);
  const [menuCategories, setMenuCategories] = useState<
    RestaurantMenuCategory[]
  >([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("QPAY");
  const [ebarimtBuyerMode, setEbarimtBuyerMode] = useState<"B2C" | "B2B">(
    "B2C",
  );
  const [companyRegNo, setCompanyRegNo] = useState("");
  const [companyLookup, setCompanyLookup] =
    useState<EbarimtTinLookupResult | null>(null);
  const [companyLookupLoading, setCompanyLookupLoading] = useState(false);
  const [companyLookupError, setCompanyLookupError] = useState("");
  const [mealContractOptions, setMealContractOptions] = useState<
    RestaurantMealContractOption[]
  >([]);
  const [mealOptionsLoading, setMealOptionsLoading] = useState(false);
  const [selectedMealContractId, setSelectedMealContractId] = useState("");
  const [mealPin, setMealPin] = useState("");
  const [mealVerification, setMealVerification] =
    useState<RestaurantMealVerification | null>(null);
  const [mealVerifying, setMealVerifying] = useState(false);
  const [contractCheckoutResult, setContractCheckoutResult] =
    useState<RestaurantMealCheckoutResult | null>(null);
  const [regularCustomerPhone, setRegularCustomerPhone] = useState("");
  const [regularCustomer, setRegularCustomer] =
    useState<CafeRegularCustomer | null>(null);
  const [regularCustomerLoading, setRegularCustomerLoading] = useState(false);
  const [regularCustomerError, setRegularCustomerError] = useState("");
  const companyLookupRequestRef = useRef(0);
  const [ebarimtSubmitting, setEbarimtSubmitting] = useState(false);
  const [completedEbarimtBuyer, setCompletedEbarimtBuyer] =
    useState<EbarimtBuyer>({ type: "B2C" });
  const [activeCategory, setActiveCategory] = useState<Category>("ALL");
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [previewProduct, setPreviewProduct] =
    useState<RestaurantPosProduct | null>(null);
  const [setupLoading, setSetupLoading] = useState(true);
  const [setupError, setSetupError] = useState("");
  const [actionError, setActionError] = useState("");
  const [catalogNotice, setCatalogNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [pendingCheckout, setPendingCheckout] =
    useState<PendingCheckout | null>(null);
  const [pendingCardCheckout, setPendingCardCheckout] =
    useState<PendingCardCheckout | null>(null);
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);
  const [completedTicketNo, setCompletedTicketNo] = useState("");
  const [completedKitchenTicket, setCompletedKitchenTicket] =
    useState<RestaurantTicket | null>(null);
  const [kitchenPrintError, setKitchenPrintError] = useState("");
  const [cardMessage, setCardMessage] = useState("");
  const [cardCancelRequested, setCardCancelRequested] = useState(false);
  const [cardWaitDeadline, setCardWaitDeadline] = useState<number | null>(null);
  const [secondsToReset, setSecondsToReset] = useState(30);
  const [silentPrintEnabled, setSilentPrintEnabled] = useState(false);
  const finalizedInvoiceRef = useRef<string | null>(null);
  const cancellingInvoiceRef = useRef<string | null>(null);
  const finalizedCardAttemptRef = useRef<string | null>(null);
  const cardPaymentRunRef = useRef<CardPaymentRun | null>(null);
  const ebarimtQrRef = useRef<HTMLDivElement | null>(null);
  const autoPrintedReceiptRef = useRef<string | null>(null);
  const autoPrintedKitchenTicketRef = useRef<string | null>(null);
  const menuRefreshInFlightRef = useRef(false);
  const screenWakeLockRef = useRef<WakeLockSentinel | null>(null);
  const restoredPendingPaymentRef = useRef(false);
  const autoRecoverCardAttemptRef = useRef<string | null>(null);
  const autoRecoverInvoiceRef = useRef<string | null>(null);

  const loadSetup = useCallback(async () => {
    setSetupLoading(true);
    setSetupError("");
    try {
      const registers = await getRestaurantPosRegisters("SELF_SERVICE");

      if (registers.length === 0) {
        const activeRegisters = await getAllRestaurantPosRegisters();
        if (activeRegisters.length > 0) {
          throw new Error(
            'Идэвхтэй POS register байна, гэхдээ төрөл нь "Өөртөө үйлчлэх касс" биш байна. Admin → POS касс хэсгээс кассын төрлийг "Өөртөө үйлчлэх касс" болгож тохируулна уу.',
          );
        }
        throw new Error("Энэ байгууллагад идэвхтэй POS register алга байна.");
      }
      const savedRegisterId = window.localStorage.getItem(REGISTER_STORAGE_KEY);
      const savedPayment = loadSelfServicePendingPayment();
      const recoveryRegisterId =
        savedPayment && savedPayment.organizationId === user.organizationId
          ? savedPayment.registerId
          : null;
      const nextRegister =
        registers.find((item) => item.id === recoveryRegisterId) ||
        registers.find(
          (item) => item.id === savedRegisterId && item.qpayEnabled,
        ) ||
        registers.find((item) => item.qpayEnabled) ||
        registers[0];

      window.localStorage.setItem(REGISTER_STORAGE_KEY, nextRegister.id);

      const [nextProducts, nextCategories] = await Promise.all([
        loadSelfServiceProducts(nextRegister.branchId),
        getRestaurantMenuCategories(nextRegister.organizationId),
      ]);

      setRegister(nextRegister);
      setShift(null);
      setProducts(nextProducts);
      setMenuCategories(nextCategories);
    } catch (error) {
      setRegister(null);
      setShift(null);
      setProducts([]);
      setMenuCategories([]);
      setSetupError(
        error instanceof Error
          ? error.message
          : "Кассын тохиргоог ачаалж чадсангүй.",
      );
    } finally {
      setSetupLoading(false);
    }
  }, [user.organizationId]);

  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  useEffect(() => {
    if (!register?.branchId || isCafe) {
      setMealContractOptions([]);
      setSelectedMealContractId("");
      return;
    }
    let disposed = false;
    setMealOptionsLoading(true);
    void getRestaurantMealContractOptions(register.branchId)
      .then((options) => {
        if (disposed) return;
        setMealContractOptions(options);
        setSelectedMealContractId((current) =>
          options.some((option) => option.id === current)
            ? current
            : options[0]?.id || "",
        );
      })
      .catch(() => {
        if (!disposed) setMealContractOptions([]);
      })
      .finally(() => {
        if (!disposed) setMealOptionsLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [isCafe, register?.branchId]);

  useEffect(() => {
    let disposed = false;
    let requesting = false;

    const requestScreenWakeLock = async () => {
      if (
        disposed ||
        requesting ||
        document.visibilityState !== "visible" ||
        screenWakeLockRef.current ||
        !("wakeLock" in navigator)
      ) {
        return;
      }

      requesting = true;
      try {
        const wakeLock = await navigator.wakeLock.request("screen");
        if (disposed) {
          await wakeLock.release();
          return;
        }
        screenWakeLockRef.current = wakeLock;
        wakeLock.addEventListener(
          "release",
          () => {
            if (screenWakeLockRef.current === wakeLock) {
              screenWakeLockRef.current = null;
            }
          },
          { once: true },
        );
      } catch {
        // Some browsers or device policies do not expose Screen Wake Lock.
        // The Windows kiosk launcher provides an OS-level fallback.
      } finally {
        requesting = false;
      }
    };

    const requestWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void requestScreenWakeLock();
      }
    };

    void requestScreenWakeLock();
    document.addEventListener("visibilitychange", requestWhenVisible);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", requestWhenVisible);
      const wakeLock = screenWakeLockRef.current;
      screenWakeLockRef.current = null;
      if (wakeLock) void wakeLock.release().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setSilentPrintEnabled(params.get("silentPrint") === "1");
  }, []);

  const refreshMenuProducts = useCallback(async () => {
    if (!register?.branchId || menuRefreshInFlightRef.current) return;

    menuRefreshInFlightRef.current = true;
    try {
      const [nextProducts, nextCategories] = await Promise.all([
        loadSelfServiceProducts(register.branchId),
        getRestaurantMenuCategories(register.organizationId),
      ]);
      setProducts(nextProducts);
      setMenuCategories(nextCategories);
      setCatalogNotice((current) =>
        current.startsWith("Менюг шинэчилж чадсангүй") ? "" : current,
      );
    } catch {
      setCatalogNotice(
        "Менюг шинэчилж чадсангүй. Сүлжээний холболтыг шалгана уу.",
      );
    } finally {
      menuRefreshInFlightRef.current = false;
    }
  }, [register?.branchId, register?.organizationId]);

  useEffect(() => {
    if (
      !register?.branchId ||
      !["welcome", "menu", "checkout"].includes(screen)
    ) {
      return;
    }

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshMenuProducts();
      }
    };
    const refreshTimer = window.setInterval(
      refreshWhenVisible,
      MENU_REFRESH_INTERVAL_MS,
    );

    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("online", refreshWhenVisible);
    return () => {
      window.clearInterval(refreshTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("online", refreshWhenVisible);
    };
  }, [refreshMenuProducts, register?.branchId, screen]);

  useEffect(() => {
    if (setupLoading || (screen !== "menu" && screen !== "checkout")) return;

    const reconciled = reconcileCartWithProducts(cart, products, orderMode);
    if (!reconciled.changed) return;

    setCart(reconciled.cart);
    if (reconciled.notice) setCatalogNotice(reconciled.notice);
  }, [cart, orderMode, products, screen, setupLoading]);

  useEffect(() => {
    if (!catalogNotice) return;
    const timer = window.setTimeout(() => setCatalogNotice(""), 8_000);
    return () => window.clearTimeout(timer);
  }, [catalogNotice]);

  const configuredCategoryCodes = useMemo(
    () => new Set(menuCategories.map((category) => category.code)),
    [menuCategories],
  );
  const resolveProductCategory = useCallback(
    (product: RestaurantPosProduct): Category =>
      product.menuCategory && configuredCategoryCodes.has(product.menuCategory)
        ? product.menuCategory
        : "OTHER",
    [configuredCategoryCodes],
  );

  const orderModeProducts = useMemo(
    () =>
      orderMode === "TO_GO"
        ? products.filter((product) => product.isTakeawayAvailable !== false)
        : products,
    [orderMode, products],
  );

  const visibleCategories = useMemo(() => {
    const present = new Set(orderModeProducts.map(resolveProductCategory));
    const configured = menuCategories
      .map((category) => category.code)
      .filter((category) => present.has(category));
    const hasOther = present.has("OTHER");
    return ["ALL", ...configured, ...(hasOther ? ["OTHER"] : [])];
  }, [menuCategories, orderModeProducts, resolveProductCategory]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<Category, number>([
      ["ALL", orderModeProducts.length],
    ]);
    orderModeProducts.forEach((product) => {
      const category = resolveProductCategory(product);
      counts.set(category, (counts.get(category) || 0) + 1);
    });
    return counts;
  }, [orderModeProducts, resolveProductCategory]);

  const categoryLabel = useCallback(
    (category: Category) => {
      if (category === "ALL") return "Бүгд";
      if (category === "OTHER") return "Бусад";
      return (
        menuCategories.find((item) => item.code === category)?.name || category
      );
    },
    [menuCategories],
  );

  useEffect(() => {
    if (!visibleCategories.includes(activeCategory)) {
      setActiveCategory("ALL");
    }
  }, [activeCategory, visibleCategories]);

  const visibleProducts = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("mn");
    return orderModeProducts.filter((product) => {
      const matchesCategory =
        activeCategory === "ALL" ||
        resolveProductCategory(product) === activeCategory;
      const matchesSearch =
        !normalizedQuery ||
        product.name.toLocaleLowerCase("mn").includes(normalizedQuery) ||
        product.sku.toLocaleLowerCase("mn").includes(normalizedQuery);
      return matchesCategory && matchesSearch;
    });
  }, [activeCategory, orderModeProducts, query, resolveProductCategory]);

  const cartQty = cart.reduce((sum, line) => sum + line.qty, 0);
  const pricedCart = createSelfServiceSaleLines(cart, paymentMethod === "CONTRACT" ? null : regularCustomer);
  const employeeNeedsCheck = Boolean(regularCustomer?.employeePrices &&
    cart.some((line) => regularCustomer.employeePrices?.[line.product.id] === undefined));
  const employeeLookupPending = !isCafe && hasEmployeePricing(user.organizationId) && paymentMethod !== "CONTRACT" &&
    (regularCustomerLoading || Boolean(regularCustomerPhone && (!regularCustomer || employeeNeedsCheck)));
  const packagingFee =
    orderMode === "TO_GO"
      ? calculateTakeawayPackagingFee(
          cart.map((line) => ({
            quantity: line.qty,
            unitFee: Number(line.product.takeawayPackagingFee || 0),
            isSoldByPiece: line.product.isSoldByPiece,
            pieceSmallPackSize: line.product.pieceSmallPackSize,
            pieceSmallPackFee: Number(line.product.pieceSmallPackFee || 0),
            pieceLargePackSize: line.product.pieceLargePackSize,
            pieceLargePackFee: Number(line.product.pieceLargePackFee || 0),
          })),
        )
      : 0;
  const { subtotal: cartSubtotal, discount: regularCustomerDiscount, total: cartTotal } =
    restaurantCartTotals(pricedCart, packagingFee);
  const zeroCostEmployeeSale = Boolean(regularCustomer?.employeePrices && paymentMethod !== "CONTRACT" && cartTotal === 0);
  const [deferredCards, setDeferredCards] = useState<DeferredCardCheckout[]>([]);
  const [terminalState, setTerminalState] = useState<{ registerId: string; block: MinuTerminalBlock | null } | null>(null);
  const [terminalReleaseAttemptId, setTerminalReleaseAttemptId] = useState<string | null>(null);
  const [terminalReleaseCredential, setTerminalReleaseCredential] = useState("");
  const [releasingTerminal, setReleasingTerminal] = useState(false);
  const [terminalReleaseNotice, setTerminalReleaseNotice] = useState("");
  const [deferredVersion, setDeferredVersion] = useState(0);
  const [checkingDeferredId, setCheckingDeferredId] = useState<string | null>(null);
  const [deferredCheckError, setDeferredCheckError] = useState("");
  const deferredCheckController = useRef<AbortController | null>(null);
  useEffect(() => {
    setCheckingDeferredId(null);
    setDeferredCheckError("");
    setTerminalReleaseNotice("");
    setTerminalReleaseAttemptId(null);
    setTerminalReleaseCredential("");
    return () => {
      deferredCheckController.current?.abort();
      deferredCheckController.current = null;
    };
  }, [register?.id]);
  const deferredRegisterRef = useRef(register?.id);
  const deferringCardRef = useRef(false);
  const activeDeferredScopeRef = useRef("");
  activeDeferredScopeRef.current = `${register?.id}:${pendingCardCheckout?.cardAttempt.attemptId}`;
  const [deferRetry, setDeferRetry] = useState(0);
  const deferRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (deferRetryTimer.current) clearTimeout(deferRetryTimer.current); }, []);
  useEffect(() => {
    if (deferredRegisterRef.current !== register?.id) { deferredRegisterRef.current = register?.id; setDeferredCards([]); }
    if (!register) return;
    let disposed = false;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await getDeferredRestaurantCards(register.id);
        if (!disposed) {
          setDeferredCards(result.checkouts.filter(item => item.kind === "SELF_SERVICE"));
          if (result.terminalBlock !== undefined) setTerminalState({ registerId: register.id, block: result.terminalBlock });
        }
      } catch { /* Preserve the queue across temporary network failures. */ }
      finally { loading = false; }
    };
    void load();
    const timer = window.setInterval(load, 15_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [register?.id, deferredVersion]);
  const cardProvider = getEffectiveCardProvider(register);
  const terminalStateKnown = Boolean(terminalState && terminalState.registerId === register?.id);
  const terminalBlock = terminalStateKnown ? terminalState?.block : null;
  const canShowTerminalRelease = Boolean(terminalBlock && !pendingCardCheckout);
  const deferredTerminalBusy = cardProvider === "MINU_AGENT" && terminalStateKnown
    ? Boolean(terminalBlock)
    : deferredCards.some(item => item.terminalId === register?.cardTerminalId && ["PENDING", "FAILED"].includes(item.status));
  const cardTerminalReady = Boolean(
    register?.cardEnabled &&
    !deferredTerminalBusy &&
    !releasingTerminal &&
    cardProvider &&
    (cardProvider === "ANDROID_PGW"
      ? register.terminalBridgeUrl
      : register.cardTerminalId),
  );
  const ebarimtReady = Boolean(
    DEMO_CASH_PAYMENT_ENABLED || register?.ebarimtEnabled,
  );

  const releasePreviousCardRequest = async () => {
    if (!register || !terminalBlock || releasingTerminal || submitting || pendingCardCheckout) return;
    if (terminalReleaseAttemptId !== terminalBlock.attemptId || !terminalReleaseCredential) return;
    setReleasingTerminal(true);
    setTerminalReleaseNotice("");
    setActionError("");
    try {
      await releaseRestaurantCardTerminal(register.id, terminalBlock.attemptId, terminalReleaseCredential);
      setTerminalReleaseAttemptId(null);
      setDeferredVersion(version => version + 1);
      setTerminalReleaseNotice("Терминал чөлөөлөгдлөө. Шинэ захиалгаар картаа ашиглаж болно.");
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "Терминалыг чөлөөлж чадсангүй.");
      setDeferredVersion(version => version + 1);
    } finally {
      setTerminalReleaseCredential("");
      setReleasingTerminal(false);
    }
  };

  const persistPendingQPayCheckout = useCallback(
    (checkout: PendingCheckout, resolvedOrderMode = orderMode) => {
      if (!register || !user.organizationId || !resolvedOrderMode) return;
      try {
        saveSelfServicePendingPayment({
          organizationId: user.organizationId,
          registerId: register.id,
          orderMode: resolvedOrderMode,
          paymentMethod: "QPAY",
          checkout,
        });
      } catch (error) {
        console.warn(
          "Could not persist pending self-service QPay payment",
          error,
        );
      }
    },
    [orderMode, register, user.organizationId],
  );

  const persistPendingCardCheckout = useCallback(
    (checkout: PendingCardCheckout, resolvedOrderMode = orderMode) => {
      if (!register || !user.organizationId || !resolvedOrderMode) return;
        saveSelfServicePendingPayment({
          organizationId: user.organizationId,
          registerId: register.id,
          orderMode: resolvedOrderMode,
          paymentMethod: "CARD",
          checkout,
        });
    },
    [orderMode, register, user.organizationId],
  );

  useEffect(() => {
    if (setupLoading || !register || restoredPendingPaymentRef.current) return;
    restoredPendingPaymentRef.current = true;

    const savedPayment = loadSelfServicePendingPayment();
    if (!savedPayment) return;
    if (
      savedPayment.organizationId !== user.organizationId ||
      savedPayment.registerId !== register.id
    ) {
      clearSelfServicePendingPayment();
      return;
    }

    setOrderMode(savedPayment.orderMode);
    setCart(savedPayment.checkout.lines);
    setRegularCustomer(savedPayment.checkout.regularCustomer || null);
    setRegularCustomerPhone(savedPayment.checkout.regularCustomer?.phone || "");
    setCompletedEbarimtBuyer(savedPayment.checkout.ebarimtBuyer);
    setEbarimtBuyerMode(savedPayment.checkout.ebarimtBuyer.type);
    setActionError("");

    if (savedPayment.paymentMethod === "CARD") {
      if (savedPayment.checkout.cardAttempt.status === "DECLINED") {
        setPaymentMethod("QPAY");
        setScreen("checkout");
        return;
      }
      setPaymentMethod("CARD");
      setPendingCardCheckout(savedPayment.checkout);
      setCardMessage(
        savedPayment.checkout.cardAttempt.status === "APPROVED"
          ? "Төлбөр баталгаажсан. Тасарсан захиалгыг сэргээж бүртгэж байна..."
          : "Терминалын төлөвийг сэргээж шалгаж байна...",
      );
      if (savedPayment.checkout.cardAttempt.status === "APPROVED") {
        autoRecoverCardAttemptRef.current =
          savedPayment.checkout.cardAttempt.attemptId;
      }
      setScreen("card");
      return;
    }

    setPaymentMethod("QPAY");
    setPendingCheckout(savedPayment.checkout);
    if (savedPayment.checkout.invoice.status === "PAID") {
      autoRecoverInvoiceRef.current = savedPayment.checkout.invoice.invoiceId;
    }
    setScreen("payment");
  }, [register, setupLoading, user.organizationId]);

  const lookupCompanyBuyer =
    useCallback(async (): Promise<EbarimtTinLookupResult> => {
      const normalizedRegNo = companyRegNo.replace(/\D/g, "");
      if (!/^\d{7}$/.test(normalizedRegNo)) {
        throw new Error("Байгууллагын регистр 7 оронтой байна");
      }
      if (companyLookup?.regNo === normalizedRegNo) return companyLookup;

      const requestId = ++companyLookupRequestRef.current;
      setCompanyLookupLoading(true);
      setCompanyLookupError("");
      try {
        const result = await lookupEbarimtTin(normalizedRegNo, register);
        if (requestId === companyLookupRequestRef.current) {
          setCompanyLookup(result);
        }
        return result;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Байгууллагын мэдээлэл шалгаж чадсангүй";
        if (requestId === companyLookupRequestRef.current) {
          setCompanyLookup(null);
          setCompanyLookupError(message);
        }
        throw new Error(message);
      } finally {
        if (requestId === companyLookupRequestRef.current) {
          setCompanyLookupLoading(false);
        }
      }
    }, [companyLookup, companyRegNo, register]);

  const verifyContractPin = async () => {
    if (!register || mealVerifying || isCafe) return;
    if (!selectedMealContractId || !/^\d{4}$/.test(mealPin)) {
      setActionError("Байгууллагаа сонгоод 4 оронтой PIN оруулна уу.");
      return;
    }
    setMealVerifying(true);
    setMealVerification(null);
    setActionError("");
    try {
      const verification = await verifyRestaurantMealContract({
        branchId: register.branchId,
        contractId: selectedMealContractId,
        pin: mealPin,
      });
      setMealVerification(verification);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Гэрээт байгууллагын PIN шалгаж чадсангүй.",
      );
    } finally {
      setMealVerifying(false);
    }
  };

  const resolveRegularCustomer = useCallback(
    async (phone: string, syncUi = false): Promise<CafeRegularCustomer> => {
      const normalizedPhone = phone.replace(/\D/g, "").slice(-8);
      if (!/^\d{8}$/.test(normalizedPhone)) {
        throw new Error("Утасны дугаар 8 оронтой байна");
      }
      if (!user.organizationId) {
        throw new Error("Байгууллагын мэдээлэл олдсонгүй");
      }

      if (syncUi) {
        setRegularCustomerLoading(true);
        setRegularCustomerError("");
      }
      try {
        const result = await lookupCafeRegularCustomer({
          organizationId: user.organizationId,
          phone: normalizedPhone,
          productIds: cart.map((line) => line.product.id),
        });
        if (!result.found) {
          throw new Error(`${discountProfileGenitive} бүртгэл олдсонгүй`);
        }
        if (syncUi) {
          setRegularCustomer(result.customer);
          setRegularCustomerPhone(result.customer.phone);
        }
        return result.customer;
      } catch (error) {
        if (syncUi) {
          setRegularCustomer(null);
          setRegularCustomerError(
            error instanceof Error
              ? error.message
              : `${discountProfileObject} шалгаж чадсангүй`,
          );
        }
        throw error;
      } finally {
        if (syncUi) setRegularCustomerLoading(false);
      }
    },
    [cart, discountProfileGenitive, discountProfileObject, user.organizationId],
  );

  useEffect(() => {
    if (ebarimtBuyerMode !== "B2B" || companyRegNo.length !== 7) return;
    if (companyLookup?.regNo === companyRegNo) return;
    if (companyLookupLoading) return;
    if (companyLookupError) return;

    const timer = window.setTimeout(() => {
      void lookupCompanyBuyer().catch(() => null);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    companyLookup?.regNo,
    companyLookupError,
    companyLookupLoading,
    companyRegNo,
    ebarimtBuyerMode,
    lookupCompanyBuyer,
  ]);

  const resolveEbarimtBuyer = async (): Promise<EbarimtBuyer> => {
    if (!ebarimtReady || ebarimtBuyerMode === "B2C") {
      return { type: "B2C" };
    }
    const company = await lookupCompanyBuyer();
    return {
      type: "B2B",
      regNo: company.regNo,
      tin: company.tin,
      name: company.name,
    };
  };

  const issueEbarimtForReceipt = useCallback(
    async (
      saleReceipt: PosReceipt,
      buyer: EbarimtBuyer,
      fallbackPayment: SalePaymentLine,
    ): Promise<PosReceipt> => {
      if (!ebarimtReady || saleReceipt.ebarimt?.status === "SUCCESS") {
        return saleReceipt;
      }

      setEbarimtSubmitting(true);
      try {
        const ebarimtPayload = await issueLocalEbarimtReceipt(
          saleReceipt,
          saleReceipt.paymentBreakdown?.length
            ? saleReceipt.paymentBreakdown
            : [fallbackPayment],
          register,
          buyer,
        );
        let finalReceipt: PosReceipt = {
          ...saleReceipt,
          ebarimt: mapEbarimtPayload(ebarimtPayload),
        };
        try {
          const saved = await attachEbarimtReceipt(
            saleReceipt.id,
            ebarimtPayload,
          );
          finalReceipt = {
            ...finalReceipt,
            ebarimt: saved.ebarimt || finalReceipt.ebarimt,
          };
        } catch (error) {
          console.warn(
            "Self-service eBarimt was issued but could not be attached to the sale",
            error,
          );
        }
        void sendLocalEbarimtData(register).catch((error) => {
          console.warn("Self-service eBarimt sendData failed", error);
        });
        return finalReceipt;
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "eBarimt баримт үүсгэж чадсангүй";

        if (
          DEMO_CASH_PAYMENT_ENABLED &&
          String(fallbackPayment.method).toUpperCase() === "CASH"
        ) {
          const testId = `TEST-${
            saleReceipt.receiptNo.replace(/[^a-z0-9]/gi, "").slice(-20) ||
            Date.now()
          }`;
          const testPayload: AttachEbarimtPayload = {
            status: "SUCCESS",
            billId: testId,
            receiptId: testId,
            qrData: [
              "MGLSTORE",
              "TEST_EBARIMT",
              testId,
              saleReceipt.grandTotal,
              buyer.type,
            ].join("|"),
            lottery: "TEST",
            date: new Date().toISOString(),
            receiptType: buyer.type,
            customerName: buyer.type === "B2B" ? buyer.name : null,
            customerTin: buyer.type === "B2B" ? buyer.tin : null,
            customerRegNo: buyer.type === "B2B" ? buyer.regNo : null,
            payload: { demo: true, posApiError: errorMessage },
          };
          console.warn(
            "Using a development-only test Ebarimt because PosAPI rejected the demo cash sale",
            error,
          );
          return {
            ...saleReceipt,
            ebarimt: mapEbarimtPayload(testPayload),
          };
        }

        const failedPayload: AttachEbarimtPayload = {
          status: "FAILED",
          error: errorMessage,
          receiptType: buyer.type,
          customerName: buyer.type === "B2B" ? buyer.name : null,
          customerTin: buyer.type === "B2B" ? buyer.tin : null,
          customerRegNo: buyer.type === "B2B" ? buyer.regNo : null,
        };
        await attachEbarimtReceipt(saleReceipt.id, failedPayload).catch(
          () => null,
        );
        return {
          ...saleReceipt,
          ebarimt: mapEbarimtPayload(failedPayload),
        };
      } finally {
        setEbarimtSubmitting(false);
      }
    },
    [ebarimtReady, register],
  );

  const retryEbarimt = async () => {
    if (!receipt || !ebarimtReady || ebarimtSubmitting) return;
    setSecondsToReset(30);
    const receiptPaymentMethod = String(receipt.paymentMethod).toUpperCase();
    const fallbackMethod =
      receiptPaymentMethod === "CASH"
        ? "CASH"
        : receiptPaymentMethod === "CARD"
          ? "CARD"
          : "QR";
    const nextReceipt = await issueEbarimtForReceipt(
      receipt,
      completedEbarimtBuyer,
      {
        method: fallbackMethod,
        amount: receipt.grandTotal,
      },
    );
    setReceipt(nextReceipt);
  };

  const resetOrder = useCallback(
    (options?: { reload?: boolean }) => {
      clearSelfServicePendingPayment();
      setScreen("welcome");
      setOrderMode(null);
      setActiveCategory("ALL");
      setQuery("");
      setCart([]);
      setPreviewProduct(null);
      setPaymentMethod("QPAY");
      setEbarimtBuyerMode("B2C");
      setCompanyRegNo("");
      setCompanyLookup(null);
      setCompanyLookupError("");
      setCompanyLookupLoading(false);
      setMealPin("");
      setMealVerification(null);
      setMealVerifying(false);
      setContractCheckoutResult(null);
      setRegularCustomerPhone("");
      setRegularCustomer(null);
      setRegularCustomerLoading(false);
      setRegularCustomerError("");
      setEbarimtSubmitting(false);
      setCompletedEbarimtBuyer({ type: "B2C" });
      setActionError("");
      setCatalogNotice("");
      setPendingCheckout(null);
      setPendingCardCheckout(null);
      setReceipt(null);
      setCompletedTicketNo("");
      setCompletedKitchenTicket(null);
      setKitchenPrintError("");
      setCardMessage("");
      setCardCancelRequested(false);
      setSecondsToReset(30);
      finalizedInvoiceRef.current = null;
      cancellingInvoiceRef.current = null;
      finalizedCardAttemptRef.current = null;
      autoRecoverCardAttemptRef.current = null;
      autoRecoverInvoiceRef.current = null;
      autoPrintedReceiptRef.current = null;
      autoPrintedKitchenTicketRef.current = null;
      if (options?.reload) void loadSetup();
    },
    [loadSetup],
  );

  useEffect(() => {
    return () => {
      if (cardPaymentRunRef.current) {
        cardPaymentRunRef.current.cancelled = true;
        cardPaymentRunRef.current.abortController.abort();
      }
    };
  }, []);

  const printCompletedReceipt = useCallback(
    (targetReceipt: PosReceipt) =>
      printThermalPosReceipt(targetReceipt, {
        organizationName: user.organizationName || "MGL Store",
        registerName: register?.label || register?.name || "Self service",
        orderLabel: orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах",
        ticketNo: formatRestaurantOrderNumber(
          completedTicketNo || targetReceipt.receiptNo,
          targetReceipt.id,
        ),
        qrMarkup: ebarimtQrRef.current?.querySelector("svg")?.outerHTML || "",
        splitOrderAndEbarimt: isCafe,
      }),
    [completedTicketNo, isCafe, orderMode, register, user.organizationName],
  );

  const printCompletedKitchenTicket = useCallback(async () => {
    if (!completedKitchenTicket || isCafe) return false;
    return printKitchenTicket({
      heading: "ГАЛ ТОГООНЫ ЗАХИАЛГА",
      organizationName: user.organizationName || "MGL Store",
      registerName:
        register?.branch.name ||
        register?.label ||
        register?.name ||
        "Self service",
      ticketNo: formatRestaurantOrderNumber(
        completedKitchenTicket.ticketNo,
        completedKitchenTicket.id,
      ),
      orderLabel: orderMode === "DINE_IN" ? "ЭНД ХЭРЭГЛЭХ" : "АВЧ ЯВАХ",
      createdAt: new Date().toLocaleString("mn-MN"),
      items: completedKitchenTicket.items
        .filter((item) => Number(item.qty) > 0)
        .map((item) => ({
          name: item.name,
          qty: Number(item.qty),
          note: item.note || undefined,
        })),
    });
  }, [
    completedKitchenTicket,
    isCafe,
    orderMode,
    register,
    user.organizationName,
  ]);

  useEffect(() => {
    if (isCafe || screen !== "success" || !completedKitchenTicket) return;
    const printKey = completedKitchenTicket.id;
    if (autoPrintedKitchenTicketRef.current === printKey) return;
    autoPrintedKitchenTicketRef.current = printKey;

    let cancelled = false;
    const run = async () => {
      try {
        const printed = await printCompletedKitchenTicket();
        if (!printed && !cancelled) {
          autoPrintedKitchenTicketRef.current = null;
        }
        if (!cancelled) setKitchenPrintError("");
      } catch (error) {
        if (cancelled) return;
        autoPrintedKitchenTicketRef.current = null;
        setKitchenPrintError(
          error instanceof Error
            ? error.message
            : "Гал тогооны захиалгыг хэвлэж чадсангүй.",
        );
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [completedKitchenTicket, isCafe, printCompletedKitchenTicket, screen]);

  useEffect(() => {
    if (!silentPrintEnabled || screen !== "success" || !receipt) {
      return;
    }
    const successfulEbarimt =
      receipt.ebarimt?.status === "SUCCESS" ? receipt.ebarimt : null;
    const printKey = successfulEbarimt
      ? successfulEbarimt.billId ||
        successfulEbarimt.receiptId ||
        `ebarimt-${receipt.id}`
      : `order-${receipt.id}-${receipt.receiptNo}`;
    if (autoPrintedReceiptRef.current === printKey) return;

    let timer: number | undefined;
    let attempts = 0;
    let cancelled = false;
    const printWhenQrIsReady = () => {
      if (cancelled) return;
      const waitingForQr =
        Boolean(successfulEbarimt?.qrData) &&
        !ebarimtQrRef.current?.querySelector("svg");
      if (waitingForQr && attempts < 20) {
        attempts += 1;
        timer = window.setTimeout(printWhenQrIsReady, 100);
        return;
      }
      autoPrintedReceiptRef.current = printKey;
      printCompletedReceipt(receipt);
    };
    timer = window.setTimeout(printWhenQrIsReady, 350);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [printCompletedReceipt, receipt, screen, silentPrintEnabled]);

  useEffect(() => {
    if (screen !== "success") return;
    setSecondsToReset(30);
    const timer = window.setInterval(() => {
      setSecondsToReset((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          resetOrder({ reload: true });
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetOrder, screen]);

  const chooseMode = (mode: OrderMode) => {
    if (submitting || deferringCardRef.current) return;
    setActionError("");
    setOrderMode(mode);
    setScreen("menu");
  };

  const addProduct = (product: RestaurantPosProduct) => {
    setActionError("");
    if (orderMode === "TO_GO" && product.isTakeawayAvailable === false) {
      setActionError("Энэ бүтээгдэхүүнийг авч явах боломжгүй");
      return;
    }
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id);
      if (existing) {
        if (existing.qty >= product.stockQty) return current;
        return current.map((line) =>
          line.product.id === product.id
            ? { ...line, qty: line.qty + 1 }
            : line,
        );
      }
      if (product.stockQty <= 0) return current;
      return [...current, { product, qty: 1 }];
    });
  };

  const changeQuantity = (productId: string, delta: number) => {
    setCart((current) =>
      current
        .map((line) =>
          line.product.id === productId
            ? {
                ...line,
                qty: Math.max(
                  0,
                  Math.min(line.product.stockQty, line.qty + delta),
                ),
              }
            : line,
        )
        .filter((line) => line.qty > 0),
    );
  };

  const openCheckout = () => {
    if (cart.length === 0) return;
    setActionError("");
    setScreen("checkout");
  };

  const cleanupDraftTicket = useCallback(
    async (checkout: Pick<PendingCheckout, "ticket" | "shiftId">) => {
      if (!register || checkout.ticket.status !== "OPEN") return;
      try {
        await saveRestaurantTicket({
          branchId: register.branchId,
          shiftId: checkout.shiftId,
          ticketId: checkout.ticket.id,
          source: "SELF_SERVICE",
          orderMode: orderMode || "TO_GO",
          lines: [],
        });
      } catch {
        // Draft cleanup is best-effort. The POS can clear it if it was changed elsewhere.
      }
    },
    [orderMode, register],
  );


  useEffect(() => {
    if (cardProvider !== "MINU_AGENT" || submitting || cardPaymentRunRef.current || deferringCardRef.current ||
        pendingCardCheckout?.cardAttempt.status !== "PENDING" || !register || !user.organizationId || !orderMode) return;
    const checkout = pendingCardCheckout;
    const snapshot = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), organizationId: user.organizationId,
      registerId: register.id, orderMode, paymentMethod: "CARD", checkout });
    deferringCardRef.current = true;
    void deferRestaurantCard(register.id, checkout.cardAttempt.attemptId, checkout.clientSaleId, snapshot)
      .then(record => {
        if (activeDeferredScopeRef.current !== `${register.id}:${checkout.cardAttempt.attemptId}`) return;
        setDeferredCards(previous => [...previous.filter(item => item.attemptId !== record.attemptId), record]);
        resetOrder();
        setDeferredVersion(value => value + 1);
        setCatalogNotice("Өмнөх захиалга хадгалагдсан. Төлбөрийг автоматаар шалгана. Дараагийн захиалгыг QR-аар төлж болно.");
      }).catch((error: unknown) => {
        setActionError(error instanceof Error ? error.message : "Захиалгыг хадгалж чадсангүй.");
        deferRetryTimer.current = setTimeout(() => setDeferRetry(value => value + 1), 5_000);
      }).finally(() => { deferringCardRef.current = false; });
  }, [cardProvider, submitting, pendingCardCheckout, register, user.organizationId, orderMode, resetOrder, deferRetry]);

  const authorizeCardPayment = async (
    amount: number,
    onAttemptChange: (attempt: CardAttempt) => void,
    saleIdentity: { clientSaleId: string; restaurantTicketId: string },
  ): Promise<CardAttempt> => {
    if (
      !register ||
      !user.organizationId ||
      !cardTerminalReady ||
      !cardProvider
    ) {
      throw new Error(
        "Картын терминал тохируулагдаагүй байна. Ресторан кассын тохиргооноос терминалаа холбоно уу.",
      );
    }

    const organizationId = user.organizationId;
    const run: CardPaymentRun = {
      abortController: new AbortController(),
      cancelled: false,
      terminalCancelRequested: false,
    };
    setCardCancelRequested(false);
    setCardWaitDeadline(null);
    if (cardPaymentRunRef.current) {
      cardPaymentRunRef.current.cancelled = true;
      cardPaymentRunRef.current.abortController.abort();
    }
    cardPaymentRunRef.current = run;
    const isCancelled = () =>
      run.cancelled || cardPaymentRunRef.current !== run;

    try {
      const terminalId = register.cardTerminalId || "terminal-1";
      const useClientBridge =
        cardProvider === "ANDROID_PGW" && Boolean(register.terminalBridgeUrl);
      const shouldSendBridgeUrl =
        Boolean(register.terminalBridgeUrl) &&
        cardProvider !== "MINU_AGENT" &&
        cardProvider !== "PUSH_ECR";

      setCardMessage(
        cardProvider === "ANDROID_PGW"
          ? "Картын терминал руу төлбөр илгээж байна..."
          : "Терминал дээр картаа уншуулна уу...",
      );

      const requestId = crypto.randomUUID();
      const initialAttempt: CardAttempt = { attemptId: requestId, amount, terminalId, status: "PENDING",
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      onAttemptChange(initialAttempt);
      const minuWaitDeadline = cardProvider === "MINU_AGENT" ? Date.now() + MINU_CARD_WAIT_MS : null;
      setCardWaitDeadline(minuWaitDeadline);
      let attempt: CardAttempt;
      const authorize = (signal: AbortSignal) => createRestaurantCardAttempt({
        signal,
        attemptId: requestId, saleIdentity,
        amount,
        terminalId,
        bridgeUrl: shouldSendBridgeUrl ? register.terminalBridgeUrl : null,
        registerId: register.id,
        organizationId,
        clientBridge: useClientBridge,
      });
      try {
        attempt = minuWaitDeadline === null
          ? await authorize(run.abortController.signal)
          : await withCardPaymentDeadline(authorize, minuWaitDeadline, run.abortController.signal);
      } catch (error: unknown) {
        if (error instanceof RestaurantPosApiError && (error.code === "CARD_PAYMENT_NOT_STARTED" || [400, 403, 404, 422].includes(error.status))) {
          onAttemptChange({ ...initialAttempt, status: "DECLINED" });
        }
        throw error;
      }
      onAttemptChange(attempt);
      if (isCancelled() && attempt.status !== "APPROVED") {
        throw new Error(CARD_PAYMENT_CANCELLED_MESSAGE);
      }

      let approvedAttempt = attempt;
      if (useClientBridge) {
        try {
          const bridgeResult = await chargeRestaurantClientBridge({
            bridgeUrl: register.terminalBridgeUrl!,
            attemptId: attempt.attemptId,
            amount,
            terminalId,
            signal: run.abortController.signal,
          });
          if (isCancelled()) {
            throw new Error(CARD_PAYMENT_CANCELLED_MESSAGE);
          }
          approvedAttempt = await submitRestaurantClientBridgeResult({
            attemptId: attempt.attemptId,
            result: bridgeResult,
          });
          onAttemptChange?.(approvedAttempt);
        } catch (error) {
          if (isCancelled()) {
            throw new Error(CARD_PAYMENT_CANCELLED_MESSAGE);
          }
          const message =
            error instanceof Error
              ? error.message
              : "Картын терминалтай холбогдож чадсангүй.";
          await submitRestaurantClientBridgeResult({
            attemptId: attempt.attemptId,
            result: { status: "FAILED", message },
          }).catch(() => null);
          if (run.terminalCancelRequested) {
            throw new Error(CARD_PAYMENT_CANCELLED_MESSAGE);
          }
          throw new Error(message);
        }
      } else if (minuWaitDeadline !== null) {
        approvedAttempt = await waitForMinuCardPayment({
          attempt, deadline: minuWaitDeadline, signal: run.abortController.signal,
          getStatus: getRestaurantCardAttemptStatus,
          onStatus: onAttemptChange,
        });
      } else {
        const maxPolls = LONG_RUNNING_CARD_PROVIDERS.has(cardProvider)
          ? 150
          : 8;
        const deadline = Date.now() + 90_000;
        for (let index = 0; index < maxPolls && Date.now() < deadline; index += 1) {
          if (approvedAttempt.status === "APPROVED") break;
          if (
            approvedAttempt.status === "DECLINED" ||
            approvedAttempt.status === "FAILED"
          ) {
            break;
          }
          if (isCancelled()) {
            throw new Error(CARD_PAYMENT_CANCELLED_MESSAGE);
          }
          await new Promise((resolve) => window.setTimeout(resolve, 800));
          if (isCancelled()) {
            throw new Error(CARD_PAYMENT_CANCELLED_MESSAGE);
          }
          approvedAttempt = await getRestaurantCardAttemptStatus(
            attempt.attemptId, AbortSignal.timeout(12_000),
          );
          onAttemptChange?.(approvedAttempt);
          if (approvedAttempt.status === "PENDING") {
            setCardMessage(
              run.terminalCancelRequested
                ? "POS дээр Буцах товч дарна уу."
                : "Терминал дээр картаа уншуулж төлбөрөө баталгаажуулна уу.",
            );
          }
        }
      }

      if (
        (isCancelled() || run.terminalCancelRequested) &&
        approvedAttempt.status !== "APPROVED"
      ) {
        throw new Error(CARD_PAYMENT_CANCELLED_MESSAGE);
      }

      if (approvedAttempt.status !== "APPROVED") {
        const message =
          approvedAttempt.status === "PENDING" || approvedAttempt.status === "FAILED"
            ? getSelfServiceCardConfirmation(approvedAttempt.status).message
            : approvedAttempt.message || "Картын төлбөр амжилтгүй боллоо.";
        throw new Error(message);
      }

      setCardMessage("Картын төлбөр баталгаажлаа. Захиалгыг бүртгэж байна...");
      return approvedAttempt;
    } finally {
      if (cardPaymentRunRef.current === run) {
        cardPaymentRunRef.current = null;
        setCardWaitDeadline(null);
      }
    }
  };

  const cancelCardPayment = () => {
    const run = cardPaymentRunRef.current;
    if (!run) {
      if (pendingCardCheckout?.cardAttempt.status === "PENDING") {
        setCardCancelRequested(true);
        setCardMessage("POS дээр Буцах товч дарна уу.");
      }
      return;
    }
    if (run.cancelled || run.terminalCancelRequested) return;
    run.terminalCancelRequested = true;
    setCardCancelRequested(true);
    setCardMessage("POS дээр Буцах товч дарна уу.");
  };

  const finalizeCardPayment = useCallback(
    async (checkout: PendingCardCheckout) => {
      if (
        finalizedCardAttemptRef.current === checkout.cardAttempt.attemptId ||
        !register ||
        !user.organizationId ||
        !orderMode
      ) {
        return;
      }

      finalizedCardAttemptRef.current = checkout.cardAttempt.attemptId;
      setSubmitting(true);
      setActionError("");
      setCardMessage("Картын төлбөр баталгаажлаа. Захиалгыг бүртгэж байна...");
      try {
        const saleReceipt = await createRestaurantCardSale({
          source: "SELF_SERVICE",
          shiftId: checkout.shiftId,
          branchId: register.branchId,
          registerId: register.id,
          organizationId: user.organizationId,
          restaurantTicketId: checkout.ticket.id,
          clientSaleId: checkout.clientSaleId,
          total: checkout.total,
          packagingFee: checkout.packagingFee,
          regularCustomerPhone: checkout.regularCustomer?.phone,
          employeePriceQuoteId: checkout.ticket.employeePriceQuoteId,
          note: `Өөртөө үйлчлэх касс · ${orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"}`,
          lines: createSelfServiceSaleLines(
            checkout.lines,
            checkout.regularCustomer,
          ),
          cardAttemptId: checkout.cardAttempt.attemptId,
          cardTransactionId: checkout.cardAttempt.transactionId,
        });
        clearSelfServicePendingPayment();

        setCompletedEbarimtBuyer(checkout.ebarimtBuyer);
        setCardMessage(
          ebarimtReady
            ? "Төлбөр баталгаажлаа. Ebarimt үүсгэж байна..."
            : "Төлбөр баталгаажлаа.",
        );
        const finalReceipt = await issueEbarimtForReceipt(
          saleReceipt,
          checkout.ebarimtBuyer,
          {
            method: "CARD",
            amount: checkout.total,
            attemptId: checkout.cardAttempt.attemptId,
            transactionId: checkout.cardAttempt.transactionId,
          },
        );

        setCompletedTicketNo(checkout.ticket.ticketNo);
        setCompletedKitchenTicket(checkout.ticket);
        setReceipt(finalReceipt);
        setPendingCardCheckout(null);
        setScreen("success");
      } catch (error) {
        finalizedCardAttemptRef.current = null;
        setActionError(
          error instanceof Error
            ? error.message
            : "Карт төлөгдсөн боловч захиалгыг бүртгэж чадсангүй.",
        );
        setCardMessage("Картын төлбөр баталгаажсан.");
        setScreen("card");
      } finally {
        setSubmitting(false);
      }
    },
    [
      ebarimtReady,
      issueEbarimtForReceipt,
      orderMode,
      register,
      user.organizationId,
    ],
  );


  const recheckDeferredOrder = async (record: DeferredCardCheckout) => {
    if (!register || deferredCheckController.current || ["APPROVED", "DECLINED"].includes(record.status)) return;
    const controller = new AbortController();
    deferredCheckController.current = controller;
    setCheckingDeferredId(record.attemptId);
    setDeferredCheckError("");
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    try {
      // Check the original authorization only. Never create a replacement charge.
      const attempt = await getRestaurantCardAttemptStatus(record.attemptId, controller.signal);
      if (controller.signal.aborted || deferredRegisterRef.current !== register.id) return;
      if (attempt.attemptId !== record.attemptId) throw new Error("Төлбөрийн хүсэлтийн дугаар тохирохгүй байна.");
      setDeferredCards(previous => previous.map(item => item.attemptId === record.attemptId &&
        !["APPROVED", "DECLINED"].includes(item.status)
        ? { ...item, status: attempt.status, transactionId: attempt.transactionId || null, message: attempt.message || null }
        : item));
      setDeferredVersion(value => value + 1);
    } catch {
      if (deferredCheckController.current === controller) {
        setDeferredCheckError("Төлбөрийн баталгаажуулалтыг шалгаж чадсангүй. Мөнгө суутгагдсан эсэх тодорхойгүй. Дахин шалгана уу.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (deferredCheckController.current === controller) {
        deferredCheckController.current = null;
        setCheckingDeferredId(null);
      }
    }
  };

  const restoreDeferredOrder = async (record: DeferredCardCheckout) => {
    if (!register || cart.length || submitting || pendingCardCheckout || deferringCardRef.current || !["APPROVED", "DECLINED"].includes(record.status)) return;
    deferringCardRef.current = true;
    setSubmitting(true);
    try {
      const saved = parseSelfServicePendingPayment(JSON.parse(record.snapshot));
      if (!saved || saved.paymentMethod !== "CARD" || saved.registerId !== register.id || saved.organizationId !== user.organizationId)
        throw new Error("Хадгалсан захиалгыг уншиж чадсангүй.");
      const checkout: PendingCardCheckout = { ...saved.checkout, cardAttempt: { ...saved.checkout.cardAttempt,
        status: record.status === "APPROVED" ? "APPROVED" : "DECLINED", transactionId: record.transactionId || undefined } };
      // Persist before removing a declined order from the server queue.
      saveSelfServicePendingPayment({ ...saved, checkout });
      if (record.status === "DECLINED") await acknowledgeDeferredRestaurantCard(register.id, record.attemptId);
      setOrderMode(saved.orderMode);
      setCart(checkout.lines);
      setRegularCustomer(checkout.regularCustomer || null);
      setRegularCustomerPhone(checkout.regularCustomer?.phone || "");
      setEbarimtBuyerMode(checkout.ebarimtBuyer.type);
      setCompletedEbarimtBuyer(checkout.ebarimtBuyer);
      setActionError("");
      if (record.status === "APPROVED") {
        setPendingCardCheckout(checkout);
        autoRecoverCardAttemptRef.current = record.attemptId;
        setPaymentMethod("CARD");
        setScreen("card");
      } else {
        await cleanupDraftTicket(checkout);
        setPendingCardCheckout(null);
        setPaymentMethod("QPAY");
        setScreen("checkout");
      }
      setDeferredVersion(value => value + 1);
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "Захиалгыг сэргээж чадсангүй.");
    } finally { deferringCardRef.current = false; setSubmitting(false); }
  };

  useEffect(() => {
    const attemptId = pendingCardCheckout?.cardAttempt.attemptId;
    if (
      !attemptId ||
      pendingCardCheckout.cardAttempt.status !== "APPROVED" ||
      autoRecoverCardAttemptRef.current !== attemptId ||
      submitting
    ) {
      return;
    }

    autoRecoverCardAttemptRef.current = null;
    void finalizeCardPayment(pendingCardCheckout);
  }, [finalizeCardPayment, pendingCardCheckout, submitting]);

  useEffect(() => {
    const checkout = pendingCardCheckout;
    const attemptId = checkout?.cardAttempt.attemptId;
    if (
      screen !== "card" ||
      cardProvider === "MINU_AGENT" ||
      !checkout ||
      !attemptId ||
      checkout.cardAttempt.status !== "PENDING" ||
      cardPaymentRunRef.current
    ) {
      return;
    }

    let disposed = false;
    let checking = false;
    const checkRecoveredAttempt = async () => {
      if (disposed || checking) return;
      checking = true;
      try {
        const nextAttempt = await getRestaurantCardAttemptStatus(attemptId);
        if (disposed) return;
        const nextCheckout: PendingCardCheckout = {
          ...checkout,
          cardAttempt: nextAttempt,
        };

        if (nextAttempt.status === "APPROVED") {
          persistPendingCardCheckout(nextCheckout);
          autoRecoverCardAttemptRef.current = attemptId;
          setPendingCardCheckout(nextCheckout);
          setActionError("");
          setCardMessage(
            "Төлбөр баталгаажсан. Тасарсан захиалгыг сэргээж бүртгэж байна...",
          );
          return;
        }

        if (
          nextAttempt.status === "DECLINED" ||
          nextAttempt.status === "FAILED"
        ) {
          clearSelfServicePendingPayment();
          setPendingCardCheckout(null);
          setActionError(
            nextAttempt.message ||
              "Картын төлбөр амжилтгүй болсон тул дахин оролдоно уу.",
          );
          setCardMessage("");
          setScreen("checkout");
          await cleanupDraftTicket(checkout);
          return;
        }

        setCardMessage("Терминалын хариуг автоматаар шалгаж байна...");
      } catch {
        if (!disposed) {
          setCardMessage(
            "Терминалын төлөвийг шалгах сүлжээ түр тасарсан. Автоматаар дахин оролдоно...",
          );
        }
      } finally {
        checking = false;
      }
    };

    void checkRecoveredAttempt();
    const timer = window.setInterval(checkRecoveredAttempt, 3_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [
    cleanupDraftTicket,
    pendingCardCheckout,
    persistPendingCardCheckout,
    screen,
    submitting,
  ]);

  const startPayment = async () => {
    if (
      !register ||
      !user.organizationId ||
      !orderMode ||
      cart.length === 0 ||
      submitting ||
      employeeLookupPending ||
      (paymentMethod === "CONTRACT" && (isCafe || !mealVerification))
    ) {
      return;
    }

    setSubmitting(true);
    setActionError("");
    setCardCancelRequested(false);
    let activeShift = shift;
    let savedTicket: RestaurantTicket | null = null;
    let recoverableCardCheckout: PendingCardCheckout | null = null;
    try {
      const isContractMeal = paymentMethod === "CONTRACT";
      const ebarimtBuyer: EbarimtBuyer = isContractMeal
        ? { type: "B2C" }
        : await resolveEbarimtBuyer();
      setCompletedEbarimtBuyer(ebarimtBuyer);
      const checkoutRegularCustomer =
        !isContractMeal && regularCustomer
          ? await resolveRegularCustomer(regularCustomer.phone)
          : null;
      if (checkoutRegularCustomer) {
        setRegularCustomer(checkoutRegularCustomer);
        setRegularCustomerPhone(checkoutRegularCustomer.phone);
      }
      if (!isContractMeal && employeePricesChanged(regularCustomer, checkoutRegularCustomer, cart.map((line) => line.product.id))) {
        throw new Error("Ажилтны үнэ шинэчлэгдлээ. Шинэ дүнг шалгаад төлбөрөө баталгаажуулна уу.");
      }
      const checkoutTotal = restaurantCartTotals(createSelfServiceSaleLines(cart, checkoutRegularCustomer), packagingFee).total;

      // Sales remain traceable in the POS data model, but kiosk users never
      // need to see or manually manage this internal session.
      if (
        !activeShift ||
        activeShift.status !== "OPEN" ||
        activeShift.registerId !== null
      ) {
        activeShift = await openRestaurantPosShift({
          branchId: register.branchId,
          openingCash: 0,
          source: "SELF_SERVICE",
        });
        setShift(activeShift);
      }

      savedTicket = await saveRestaurantTicket({
        branchId: register.branchId,
        shiftId: activeShift.id,
        source: "SELF_SERVICE",
        employeePricing: employeePricingSelection(checkoutRegularCustomer),
        orderMode,
        note: `Өөртөө үйлчлэх касс · ${orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"}`,
        lines: cart.map((line) => ({
          productId: line.product.id,
          qty: line.qty,
        })),
      });
      if (!savedTicket) throw new Error("Захиалгын ticket үүссэнгүй.");

      const clientSaleId = createClientSaleId();

      if (paymentMethod === "CONTRACT") {
        const contractCharge = await checkoutRestaurantContractMeal({
          branchId: register.branchId,
          shiftId: activeShift.id,
          ticketId: savedTicket.id,
          clientRequestId: clientSaleId,
          contractId: selectedMealContractId,
          pin: mealPin,
          note: `Өөртөө үйлчлэх касс · Гэрээт хоол · ${
            orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"
          }`,
        });
        clearSelfServicePendingPayment();
        setContractCheckoutResult(contractCharge);
        setCompletedTicketNo(contractCharge.ticketNo);
        setReceipt(null);
        setScreen("success");
        return;
      }

      if (zeroCostEmployeeSale || (paymentMethod === "CASH" && DEMO_CASH_PAYMENT_ENABLED)) {
        const saleReceipt = await createRestaurantCashSale({
          source: "SELF_SERVICE",
          shiftId: activeShift.id,
          branchId: register.branchId,
          registerId: register.id,
          organizationId: user.organizationId,
          restaurantTicketId: savedTicket.id,
          clientSaleId,
          total: checkoutTotal,
          packagingFee,
          regularCustomerPhone: checkoutRegularCustomer?.phone,
          employeePriceQuoteId: savedTicket.employeePriceQuoteId,
          note: `Өөртөө үйлчлэх касс · ${zeroCostEmployeeSale ? "Ажилтны үнэ" : "Тест борлуулалт"} · ${
            orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"
          }`,
          lines: createSelfServiceSaleLines(cart, checkoutRegularCustomer),
        });
        setCompletedEbarimtBuyer(ebarimtBuyer);
        const finalReceipt = await issueEbarimtForReceipt(
          saleReceipt,
          ebarimtBuyer,
          { method: "CASH", amount: checkoutTotal },
        );
        setCompletedTicketNo(savedTicket.ticketNo);
        setCompletedKitchenTicket(savedTicket);
        setReceipt(finalReceipt);
        setScreen("success");
        return;
      }

      if (paymentMethod === "CARD") {
        setScreen("card");
        const cardCheckoutBase = {
          ticket: savedTicket,
          clientSaleId,
          shiftId: activeShift.id,
          total: checkoutTotal,
          packagingFee,
          lines: cart.map((line) => ({ ...line })),
          regularCustomer: checkoutRegularCustomer,
          ebarimtBuyer,
        };
        const cardAttempt = await authorizeCardPayment(
          checkoutTotal,
          (nextAttempt) => {
            const nextCheckout: PendingCardCheckout = {
              ...cardCheckoutBase,
              cardAttempt: nextAttempt,
            };
            recoverableCardCheckout = nextCheckout;
            if (
              nextAttempt.status === "PENDING" ||
              nextAttempt.status === "APPROVED"
            ) {
              persistPendingCardCheckout(nextCheckout);
              setPendingCardCheckout(nextCheckout);
            } else {
              clearSelfServicePendingPayment();
              setPendingCardCheckout(null);
            }
          },
          { clientSaleId, restaurantTicketId: savedTicket.id },
        );
        const cardCheckout: PendingCardCheckout = {
          ...cardCheckoutBase,
          cardAttempt,
        };
        recoverableCardCheckout = cardCheckout;
        persistPendingCardCheckout(cardCheckout);
        setPendingCardCheckout(cardCheckout);
        await finalizeCardPayment(cardCheckout);
        return;
      }

      const invoice = await createRestaurantQPayInvoice({
        amount: checkoutTotal,
        registerId: register.id,
        organizationId: user.organizationId,
      });
      const checkout: PendingCheckout = {
        ticket: savedTicket,
        invoice,
        clientSaleId,
        shiftId: activeShift.id,
        total: checkoutTotal,
        packagingFee,
        lines: cart.map((line) => ({ ...line })),
        regularCustomer: checkoutRegularCustomer,
        ebarimtBuyer,
      };
      persistPendingQPayCheckout(checkout);
      setPendingCheckout(checkout);
      setScreen("payment");
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : paymentMethod === "CARD"
            ? "Картын төлбөр хийж чадсангүй."
            : paymentMethod === "CONTRACT"
              ? "Гэрээт хоолны захиалгыг бүртгэж чадсангүй."
              : paymentMethod === "CASH"
                ? "Тест борлуулалт үүсгэж чадсангүй."
                : "Minu төлбөр үүсгэж чадсангүй.";
      const cardPaymentCancelled =
        paymentMethod === "CARD" &&
        errorMessage === CARD_PAYMENT_CANCELLED_MESSAGE;
      const keepCardRecovery =
        paymentMethod === "CARD" &&
        recoverableCardCheckout?.cardAttempt.status === "PENDING";
      let showTerminalRelease = false;
      if (paymentMethod === "CARD" && cardProvider === "MINU_AGENT" &&
          error instanceof RestaurantPosApiError && error.status === 409 &&
          error.code === "CARD_PAYMENT_NOT_STARTED") {
        const previous = await getDeferredRestaurantCards(register.id).catch(() => null);
        if (previous?.terminalBlock) {
          setTerminalState({ registerId: register.id, block: previous.terminalBlock });
          showTerminalRelease = true;
        }
        setDeferredVersion(version => version + 1);
      }
      setActionError(cardPaymentCancelled || showTerminalRelease ? "" : errorMessage);
      if (paymentMethod === "CARD") {
        if (keepCardRecovery && recoverableCardCheckout) {
          persistPendingCardCheckout(recoverableCardCheckout);
          setPendingCardCheckout(recoverableCardCheckout);
          setCardMessage(
            "Терминалын хариу тасарсан байна. Төлөвийг автоматаар дахин шалгаж байна...",
          );
          setScreen("card");
        } else {
          clearSelfServicePendingPayment();
          setPendingCardCheckout(null);
          setScreen("checkout");
        }
      }
      if (savedTicket && activeShift && !keepCardRecovery) {
        await cleanupDraftTicket({
          ticket: savedTicket,
          shiftId: activeShift.id,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const finalizePayment = useCallback(
    async (
      checkout: PendingCheckout,
      paidInvoice: RestaurantPosQPayInvoice,
    ) => {
      if (
        finalizedInvoiceRef.current === paidInvoice.invoiceId ||
        !register ||
        !user.organizationId ||
        !orderMode
      ) {
        return;
      }

      finalizedInvoiceRef.current = paidInvoice.invoiceId;
      setSubmitting(true);
      setActionError("");
      try {
        const saleReceipt = await createRestaurantQPaySale({
          source: "SELF_SERVICE",
          shiftId: checkout.shiftId,
          branchId: register.branchId,
          registerId: register.id,
          organizationId: user.organizationId,
          restaurantTicketId: checkout.ticket.id,
          clientSaleId: checkout.clientSaleId,
          total: checkout.total,
          packagingFee: checkout.packagingFee,
          regularCustomerPhone: checkout.regularCustomer?.phone,
          employeePriceQuoteId: checkout.ticket.employeePriceQuoteId,
          qpayInvoiceId: paidInvoice.invoiceId,
          note: `Өөртөө үйлчлэх касс · ${orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"}`,
          lines: createSelfServiceSaleLines(
            checkout.lines,
            checkout.regularCustomer,
          ),
        });
        clearSelfServicePendingPayment();

        setCompletedEbarimtBuyer(checkout.ebarimtBuyer);
        const finalReceipt = await issueEbarimtForReceipt(
          saleReceipt,
          checkout.ebarimtBuyer,
          {
            method: "QR",
            amount: checkout.total,
            invoiceId: paidInvoice.invoiceId,
          },
        );

        setReceipt(finalReceipt);
        setCompletedTicketNo(checkout.ticket.ticketNo);
        setCompletedKitchenTicket(checkout.ticket);
        setPendingCheckout((current) =>
          current
            ? { ...current, invoice: { ...current.invoice, ...paidInvoice } }
            : current,
        );
        setScreen("success");
      } catch (error) {
        finalizedInvoiceRef.current = null;
        setActionError(
          error instanceof Error
            ? error.message
            : "Төлбөрийг борлуулалт болгон бүртгэж чадсангүй.",
        );
      } finally {
        setSubmitting(false);
      }
    },
    [issueEbarimtForReceipt, orderMode, register, user.organizationId],
  );

  useEffect(() => {
    const invoiceId = pendingCheckout?.invoice.invoiceId;
    if (
      !invoiceId ||
      pendingCheckout.invoice.status !== "PAID" ||
      autoRecoverInvoiceRef.current !== invoiceId ||
      submitting
    ) {
      return;
    }

    autoRecoverInvoiceRef.current = null;
    void finalizePayment(pendingCheckout, pendingCheckout.invoice);
  }, [finalizePayment, pendingCheckout, submitting]);

  const checkPayment = useCallback(
    async (silent = false) => {
      if (!pendingCheckout || pendingCheckout.invoice.status !== "PENDING") {
        return;
      }
      const invoiceId = pendingCheckout.invoice.invoiceId;
      if (cancellingInvoiceRef.current === invoiceId) return;
      if (!silent) setCheckingPayment(true);
      try {
        const status = await getRestaurantQPayInvoiceStatus(invoiceId, {
          refreshProvider: !silent,
        });
        if (cancellingInvoiceRef.current === invoiceId) return;
        const nextInvoice = { ...pendingCheckout.invoice, ...status };
        const nextCheckout = { ...pendingCheckout, invoice: nextInvoice };
        persistPendingQPayCheckout(nextCheckout);
        if (nextInvoice.status === "PAID") {
          setPendingCheckout(nextCheckout);
          await finalizePayment(nextCheckout, nextInvoice);
        } else if (nextInvoice.status === "EXPIRED") {
          setPendingCheckout(nextCheckout);
          setActionError(
            "QR төлбөрийн хугацаа дууслаа. Доорх товчоор шинэ QR үүсгэнэ үү.",
          );
        }
      } catch (error) {
        if (!silent) {
          setActionError(
            error instanceof Error
              ? error.message
              : "Төлбөрийн төлөв шалгаж чадсангүй.",
          );
        }
      } finally {
        if (!silent) setCheckingPayment(false);
      }
    },
    [finalizePayment, pendingCheckout, persistPendingQPayCheckout],
  );

  useEffect(() => {
    if (!pendingCheckout || pendingCheckout.invoice.status !== "PENDING")
      return;
    void checkPayment(true);
    const timer = window.setInterval(() => void checkPayment(true), 3000);
    return () => window.clearInterval(timer);
  }, [checkPayment, pendingCheckout]);

  const retryPayment = async () => {
    if (!pendingCheckout || !register || !user.organizationId || submitting)
      return;
    setSubmitting(true);
    setActionError("");
    try {
      const invoice = await createRestaurantQPayInvoice({
        amount: pendingCheckout.total,
        registerId: register.id,
        organizationId: user.organizationId,
      });
      finalizedInvoiceRef.current = null;
      const nextCheckout = { ...pendingCheckout, invoice };
      persistPendingQPayCheckout(nextCheckout);
      setPendingCheckout(nextCheckout);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Шинэ QR үүсгэж чадсангүй.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const leaveExpiredPayment = async () => {
    if (!pendingCheckout || pendingCheckout.invoice.status === "PENDING")
      return;
    setSubmitting(true);
    await cleanupDraftTicket(pendingCheckout);
    clearSelfServicePendingPayment();
    setPendingCheckout(null);
    setActionError("");
    setScreen("menu");
    setSubmitting(false);
  };

  const returnToMenuFromPayment = async () => {
    if (!pendingCheckout || submitting || checkingPayment) return;
    if (pendingCheckout.invoice.status !== "PENDING") {
      await leaveExpiredPayment();
      return;
    }

    setSubmitting(true);
    setActionError("");
    const invoiceId = pendingCheckout.invoice.invoiceId;
    cancellingInvoiceRef.current = invoiceId;
    try {
      await cancelRestaurantQPayInvoice(invoiceId);
      await cleanupDraftTicket(pendingCheckout);
      clearSelfServicePendingPayment();
      finalizedInvoiceRef.current = null;
      setPendingCheckout(null);
      setScreen("menu");
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "QR төлбөрийг цуцалж чадсангүй.",
      );
    } finally {
      if (cancellingInvoiceRef.current === invoiceId) {
        cancellingInvoiceRef.current = null;
      }
      setSubmitting(false);
    }
  };

  const requestFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  };

  if (setupLoading || setupError || !register) {
    return (
      <SetupState
        loading={setupLoading}
        error={setupError}
        onRetry={() => void loadSetup()}
      />
    );
  }

  if (screen === "welcome") {
    return (
      <main className="relative flex min-h-[100dvh] flex-col overflow-hidden bg-[#f4f5f1] text-[#10221c]">
        <div className="pointer-events-none absolute -left-24 top-1/3 h-80 w-80 rounded-full bg-[#dcece3] blur-3xl" />
        <div className="pointer-events-none absolute -right-20 bottom-10 h-96 w-96 rounded-full bg-[#f7e7ba] blur-3xl" />

        <header className="relative z-10 flex items-center justify-between px-6 py-5 sm:px-10">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#11231d] text-white shadow-lg shadow-emerald-950/15">
              <Store className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-black tracking-tight">
                {user.organizationName || "MGL Store"}
              </p>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">
                {isCafe
                  ? "coffee shop · self service"
                  : "restaurant · self service"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!isCafe ? <KitchenPrinterSettingsButton /> : null}
            <button
              type="button"
              onClick={requestFullscreen}
              className="grid h-11 w-11 place-items-center rounded-2xl border border-black/5 bg-white/80 text-slate-500 transition hover:text-slate-950"
              aria-label="Бүтэн дэлгэц"
            >
              <Expand className="h-5 w-5" />
            </button>
            <Link
              href="/dashboard"
              className="grid h-11 w-11 place-items-center rounded-2xl border border-black/5 bg-white/80 text-slate-500 transition hover:text-slate-950"
              aria-label="Удирдлага руу буцах"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </div>
        </header>

        {deferredCards.length > 0 && <section aria-label="Хүлээгдэж буй захиалга" className="relative z-10 mx-6 rounded-xl border border-amber-200 bg-amber-50 p-3 text-center text-sm text-amber-950">
          <p>Өмнөх {deferredCards.length} захиалга тусад нь хадгалагдсан. Шинэ захиалгыг QR-аар төлж болно.</p>
          <div className="mt-2 flex max-h-64 flex-wrap justify-center gap-2 overflow-y-auto">{deferredCards.map(record => {
            const confirmation = getSelfServiceCardConfirmation(record.status, record.message);
            const checking = checkingDeferredId === record.attemptId;
            return <div key={record.attemptId} className="max-w-sm rounded-lg border border-amber-300 bg-white px-3 py-2">
              <p>{formatMoney(record.amount)} · {new Date(record.createdAt).toLocaleString("mn-MN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Ulaanbaatar" })}</p>
              <p className="mt-1 font-bold">{confirmation.title}</p>
              {confirmation.message && <p className="mt-1 text-xs">{confirmation.message}</p>}
              <button type="button"
                disabled={confirmation.unresolved ? checkingDeferredId !== null : submitting || cart.length > 0 || Boolean(pendingCardCheckout)}
                onClick={() => void (confirmation.unresolved ? recheckDeferredOrder(record) : restoreDeferredOrder(record))}
                className="mt-2 rounded-lg border border-amber-300 px-3 py-2 font-semibold disabled:opacity-60"
                aria-busy={checking}>
                {checking ? "Шалгаж байна…" : confirmation.action}
              </button>
            </div>;
          })}</div>
          {deferredCheckError && <p role="alert" className="mt-2 text-rose-800">{deferredCheckError}</p>}
        </section>}

        <section className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-5 pb-16 pt-4 sm:px-10">
          <div className="mb-10 text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#13795b]/10 bg-white/80 px-4 py-2 text-xs font-black text-[#13795b] shadow-sm">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {register.branch.name} · Касс бэлэн
            </span>
            <h1 className="mt-6 text-4xl font-black tracking-[-0.045em] sm:text-6xl">
              Тавтай морилно уу
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-base font-semibold leading-7 text-slate-500 sm:text-lg">
              {isCafe
                ? "Кофе, уух зүйлээ сонгоод захиалгаа өөрөө хийгээрэй."
                : "Захиалгын төрлөө сонгоод бүтээгдэхүүнээ өөрөө захиалаарай."}
            </p>
          </div>

          <div className="grid w-full max-w-3xl gap-4 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => chooseMode("DINE_IN")}
              className="group relative flex min-h-56 flex-col items-center justify-center overflow-hidden rounded-[32px] bg-[#11231d] p-8 text-white shadow-[0_28px_60px_rgba(16,34,28,0.24)] transition duration-300 hover:-translate-y-1 hover:bg-[#173229] active:scale-[0.99]"
            >
              <span className="absolute -right-12 -top-12 h-40 w-40 rounded-full bg-emerald-400/10" />
              <span className="grid h-20 w-20 place-items-center rounded-[24px] bg-white/10 transition group-hover:scale-105">
                <Utensils className="h-9 w-9" />
              </span>
              <span className="mt-6 text-2xl font-black">Энд хэрэглэх</span>
              <span className="mt-2 text-sm font-semibold text-white/55">
                {isCafe ? "Эндээ тухтай ууж, хэрэглэнэ" : "Эндээ тухтай иднэ"}
              </span>
              <ChevronRight className="absolute bottom-7 right-7 h-6 w-6 text-white/35" />
            </button>

            <button
              type="button"
              onClick={() => chooseMode("TO_GO")}
              className="group relative flex min-h-56 flex-col items-center justify-center overflow-hidden rounded-[32px] bg-[#d9a62e] p-8 text-[#172219] shadow-[0_28px_60px_rgba(217,166,46,0.24)] transition duration-300 hover:-translate-y-1 hover:bg-[#e2b440] active:scale-[0.99]"
            >
              <span className="absolute -left-12 -top-12 h-40 w-40 rounded-full bg-white/15" />
              <span className="grid h-20 w-20 place-items-center rounded-[24px] bg-white/25 transition group-hover:scale-105">
                <ShoppingBag className="h-9 w-9" />
              </span>
              <span className="mt-6 text-2xl font-black">Авч явах</span>
              <span className="mt-2 text-sm font-semibold text-black/50">
                Бэлэн болмогц авч явна
              </span>
              <ChevronRight className="absolute bottom-7 right-7 h-6 w-6 text-black/30" />
            </button>
          </div>

          {actionError ? (
            <div className="mt-6 max-w-xl rounded-2xl border border-rose-200 bg-white px-5 py-3 text-center text-sm font-bold text-rose-700 shadow-sm">
              {actionError}
            </div>
          ) : null}
        </section>
      </main>
    );
  }

  if (screen === "card") {
    const cardPaymentPending =
      submitting || pendingCardCheckout?.cardAttempt.status === "PENDING";
    const cardConfirmation = getSelfServiceCardConfirmation(pendingCardCheckout?.cardAttempt.status);
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[#11231d] px-5 py-10 text-white">
        <section className="w-full max-w-xl text-center">
          <div className="relative mx-auto grid h-28 w-28 place-items-center rounded-[32px] bg-white/10 text-[#f4c34f]">
            {cardPaymentPending ? (
              <span className="absolute inset-0 animate-ping rounded-[32px] border border-[#f4c34f]/30" />
            ) : null}
            <CreditCard className="h-14 w-14" strokeWidth={1.7} />
          </div>
          <p className="mt-8 text-xs font-black uppercase tracking-[0.22em] text-[#f4c34f]">
            Картын төлбөр
          </p>
          <h1 className="mt-3 text-4xl font-black tracking-tight">
            {cardPaymentPending && submitting ? "Картаа уншуулна уу" : cardConfirmation.title}
          </h1>
          <p className="mx-auto mt-4 max-w-md text-base font-semibold leading-7 text-white/55">
            {cardConfirmation.unresolved && !submitting ? cardConfirmation.message : cardMessage || "Терминалын дэлгэц дээрх зааврыг дагана уу."}
          </p>
          {cardWaitDeadline !== null && <CardPaymentCountdown key={cardWaitDeadline}
            deadline={cardWaitDeadline} className="mt-6 text-[#f4c34f]" />}
          <p className="mt-8 text-4xl font-black text-[#f4c34f]">
            {formatMoney(pendingCardCheckout?.total || cartTotal)}
          </p>

          {actionError ? (
            <div className="mx-auto mt-7 max-w-md rounded-2xl border border-rose-300/20 bg-rose-300/10 px-5 py-4 text-sm font-bold leading-6 text-rose-100">
              {actionError}
            </div>
          ) : null}

          {cardPaymentPending ? (
            <div className="mt-8 flex flex-col items-center gap-4">
              <div className="inline-flex items-center gap-3 rounded-full bg-white/10 px-5 py-3 text-sm font-black text-white/70">
                <Loader2 className="h-5 w-5 animate-spin text-[#f4c34f]" />
                Терминалын хариуг хүлээж байна
              </div>
              {pendingCardCheckout?.cardAttempt.status !== "APPROVED" ? (
                <div className="flex flex-col items-center gap-3">
                  <button
                    type="button"
                    onClick={cancelCardPayment}
                    disabled={cardCancelRequested}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-6 text-sm font-black text-white/75 transition hover:bg-white/10 disabled:cursor-wait disabled:opacity-50"
                  >
                    <ArrowLeft className="h-5 w-5" />
                    Цуцлах · Захиалга руу буцах
                  </button>
                  <p className="max-w-sm text-xs font-semibold leading-5 text-white/45">
                    Хариу ирэхгүй бол захиалгыг хадгалж, дараагийн үйлчлүүлэгчид кассыг автоматаар чөлөөлнө.
                  </p>
                </div>
              ) : null}
            </div>
          ) : pendingCardCheckout?.cardAttempt.status === "APPROVED" ? (
            <button
              type="button"
              onClick={() => void finalizeCardPayment(pendingCardCheckout)}
              className="mt-8 inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#f4c34f] px-8 text-sm font-black text-[#172219]"
            >
              <RefreshCw className="h-5 w-5" />
              Захиалгыг дахин бүртгэх
            </button>
          ) : null}
        </section>
      </main>
    );
  }

  if (screen === "payment" && pendingCheckout) {
    const expired = pendingCheckout.invoice.status === "EXPIRED";
    const paid = pendingCheckout.invoice.status === "PAID";
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[#eef1ed] px-5 py-8 text-[#10221c]">
        <section className="w-full max-w-4xl overflow-hidden rounded-[36px] bg-white shadow-[0_32px_100px_rgba(16,34,28,0.13)]">
          <div className="grid lg:grid-cols-[1.05fr_0.95fr]">
            <div className="flex flex-col items-center justify-center bg-[#11231d] p-8 text-center text-white sm:p-12">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-white/10">
                <QrCode className="h-7 w-7" />
              </span>
              <h1 className="mt-5 text-3xl font-black tracking-tight">
                QR код уншуулна уу
              </h1>
              <p className="mt-3 max-w-sm text-sm font-semibold leading-6 text-white/55">
                Банкны апп-аараа QR кодыг уншуулж төлбөрөө баталгаажуулна уу.
              </p>

              <div className="mt-7 rounded-[28px] bg-white p-4 shadow-2xl">
                <QrGenerator
                  value={pendingCheckout.invoice.qrText}
                  size={260}
                  level="M"
                  className="h-auto w-[min(60vw,260px)]"
                />
              </div>
              <div className="mt-6 flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-xs font-black text-white/70">
                {expired ? (
                  <Clock3 className="h-4 w-4 text-amber-300" />
                ) : paid ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                ) : (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-300" />
                )}
                {expired
                  ? "Хугацаа дууссан"
                  : paid
                    ? "Төлбөр баталгаажсан"
                    : "Төлбөр хүлээж байна"}
              </div>
            </div>

            <div className="flex flex-col justify-center p-7 sm:p-10">
              <p className="text-xs font-black uppercase tracking-[0.2em] text-[#13795b]">
                Төлөх дүн
              </p>
              <p className="mt-2 text-4xl font-black tracking-tight">
                {formatMoney(pendingCheckout.total)}
              </p>
              <div className="mt-7 space-y-3 border-y border-slate-100 py-5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-semibold text-slate-500">Захиалга</span>
                  <span className="font-black">
                    {formatRestaurantOrderNumber(
                      pendingCheckout.ticket.ticketNo,
                      pendingCheckout.ticket.id,
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-semibold text-slate-500">Төрөл</span>
                  <span className="font-black">
                    {orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-semibold text-slate-500">
                    Барааны тоо
                  </span>
                  <span className="font-black">{cartQty}</span>
                </div>
              </div>

              {actionError ? (
                <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold leading-5 text-rose-700">
                  {actionError}
                </div>
              ) : null}

              <button
                type="button"
                onClick={() =>
                  paid
                    ? void finalizePayment(
                        pendingCheckout,
                        pendingCheckout.invoice,
                      )
                    : void checkPayment(false)
                }
                disabled={checkingPayment || submitting || expired}
                className="mt-6 inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#d9a62e] px-5 text-sm font-black text-[#172219] transition hover:bg-[#e2b440] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {checkingPayment || submitting ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Check className="h-5 w-5" />
                )}
                {paid ? "Захиалга бүртгэх" : "Төлбөр шалгах"}
              </button>

              {!paid && !expired ? (
                <button
                  type="button"
                  onClick={() => void returnToMenuFromPayment()}
                  disabled={checkingPayment || submitting}
                  className="mt-3 inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 text-sm font-black text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Буцах · Захиалгаа өөрчлөх
                </button>
              ) : null}

              {expired ? (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => void leaveExpiredPayment()}
                    disabled={submitting}
                    className="h-12 rounded-2xl border border-slate-200 text-sm font-black text-slate-600"
                  >
                    Буцах
                  </button>
                  <button
                    type="button"
                    onClick={() => void retryPayment()}
                    disabled={submitting}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#11231d] text-sm font-black text-white"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Шинэ QR авах
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (screen === "success" && contractCheckoutResult) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[#11231d] px-5 py-10 text-white">
        <section className="w-full max-w-xl text-center">
          <div className="mx-auto grid h-28 w-28 place-items-center rounded-full bg-emerald-400 text-[#10221c] shadow-[0_0_0_16px_rgba(52,211,153,0.08)]">
            <BadgeCheck className="h-14 w-14" strokeWidth={2.5} />
          </div>
          <h1 className="mt-9 text-4xl font-black tracking-tight sm:text-5xl">
            Захиалга бүртгэгдлээ
          </h1>
          <p className="mx-auto mt-4 max-w-md text-base font-semibold leading-7 text-white/60">
            Захиалга гал тогоонд илгээгдэж, байгууллагын сарын хоолны тооцоонд
            нэмэгдлээ.
          </p>

          <div className="mx-auto mt-8 rounded-[32px] bg-white p-7 text-[#10221c] shadow-2xl">
            <p className="text-xs font-black uppercase tracking-[0.2em] text-slate-400">
              Захиалгын дугаар
            </p>
            <p className="mt-2 text-4xl font-black tracking-tight">
              {formatRestaurantOrderNumber(
                contractCheckoutResult.ticketNo,
                contractCheckoutResult.id,
              )}
            </p>
            <div className="mt-6 space-y-3 border-t border-dashed border-slate-200 pt-5 text-sm">
              <div className="flex justify-between gap-4">
                <span className="font-semibold text-slate-500">
                  Байгууллага
                </span>
                <span className="text-right font-black">
                  {contractCheckoutResult.companyName}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="font-semibold text-slate-500">
                  Сарын тооцоонд
                </span>
                <span className="text-lg font-black">
                  {formatMoney(contractCheckoutResult.amount)}
                </span>
              </div>
            </div>
            <p className="mt-5 rounded-xl bg-emerald-50 px-4 py-3 text-xs font-bold leading-5 text-emerald-800">
              Одоо төлбөр болон Ebarimt үүсээгүй.
            </p>
          </div>

          <button
            type="button"
            onClick={() => resetOrder({ reload: true })}
            className="mt-8 inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#d9a62e] px-8 text-sm font-black text-[#172219] transition hover:bg-[#e2b440]"
          >
            Шинэ захиалга
            <ChevronRight className="h-5 w-5" />
          </button>
          <p className="mt-4 text-xs font-bold text-white/35">
            {secondsToReset} секундийн дараа эхлэх дэлгэц рүү шилжинэ
          </p>
        </section>
      </main>
    );
  }

  if (screen === "success" && receipt) {
    const ebarimt = receipt.ebarimt;
    const ebarimtSucceeded = ebarimt?.status === "SUCCESS";
    const isDemoEbarimt = ebarimt?.billId?.startsWith("TEST-") === true;
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[#11231d] px-5 py-10 text-white">
        <section className="w-full max-w-4xl text-center">
          <div className="mx-auto grid h-28 w-28 place-items-center rounded-full bg-emerald-400 text-[#10221c] shadow-[0_0_0_16px_rgba(52,211,153,0.08)]">
            <CheckCircle2 className="h-14 w-14" strokeWidth={2.5} />
          </div>
          <h1 className="mt-9 text-4xl font-black tracking-tight sm:text-5xl">
            Төлбөр амжилттай
          </h1>
          <p className="mx-auto mt-4 max-w-md text-base font-semibold leading-7 text-white/55">
            Таны захиалга бэлтгэгдэхээр илгээгдлээ. Доорх дугаарыг санаарай.
          </p>

          <div
            className={`mx-auto mt-8 grid max-w-3xl gap-4 ${
              ebarimt ? "sm:grid-cols-2" : "max-w-sm"
            }`}
          >
            <div className="rounded-[32px] bg-white p-7 text-[#10221c] shadow-2xl">
              <ReceiptText className="mx-auto h-7 w-7 text-[#13795b]" />
              <p className="mt-3 text-xs font-black uppercase tracking-[0.2em] text-slate-400">
                Захиалгын дугаар
              </p>
              <p className="mt-2 text-4xl font-black tracking-tight">
                {formatRestaurantOrderNumber(
                  completedTicketNo ||
                    pendingCheckout?.ticket.ticketNo ||
                    receipt.receiptNo,
                  receipt.id,
                )}
              </p>
              <div className="mt-5 flex items-center justify-between border-t border-dashed border-slate-200 pt-5 text-sm">
                <span className="font-semibold text-slate-500">
                  Нийт төлсөн
                </span>
                <span className="text-lg font-black">
                  {formatMoney(receipt.grandTotal)}
                </span>
              </div>
            </div>

            {ebarimt ? (
              <div className="rounded-[32px] bg-white p-6 text-[#10221c] shadow-2xl">
                {ebarimtSucceeded ? (
                  <>
                    <div
                      ref={ebarimtQrRef}
                      className="mx-auto w-fit rounded-2xl border border-slate-100 bg-white p-2 shadow-sm"
                    >
                      {ebarimt.qrData ? (
                        <QrGenerator
                          value={ebarimt.qrData}
                          size={170}
                          level="M"
                          fgColor="#000000"
                          className="h-[170px] w-[170px]"
                        />
                      ) : (
                        <div className="grid h-[170px] w-[170px] place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                          <CheckCircle2 className="h-12 w-12" />
                        </div>
                      )}
                    </div>
                    <p className="mt-3 text-sm font-black">
                      {isDemoEbarimt
                        ? "Тестийн Ebarimt"
                        : ebarimt.receiptType === "B2B"
                          ? "Байгууллагын Ebarimt"
                          : "Хувь хүний Ebarimt"}
                    </p>
                    {isDemoEbarimt ? (
                      <p className="mx-auto mt-2 w-fit rounded-full bg-amber-100 px-3 py-1 text-[11px] font-black text-amber-700">
                        Зөвхөн дэлгэц шалгах туршилтын баримт
                      </p>
                    ) : null}
                    {ebarimt.customerRegNo ? (
                      <p className="mt-1 text-xs font-bold text-slate-500">
                        Регистр: {ebarimt.customerRegNo}
                      </p>
                    ) : null}
                    {ebarimt.lottery ? (
                      <p className="mt-1 text-xs font-bold text-slate-500">
                        Сугалаа: {ebarimt.lottery}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <div className="flex h-full min-h-64 flex-col items-center justify-center">
                    <div className="grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-600">
                      <ReceiptText className="h-7 w-7" />
                    </div>
                    <p className="mt-4 font-black text-rose-700">
                      Ebarimt үүссэнгүй
                    </p>
                    <p className="mt-2 max-w-xs text-xs font-semibold leading-5 text-slate-500">
                      {ebarimt.error ||
                        "PosAPI холболтыг шалгаад дахин оролдоно уу."}
                    </p>
                    <button
                      type="button"
                      onClick={() => void retryEbarimt()}
                      disabled={ebarimtSubmitting}
                      className="mt-4 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#11231d] px-5 text-xs font-black text-white disabled:opacity-50"
                    >
                      {ebarimtSubmitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                      Дахин оролдох
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {kitchenPrintError ? (
            <div className="mx-auto mt-6 max-w-xl rounded-2xl bg-rose-400/10 px-5 py-4 text-sm font-bold text-rose-100">
              <p>Гал тогооны принтер: {kitchenPrintError}</p>
              <button
                type="button"
                onClick={() => {
                  setKitchenPrintError("");
                  void printCompletedKitchenTicket().catch((error) =>
                    setKitchenPrintError(
                      error instanceof Error
                        ? error.message
                        : "Гал тогооны захиалгыг хэвлэж чадсангүй.",
                    ),
                  );
                }}
                className="mt-3 inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-white/10 px-4 text-xs font-black text-white"
              >
                <Printer className="h-4 w-4" />
                Дахин хэвлэх
              </button>
            </div>
          ) : null}

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => printCompletedReceipt(receipt)}
              className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/10 px-6 text-sm font-black text-white transition hover:bg-white/15"
            >
              <Printer className="h-5 w-5" />
              {silentPrintEnabled
                ? "Дахин хэвлэх"
                : ebarimtSucceeded
                  ? "Баримт хэвлэх"
                  : "Захиалгын баримт хэвлэх"}
            </button>
            <button
              type="button"
              onClick={() => resetOrder({ reload: true })}
              className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#d9a62e] px-8 text-sm font-black text-[#172219] transition hover:bg-[#e2b440]"
            >
              Шинэ захиалга
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
          <p className="mt-4 text-xs font-bold text-white/35">
            {secondsToReset} секундийн дараа эхлэх дэлгэц рүү шилжинэ
          </p>
        </section>
      </main>
    );
  }

  if (screen === "checkout") {
    return (
      <SelfServiceCheckoutLayout
        header={
          <header className="flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setScreen("menu")}
              className="inline-flex h-12 items-center gap-2 rounded-2xl bg-white px-4 text-sm font-black shadow-sm"
            >
              <ArrowLeft className="h-4 w-4" />
              Цэс рүү буцах
            </button>
            <p className="text-right text-xs font-black uppercase tracking-[0.15em] text-slate-400">
              Захиалга баталгаажуулах
            </p>
          </header>
        }
        footer={
          <div className="grid items-center gap-3 sm:grid-cols-[1fr_minmax(240px,360px)]">
            <div className="flex items-center justify-between gap-3 sm:block">
              <p className="text-xs font-bold text-slate-500">
                {paymentMethod === "CONTRACT" ? "Сарын тооцоонд" : "Нийт төлөх"}
              </p>
              <p className="text-2xl font-black tracking-tight sm:mt-1">
                {formatMoney(cartTotal)}
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={() => void startPayment()}
                disabled={
                  submitting ||
                  companyLookupLoading ||
                  cart.length === 0 ||
                  employeeLookupPending ||
                  (paymentMethod === "CARD" && !zeroCostEmployeeSale && !cardTerminalReady) ||
                  (paymentMethod === "CONTRACT" && !mealVerification)
                }
                className="inline-flex min-h-[56px] w-full py-3 items-center justify-center gap-3 rounded-2xl bg-[#d9a62e] px-5 text-base font-black text-[#172219] transition hover:bg-[#e2b440] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : paymentMethod === "CARD" ? (
                  <CreditCard className="h-5 w-5" />
                ) : paymentMethod === "CASH" ? (
                  <Banknote className="h-5 w-5" />
                ) : paymentMethod === "CONTRACT" ? (
                  <Building2 className="h-5 w-5" />
                ) : (
                  <QrCode className="h-5 w-5" />
                )}
                {zeroCostEmployeeSale ? "Төлбөргүй захиалгыг бүртгэх" : paymentMethod === "CARD"
                  ? "Картаар төлөх"
                  : paymentMethod === "CASH"
                    ? "Тест борлуулалт үүсгэх"
                    : paymentMethod === "CONTRACT"
                      ? "Сарын тооцоонд бүртгэх"
                      : "Minu-аар төлөх"}
              </button>
              <div className="mt-2 flex items-center justify-center gap-2 text-[11px] font-bold text-slate-400">
                <Check className="h-3.5 w-3.5" />
                {paymentMethod === "CONTRACT"
                  ? "Төлбөр авахгүй, захиалга гал тогоонд шууд илгээгдэнэ"
                  : "Төлөгдсөний дараа захиалга шууд илгээгдэнэ"}
              </div>
            </div>
          </div>
        }
      >
        <ProductImageNotice className="mt-5" />

        {catalogNotice ? (
          <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
            {catalogNotice}
          </div>
        ) : null}

        <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_360px]">
          <section className="rounded-[28px] bg-white p-5 shadow-sm sm:p-7">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-2xl font-black">Таны захиалга</h1>
                <p className="mt-1 text-sm font-semibold text-slate-500">
                  {orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"}
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-600">
                {cartQty} бараа
              </span>
            </div>

            <div className="mt-6 divide-y divide-slate-100">
              {cart.map((line, index) => (
                <div
                  key={line.product.id}
                  className="grid grid-cols-[64px_1fr_auto] items-center gap-4 py-4"
                >
                  <div className="h-16 w-16 overflow-hidden rounded-2xl bg-slate-100">
                    <ProductImage
                      src={line.product.imageUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black">
                      {line.product.name}
                    </p>
                    <p className="mt-1 text-xs font-bold text-slate-400">
                      {formatMoney(pricedCart[index].unitPrice - pricedCart[index].discountAmount)} × {line.qty}
                    </p>
                  </div>
                  <p className="text-sm font-black">
                    {formatMoney((pricedCart[index].unitPrice - pricedCart[index].discountAmount) * line.qty)}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <aside className="h-fit rounded-[28px] border border-[#e7e1d3] bg-[#fffdf8] p-6 text-[#10221c] shadow-xl shadow-slate-200/70">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">
              {paymentMethod === "CONTRACT"
                ? "Захиалгын тооцоо"
                : "Төлбөрийн мэдээлэл"}
            </p>
            <div className="mt-6 space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="font-semibold text-slate-500">
                  {regularCustomer?.employeePrices && regularCustomer.employeeAtCost && paymentMethod !== "CONTRACT" ? "Ажилтны үнээр" : "Барааны дүн"}
                </span>
                <span className="font-black">{formatMoney(cartSubtotal)}</span>
              </div>
              {packagingFee > 0 ? (
                <div className="flex justify-between">
                  <span className="font-semibold text-slate-500">
                    Савны үнэ
                  </span>
                  <span className="font-black">
                    {formatMoney(packagingFee)}
                  </span>
                </div>
              ) : null}
              {!regularCustomer?.employeeAtCost && <div className="flex justify-between">
                <span className="font-semibold text-slate-500">
                  {regularCustomer
                    ? `${discountProfileGenitive} хөнгөлөлт`
                    : "Хөнгөлөлт"}
                </span>
                <span className="font-black">
                  {regularCustomerDiscount > 0
                    ? `-${formatMoney(regularCustomerDiscount)}`
                    : "0₮"}
                </span>
              </div>}
            </div>
            <div className="mt-6 flex items-end justify-between border-t border-slate-200 pt-6">
              <span className="text-sm font-bold text-slate-500">
                {paymentMethod === "CONTRACT" ? "Сарын тооцоонд" : "Нийт төлөх"}
              </span>
              <span className="text-3xl font-black tracking-tight">
                {formatMoney(cartTotal)}
              </span>
            </div>

            {paymentMethod !== "CONTRACT" &&
            (features.selfServiceMode === "CAFE" ||
              features.selfServiceMode === "RESTAURANT") ? (
              <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-3">
                <div className="flex items-center gap-2">
                  <BadgePercent className="h-4 w-4 text-emerald-600" />
                  <p className="text-xs font-black uppercase tracking-[0.16em] text-slate-500">
                    {discountProfileLabel}
                  </p>
                </div>
                {regularCustomer && !employeeNeedsCheck ? (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-emerald-50 px-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-emerald-800">
                        {regularCustomer.name}
                      </p>
                      <p className="mt-0.5 text-xs font-bold text-slate-500">
                        {regularCustomer.phone} ·{" "}
                        {regularCustomer.employeeAtCost ? "Өртөг үнээр" : `${regularCustomer.discountPercent}% хямдрал`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRegularCustomer(null);
                        setRegularCustomerPhone("");
                        setRegularCustomerError("");
                        setActionError("");
                      }}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                      aria-label={`${discountProfileObject} салгах`}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="mt-3 flex gap-2">
                      <input
                        inputMode="numeric"
                        maxLength={8}
                        value={regularCustomerPhone}
                        onChange={(event) => {
                          setRegularCustomerPhone(
                            event.target.value.replace(/\D/g, "").slice(0, 8),
                          );
                          setRegularCustomer(null);
                          setRegularCustomerError("");
                          setActionError("");
                        }}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" &&
                            regularCustomerPhone.length === 8 &&
                            !regularCustomerLoading
                          ) {
                            event.preventDefault();
                            void resolveRegularCustomer(
                              regularCustomerPhone,
                              true,
                            ).catch(() => null);
                          }
                        }}
                        placeholder="Утасны 8 орон"
                        className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-800 outline-none placeholder:text-slate-400 focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void resolveRegularCustomer(
                            regularCustomerPhone,
                            true,
                          ).catch(() => null)
                        }
                        disabled={
                          regularCustomerLoading ||
                          regularCustomerPhone.length !== 8
                        }
                        className="inline-flex h-11 items-center justify-center rounded-xl bg-[#11231d] px-3 text-xs font-black text-white disabled:opacity-40"
                      >
                        {regularCustomerLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          "Шалгах"
                        )}
                      </button>
                    </div>
                    {regularCustomerError || employeeNeedsCheck ? (
                      <p role="alert" className="mt-2 text-xs font-bold leading-5 text-rose-600">
                        {regularCustomerError || "Сагс өөрчлөгдсөн байна. Ажилтны үнийг дахин шалгана уу."}
                      </p>
                    ) : (
                      <p className="mt-2 text-[11px] font-semibold leading-4 text-slate-400">
                        {isCafe || !hasEmployeePricing(user.organizationId) ? "Бүртгэлтэй утсаа оруулж хямдралаа авна уу." : "Ажилтны үнийг хэрэглэх бол бүртгэлтэй утасны дугаараа оруулна уу."}
                      </p>
                    )}
                  </>
                )}
              </div>
            ) : null}

            {paymentMethod !== "CONTRACT" && ebarimtReady ? (
              <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-3">
                <p className="text-xs font-black uppercase tracking-[0.16em] text-slate-500">
                  Ebarimt авах төрөл
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEbarimtBuyerMode("B2C");
                      setCompanyLookupError("");
                      setActionError("");
                    }}
                    className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-xs font-black transition ${
                      ebarimtBuyerMode === "B2C"
                        ? "border-emerald-300 bg-emerald-100 text-emerald-900"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <UserRound className="h-4 w-4" />
                    Хувь хүн
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEbarimtBuyerMode("B2B");
                      setActionError("");
                    }}
                    className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-xs font-black transition ${
                      ebarimtBuyerMode === "B2B"
                        ? "border-emerald-300 bg-emerald-100 text-emerald-900"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <Building2 className="h-4 w-4" />
                    Байгууллага
                  </button>
                </div>

                {ebarimtBuyerMode === "B2B" ? (
                  <div className="mt-3">
                    <div className="flex gap-2">
                      <input
                        inputMode="numeric"
                        maxLength={7}
                        value={companyRegNo}
                        onChange={(event) => {
                          const value = event.target.value
                            .replace(/\D/g, "")
                            .slice(0, 7);
                          companyLookupRequestRef.current += 1;
                          setCompanyRegNo(value);
                          setCompanyLookup(null);
                          setCompanyLookupLoading(false);
                          setCompanyLookupError("");
                          setActionError("");
                        }}
                        placeholder="Регистрийн 7 орон"
                        className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-800 outline-none placeholder:text-slate-400 focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void lookupCompanyBuyer().catch(() => null)
                        }
                        disabled={
                          companyLookupLoading || companyRegNo.length !== 7
                        }
                        className="inline-flex h-11 items-center justify-center rounded-xl bg-[#11231d] px-3 text-xs font-black text-white disabled:opacity-40"
                      >
                        {companyLookupLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          "Шалгах"
                        )}
                      </button>
                    </div>
                    {companyLookup ? (
                      <div className="mt-2 flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold leading-5 text-emerald-700">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          {companyLookup.name || "Байгууллага"} · TIN{" "}
                          {companyLookup.tin}
                        </span>
                      </div>
                    ) : null}
                    {companyLookupError ? (
                      <p className="mt-2 text-xs font-bold leading-5 text-rose-600">
                        {companyLookupError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : paymentMethod !== "CONTRACT" && register.ebarimtEnabled ? (
              <p className="mt-4 rounded-xl bg-amber-100 px-3 py-2 text-xs font-bold leading-5 text-amber-800">
                Ebarimt үйлчилгээний орчны тохиргоо идэвхгүй байна.
              </p>
            ) : null}

            <p className="mt-6 text-xs font-black uppercase tracking-[0.16em] text-slate-500">
              Төлбөрийн хэлбэр
            </p>
            <div
              className={`mt-3 grid gap-2 ${
                !isCafe
                  ? "grid-cols-2"
                  : DEMO_CASH_PAYMENT_ENABLED
                    ? "grid-cols-3"
                    : "grid-cols-2"
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setPaymentMethod("QPAY");
                  setActionError("");
                }}
                className={`flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border text-sm font-black transition ${
                  paymentMethod === "QPAY"
                    ? "border-[#f4c34f] bg-[#f4c34f] text-[#172219]"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <QrCode className="h-6 w-6" />
                Minu
              </button>
              {canShowTerminalRelease && terminalBlock ? (
                <button
                  type="button"
                  onClick={() => {
                    setTerminalReleaseAttemptId(terminalBlock.attemptId);
                    setTerminalReleaseCredential("");
                    setActionError("");
                  }}
                  aria-expanded={terminalReleaseAttemptId === terminalBlock.attemptId}
                  aria-controls={terminalReleaseAttemptId === terminalBlock.attemptId ? "terminal-release-confirmation" : undefined}
                  disabled={releasingTerminal || submitting}
                  className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-2 text-center text-sm font-black text-amber-950 transition hover:bg-amber-100 disabled:opacity-60"
                >
                  <CreditCard className="h-6 w-6" />
                  Өмнөх гүйлгээг цуцлах
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!cardTerminalReady) return;
                    setPaymentMethod("CARD");
                    setActionError("");
                  }}
                  disabled={!cardTerminalReady}
                  className={`flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    paymentMethod === "CARD"
                      ? "border-[#f4c34f] bg-[#f4c34f] text-[#172219]"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <CreditCard className="h-6 w-6" />
                  Карт
                </button>
              )}
              {!isCafe ? (
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethod("CONTRACT");
                    setRegularCustomer(null);
                    setRegularCustomerPhone("");
                    setActionError("");
                  }}
                  className={`flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border px-1 text-center text-xs font-black transition ${
                    paymentMethod === "CONTRACT"
                      ? "border-emerald-400 bg-emerald-100 text-emerald-950"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <Building2 className="h-6 w-6" />
                  Гэрээт байгууллага
                </button>
              ) : null}
              {DEMO_CASH_PAYMENT_ENABLED ? (
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethod("CASH");
                    setActionError("");
                  }}
                  className={`flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border px-1 text-center text-xs font-black transition ${
                    paymentMethod === "CASH"
                      ? "border-[#f4c34f] bg-[#f4c34f] text-[#172219]"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <Banknote className="h-6 w-6" />
                  Тест
                </button>
              ) : null}
            </div>
            {paymentMethod === "CONTRACT" ? (
              <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white">
                    <BadgeCheck className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm font-black text-emerald-950">
                      Байгууллагын PIN баталгаажуулах
                    </p>
                    <p className="mt-1 text-xs font-semibold leading-5 text-emerald-800">
                      Байгууллагаа сонгоод гэрээний 4 оронтой PIN-ээ оруулна уу.
                    </p>
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  <select
                    value={selectedMealContractId}
                    disabled={mealOptionsLoading}
                    onChange={(event) => {
                      setSelectedMealContractId(event.target.value);
                      setMealVerification(null);
                      setMealPin("");
                      setActionError("");
                    }}
                    className="h-11 w-full rounded-xl border border-emerald-200 bg-white px-3 text-sm font-bold text-slate-800 outline-none disabled:opacity-60"
                  >
                    <option value="">
                      {mealOptionsLoading
                        ? "Байгууллагууд ачаалж байна..."
                        : "Байгууллага сонгох"}
                    </option>
                    {mealContractOptions.map((contract) => (
                      <option key={contract.id} value={contract.id}>
                        {contract.customerOrganization}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-emerald-200 bg-white px-3">
                      <KeyRound className="h-4 w-4 shrink-0 text-emerald-600" />
                      <input
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={4}
                        value={mealPin}
                        onChange={(event) => {
                          setMealPin(
                            event.target.value.replace(/\D/g, "").slice(0, 4),
                          );
                          setMealVerification(null);
                          setActionError("");
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void verifyContractPin();
                          }
                        }}
                        placeholder="PIN код"
                        type="password"
                        className="h-full min-w-0 flex-1 bg-transparent text-sm font-black tracking-[0.25em] text-slate-800 outline-none placeholder:tracking-normal placeholder:text-slate-400"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void verifyContractPin()}
                      disabled={
                        mealVerifying ||
                        !selectedMealContractId ||
                        !/^\d{4}$/.test(mealPin)
                      }
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-xs font-black text-white disabled:opacity-40"
                    >
                      {mealVerifying ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      Шалгах
                    </button>
                  </div>
                </div>
                {mealVerification ? (
                  <div className="mt-3 rounded-xl bg-white px-3 py-3 text-xs leading-5 text-emerald-900 shadow-sm">
                    <p className="font-black">
                      {mealVerification.contract.customerOrganization}
                    </p>
                    <p className="font-semibold text-emerald-700">
                      PIN зөв · Гэрээ {mealVerification.contract.endDate} хүртэл
                    </p>
                  </div>
                ) : mealContractOptions.length === 0 && !mealOptionsLoading ? (
                  <p className="mt-3 text-xs font-bold text-amber-700">
                    Идэвхтэй, PIN тохируулсан гэрээт байгууллага алга байна.
                  </p>
                ) : null}
              </div>
            ) : null}
            {canShowTerminalRelease && terminalBlock && terminalReleaseAttemptId === terminalBlock.attemptId ? (
              <div id="terminal-release-confirmation" className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                <p>Терминал дээр {formatMoney(terminalBlock.amount)}-ийн хүсэлт хаагдсан, мөнгө суутгагдаагүйг шалгана уу.</p>
                <label className="block text-sm font-semibold">
                  Кассын нэвтрэх нууц үг
                  <input
                    type="password"
                    autoComplete="off"
                    maxLength={256}
                    value={terminalReleaseCredential}
                    onChange={event => setTerminalReleaseCredential(event.target.value)}
                    disabled={releasingTerminal}
                    className="mt-1 block w-full rounded-lg border border-amber-300 bg-white px-3 py-2"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button" onClick={() => void releasePreviousCardRequest()}
                    disabled={!terminalReleaseCredential || releasingTerminal || submitting}
                    aria-busy={releasingTerminal}
                    className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-bold disabled:opacity-60"
                  >
                    {releasingTerminal ? "Шалгаж байна…" : "Шалгасан · Кассыг чөлөөлөх"}
                  </button>
                  <button type="button" disabled={releasingTerminal} className="px-3 py-2"
                    onClick={() => { setTerminalReleaseAttemptId(null); setTerminalReleaseCredential(""); }}>
                    Буцах
                  </button>
                </div>
              </div>
            ) : !canShowTerminalRelease && paymentMethod === "CARD" && !cardTerminalReady && !releasingTerminal ? (
              <p className="mt-2 text-[11px] font-semibold leading-4 text-amber-700">
                Карт ашиглахын тулд POS терминалаа тохируулна уу.
              </p>
            ) : null}
            {terminalReleaseNotice ? <p role="status" className="mt-3 text-sm font-semibold text-emerald-800">{terminalReleaseNotice}</p> : null}

            {actionError ? (
              <div className="mt-5 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold leading-5 text-rose-700">
                {actionError}
              </div>
            ) : null}
          </aside>
        </div>
      </SelfServiceCheckoutLayout>
    );
  }

  return (
    <main className="h-[100dvh] overflow-hidden bg-[#eef3f7] text-[#10221c]">
      <header className="flex h-[70px] items-center gap-3 border-b border-slate-200/80 bg-white px-3 sm:px-5 [@media(max-height:820px)]:h-[60px]">
        <button
          type="button"
          onClick={() => resetOrder()}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:border-orange-200 hover:bg-orange-50 hover:text-[#f45b0b]"
          aria-label="Эхлэл рүү буцах"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 max-w-[290px] items-center gap-2.5">
          <span className="grid h-10 min-w-10 shrink-0 place-items-center rounded-xl bg-[#ff5a0a] px-2 text-xs font-black uppercase text-white shadow-[0_7px_18px_rgba(255,90,10,0.25)]">
            {(user.organizationName || "MGL Store").trim().slice(0, 2)}
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <p className="truncate text-sm font-black">
                {user.organizationName || "MGL Store"}
              </p>
              <span className="hidden shrink-0 rounded-full bg-orange-50 px-2 py-0.5 text-[9px] font-black uppercase text-[#f45b0b] md:inline">
                Нээлттэй
              </span>
            </div>
            <p className="truncate text-[10px] font-bold text-slate-400">
              {register.branch.name} · {register.name} ·{" "}
              {orderMode === "DINE_IN" ? "Энд хэрэглэх" : "Авч явах"}
            </p>
          </div>
        </div>
        <div className="relative ml-auto hidden w-full max-w-[460px] sm:block">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Бүтээгдэхүүн хайх... (жишээ: Бууз, Гуляш)"
            className="h-10 w-full rounded-xl border border-slate-200 bg-[#f6f8fa] pl-11 pr-4 text-xs font-semibold outline-none transition focus:border-orange-300 focus:bg-white focus:ring-4 focus:ring-orange-100"
          />
        </div>
        <span className="hidden h-9 shrink-0 items-center rounded-xl border border-slate-200 px-3 text-[10px] font-black text-slate-600 lg:flex">
          MN
        </span>
        <button
          type="button"
          onClick={requestFullscreen}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:border-orange-200 hover:text-[#f45b0b]"
          aria-label="Бүтэн дэлгэц"
        >
          <Expand className="h-5 w-5" />
        </button>
      </header>

      <div className="flex h-[calc(100dvh-70px)] flex-col [@media(max-height:820px)]:h-[calc(100dvh-60px)]">
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {catalogNotice ? (
            <div className="mx-4 mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800 sm:mx-6">
              {catalogNotice}
            </div>
          ) : null}
          <div className="border-b border-slate-200/80 bg-white px-3 sm:px-5">
            <div className="flex gap-2 overflow-x-auto py-2.5 [scrollbar-width:none] [@media(max-height:820px)]:py-2 [&::-webkit-scrollbar]:hidden">
              {visibleCategories.map((category) => {
                const label = categoryLabel(category);
                const active = activeCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setActiveCategory(category)}
                    className={`flex h-[54px] min-w-[138px] shrink-0 items-center gap-2.5 rounded-xl border px-3 text-left transition [@media(max-height:820px)]:h-12 ${
                      active
                        ? "border-[#ff5a0a] bg-[#ff5a0a] text-white shadow-[0_7px_18px_rgba(255,90,10,0.22)]"
                        : "border-slate-200 bg-white text-slate-700 hover:border-orange-200 hover:bg-orange-50/50"
                    }`}
                  >
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-base ${
                        active ? "bg-white/20" : "bg-slate-100"
                      }`}
                    >
                      {categoryEmoji(category, label)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-black uppercase">
                        {label}
                      </span>
                      <span
                        className={`mt-0.5 block text-[9px] font-bold ${
                          active ? "text-white/75" : "text-slate-400"
                        }`}
                      >
                        {category === "ALL" ? "Бүх сонголт" : "Ангилал"}
                      </span>
                    </span>
                    <span
                      className={`grid min-w-6 place-items-center rounded-full px-1.5 py-1 text-[9px] font-black ${
                        active
                          ? "bg-white text-[#f45b0b]"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {categoryCounts.get(category) || 0}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-3 sm:px-5 [@media(max-height:820px)]:pb-2 [@media(max-height:820px)]:pt-2">
            <div className="relative mb-3 sm:hidden">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Бүтээгдэхүүн хайх..."
                className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-4 text-sm font-semibold outline-none focus:border-orange-300"
              />
            </div>
            <div className="mb-3 flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-baseline gap-2">
                <h1 className="shrink-0 text-xl font-black tracking-tight [@media(max-height:820px)]:text-lg">
                  Цэс
                </h1>
                <p className="truncate text-xs font-bold text-slate-500">
                  {categoryLabel(activeCategory)} · {visibleProducts.length}{" "}
                  бүтээгдэхүүн
                </p>
              </div>
              <div className="hidden items-center gap-2 text-[10px] font-bold text-slate-500 md:flex">
                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 shadow-sm">
                  <ZoomIn className="h-3 w-3 text-[#f45b0b]" />
                  Зураг дээр дарж томруулна
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 shadow-sm">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Бэлэн байна
                </span>
              </div>
            </div>

            <ProductImageNotice className="mb-3" />

            {visibleProducts.length === 0 ? (
              <div className="grid min-h-64 place-items-center rounded-[28px] border-2 border-dashed border-slate-200 bg-white/50 text-center">
                <div>
                  <PackageOpen className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-3 text-sm font-bold text-slate-400">
                    Илэрц олдсонгүй
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 [@media(max-height:820px)]:gap-2">
                {visibleProducts.map((product) => {
                  const selectedQty =
                    cart.find((line) => line.product.id === product.id)?.qty ||
                    0;
                  const soldOut = product.stockQty <= selectedQty;
                  const productMeta = product.preparationMinutes
                    ? `${product.preparationMinutes} мин`
                    : "";
                  return (
                    <article
                      key={product.id}
                      className={`group overflow-hidden rounded-2xl border border-slate-200/80 bg-white text-left shadow-[0_3px_12px_rgba(15,35,29,0.05)] transition hover:-translate-y-0.5 hover:border-orange-200 hover:shadow-[0_10px_28px_rgba(15,35,29,0.11)] ${
                        soldOut ? "opacity-55" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewProduct(product)}
                        disabled={!product.imageUrl}
                        className="relative block aspect-[16/10] w-full overflow-hidden bg-gradient-to-br from-[#e4eee8] via-[#f0e8d5] to-[#e8d1a5] text-left disabled:cursor-default [@media(max-height:820px)]:h-[102px] [@media(max-height:820px)]:aspect-auto"
                        aria-label={`${product.name} зургийг томоор харах`}
                      >
                        <ProductImage
                          src={product.imageUrl}
                          alt={product.name}
                          className="h-full w-full object-contain transition duration-500 group-hover:scale-105"
                        />
                        {product.imageUrl ? (
                          <span className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/45 text-white shadow-lg backdrop-blur-sm transition group-hover:scale-105">
                            <ZoomIn className="h-3.5 w-3.5" />
                          </span>
                        ) : null}
                        {selectedQty > 0 ? (
                          <span className="absolute bottom-2 right-2 grid h-7 min-w-7 place-items-center rounded-full bg-[#11231d] px-2 text-xs font-black text-white shadow-lg">
                            {selectedQty}
                          </span>
                        ) : null}
                        {product.stockQty <= 0 ? (
                          <span className="absolute inset-0 grid place-items-center bg-white/75 text-xs font-black uppercase tracking-wider text-slate-500 backdrop-blur-sm">
                            Дууссан
                          </span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => addProduct(product)}
                        disabled={soldOut}
                        className="block w-full p-3 text-left disabled:cursor-not-allowed [@media(max-height:820px)]:p-2.5"
                      >
                        <span className="line-clamp-1 text-[13px] font-black leading-5">
                          {product.name}
                        </span>
                        <span className="block truncate text-[9px] font-semibold text-slate-400">
                          {productMeta}
                        </span>
                        <span className="mt-2 flex items-end justify-between gap-2">
                          <span>
                            <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-400">
                              Үнэ
                            </span>
                            <span className="text-sm font-black text-[#10221c]">
                              {formatMoney(Number(product.price))}
                            </span>
                          </span>
                          <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#ff5a0a] text-white shadow-[0_5px_12px_rgba(255,90,10,0.28)] transition group-hover:scale-105 group-hover:bg-[#e94e00]">
                            <Plus className="h-[18px] w-[18px]" />
                          </span>
                        </span>
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <aside className="flex h-[112px] shrink-0 border-t border-slate-200 bg-white shadow-[0_-10px_32px_rgba(15,35,29,0.08)] [@media(max-height:820px)]:h-[98px]">
          <div className="hidden w-[180px] shrink-0 items-center justify-between border-r border-slate-100 px-4 py-3 sm:flex">
            <div className="flex items-center gap-3">
              <span className="relative grid h-10 w-10 place-items-center rounded-xl border border-orange-100 bg-orange-50 text-[#f45b0b]">
                <ShoppingBag className="h-5 w-5" />
                {cartQty > 0 ? (
                  <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-[#ff5a0a] px-1 text-[9px] font-black text-white">
                    {cartQty}
                  </span>
                ) : null}
              </span>
              <div>
                <h2 className="text-sm font-black">Таны сагс</h2>
                <p className="text-[10px] font-bold text-slate-400">
                  {cartQty} бүтээгдэхүүн
                </p>
              </div>
            </div>
            {cart.length > 0 ? (
              <button
                type="button"
                onClick={() => setCart([])}
                className="grid h-9 w-9 place-items-center rounded-xl text-rose-500 transition hover:bg-rose-50"
                aria-label="Сагс цэвэрлэх"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden px-2.5 py-2.5 [scrollbar-width:thin] sm:px-3">
            {cart.length === 0 ? (
              <div className="flex h-full min-w-[210px] items-center justify-center gap-3 text-center">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-300">
                  <ShoppingBag className="h-5 w-5" />
                </span>
                <div className="text-left">
                  <p className="text-sm font-black text-slate-500">
                    Сагс хоосон байна
                  </p>
                  <p className="mt-0.5 text-[10px] font-semibold text-slate-400">
                    Бүтээгдэхүүнээ сонгоно уу.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex h-full gap-2.5">
                {cart.map((line, index) => (
                  <article
                    key={line.product.id}
                    className="flex h-full w-[210px] shrink-0 items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm sm:w-[230px]"
                  >
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                      <ProductImage
                        src={line.product.imageUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-black leading-4">
                        {line.product.name}
                      </p>
                      <p className="text-[10px] font-black text-[#f45b0b]">
                        {formatMoney((pricedCart[index].unitPrice - pricedCart[index].discountAmount) * line.qty)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => changeQuantity(line.product.id, -1)}
                        className="grid h-7 w-7 place-items-center rounded-lg bg-slate-100 text-slate-600"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-5 text-center text-xs font-black">
                        {line.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => changeQuantity(line.product.id, 1)}
                        disabled={line.qty >= line.product.stockQty}
                        className="grid h-7 w-7 place-items-center rounded-lg bg-[#ff5a0a] text-white disabled:opacity-35"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          <div className="flex w-[172px] shrink-0 items-center gap-2 border-l border-slate-100 p-2.5 sm:w-[310px] sm:p-3">
            <div className="hidden min-w-[92px] sm:block">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Нийт дүн
              </span>
              <span className="block text-xl font-black tracking-tight">
                {formatMoney(cartTotal)}
              </span>
            </div>
            <button
              type="button"
              onClick={openCheckout}
              disabled={cart.length === 0}
              className="flex h-14 min-w-0 flex-1 items-center justify-between rounded-xl bg-[#ff5a0a] px-3 text-sm font-black text-white shadow-[0_8px_20px_rgba(255,90,10,0.28)] transition hover:bg-[#e94e00] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none sm:px-5"
            >
              <span className="sm:hidden">{formatMoney(cartTotal)}</span>
              <span className="hidden sm:inline">Захиалах</span>
              <ChevronRight className="h-5 w-5 shrink-0" />
            </button>
          </div>
        </aside>
      </div>
      <ProductImagePreviewDialog
        product={previewProduct}
        formattedPrice={
          previewProduct ? formatMoney(Number(previewProduct.price)) : ""
        }
        selectedQty={
          previewProduct
            ? cart.find((line) => line.product.id === previewProduct.id)?.qty ||
              0
            : 0
        }
        addDisabled={
          !previewProduct ||
          previewProduct.stockQty <=
            (cart.find((line) => line.product.id === previewProduct.id)?.qty ||
              0) ||
          (orderMode === "TO_GO" &&
            previewProduct.isTakeawayAvailable === false)
        }
        onAdd={() => {
          if (!previewProduct) return;
          addProduct(previewProduct);
        }}
        onClose={() => setPreviewProduct(null)}
      />
    </main>
  );
}
