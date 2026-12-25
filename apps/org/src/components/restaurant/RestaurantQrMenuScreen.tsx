"use client";

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  LayoutGrid,
  MapPin,
  RefreshCw,
  Search,
  ShoppingBag,
  UtensilsCrossed,
  X,
} from "lucide-react";
import type { RestaurantQrFulfillment } from "@mgl/types";
import { money } from "@/lib/org-format";
import { formatRestaurantOrderNumber } from "@/lib/restaurant-order-number";
import {
  createPublicRestaurantQPayInvoice,
  getPublicRestaurantMenu,
  type RestaurantPublicMenu,
  type RestaurantPublicMenuProduct,
} from "@/lib/restaurant-pos-api";
import { QrMenuCheckout, type QrCartLine } from "./QrMenuCheckout";
import {
  QrMenuFulfillmentDialog,
  type QrOrderDetails,
} from "./QrMenuFulfillment";
import { QrMenuReceipt } from "./QrMenuReceipt";
import { QrMenuPayment } from "./QrMenuPayment";
import { QrMenuLoading } from "./QrMenuLoading";
import { getQrMenuCategoryIcon, QrMenuProductCard } from "./QrMenuProductCard";
import styles from "./QrMenu.module.css";
import { useQrMenuPayment } from "./useQrMenuPayment";

const defaultDetails: QrOrderDetails = {
  mode: "DINE_IN",
  address: "",
  phone: "",
  note: "",
};
const getCategory = (product: RestaurantPublicMenuProduct) =>
  product.menuCategory || "OTHER";

const categoryTones = ["red", "orange", "yellow"] as const;
const allCategory = { code: "ALL", name: "Бүгд", imageUrl: null };

function MenuThumbnail({
  src,
  fallback,
}: {
  src?: string | null;
  fallback: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || src === failedSrc) return fallback;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailedSrc(src)}
    />
  );
}

export function RestaurantQrMenuScreen({ token }: { token: string }) {
  return <MenuSession key={token} token={token} />;
}

function MenuSession({ token }: { token: string }) {
  const [menu, setMenu] = useState<RestaurantPublicMenu | null>(null);
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<QrCartLine[]>([]);
  const [draft, setDetails] = useState(defaultDetails);
  const deliveryOnly = menu?.menuKind === "DELIVERY";
  const details: QrOrderDetails = deliveryOnly
    ? { ...draft, mode: "DELIVERY" }
    : draft;
  const [sheet, setSheet] = useState<
    "fulfillment" | "cart" | "payment" | "receipt" | null
  >("payment");
  const [loading, setLoading] = useState(true);
  const [menuError, setMenuError] = useState("");
  const [orderError, setOrderError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const menuRequest = useRef(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const categoryRail = useRef<HTMLElement>(null);
  const productSection = useRef<HTMLElement>(null);

  const loadMenu = useCallback(
    async (silent = false) => {
      const request = ++menuRequest.current;
      if (!silent) setLoading(true);
      try {
        const result = await getPublicRestaurantMenu(token);
        if (request !== menuRequest.current) return;
        setMenu(result);
        setMenuError("");
      } catch (cause) {
        if (request !== menuRequest.current) return;
        setMenuError(
          cause instanceof Error ? cause.message : "Цэс ачаалж чадсангүй.",
        );
      } finally {
        if (request === menuRequest.current) setLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void loadMenu();
    return () => {
      menuRequest.current += 1;
    };
  }, [loadMenu]);

  const onPaid = useCallback(() => {
    setCart([]);
    setDetails(defaultDetails);
    setOrderError("");
    setSheet("receipt");
    void loadMenu(true);
  }, [loadMenu]);
  const payment = useQrMenuPayment(token, onPaid);
  const checkoutLocked =
    submitting || Boolean(payment.invoiceId && !payment.ticket);
  const cartQuantities = useMemo(
    () => new Map(cart.map((line) => [line.id, line.qty])),
    [cart],
  );
  const cartQty = cart.reduce((total, item) => total + item.qty, 0);
  const cartTotal = cart.reduce(
    (total, item) => total + item.price * item.qty,
    0,
  );
  const { categories, categoryLabels } = useMemo(() => {
    const categoryLabels = new Map(
      menu?.categories.map(({ code, name }) => [code, name]),
    );
    if (!categoryLabels.has("OTHER")) categoryLabels.set("OTHER", "Бусад");
    const photos = new Map<string, string | null>();
    for (const product of menu?.products ?? []) {
      const code = getCategory(product);
      // A category with no photo still belongs in the rail.
      if (!photos.get(code)) photos.set(code, product.imageUrl);
    }
    const codes = new Set([...categoryLabels.keys(), ...photos.keys()]);
    const categories = [...codes]
      .filter((code) => photos.has(code))
      .map((code) => ({
        code,
        name: categoryLabels.get(code) ?? code,
        imageUrl: code.startsWith("CUSTOM_") ? photos.get(code) : null,
      }));
    return { categories, categoryLabels };
  }, [menu]);
  const activeCategory = categories.some((item) => item.code === category)
    ? category
    : "ALL";
  const filter = search.trim().toLocaleLowerCase("mn-MN");
  const visibleProducts = useMemo(
    () =>
      menu?.products.filter(
        (product) =>
          (activeCategory === "ALL" ||
            getCategory(product) === activeCategory) &&
          (!filter || product.name.toLocaleLowerCase("mn-MN").includes(filter)),
      ) ?? [],
    [menu, activeCategory, filter],
  );

  function chooseCategory(code: string) {
    setCategory(code);
    const rail = categoryRail.current?.getBoundingClientRect();
    const products = productSection.current?.getBoundingClientRect();
    if (rail && products && rail.top <= 1 && products.top < rail.bottom) {
      window.scrollBy({ top: products.top - rail.bottom, behavior: "instant" });
    }
  }

  function clearSearch() {
    setSearch("");
    searchInput.current?.focus({ preventScroll: true });
  }

  function addProduct(product: RestaurantPublicMenuProduct) {
    if (checkoutLocked || !menu?.orderingAvailable || product.stockQty <= 0)
      return;
    if (payment.ticket) payment.clear();
    setOrderError("");
    setCart((current) => {
      const line = current.find((item) => item.id === product.id);
      if (!line)
        return [
          ...current,
          {
            id: product.id,
            name: product.name,
            price: product.price,
            qty: 1,
            stockQty: product.stockQty,
            note: "",
          },
        ];
      if (line.qty >= product.stockQty) return current;
      return current.map((item) =>
        item.id === product.id ? { ...item, qty: item.qty + 1 } : item,
      );
    });
  }

  function changeQuantity(id: string, delta: number) {
    if (checkoutLocked) return;
    if (cart.length === 1 && cart[0].qty + delta <= 0) setSheet(null);
    setCart((current) =>
      current
        .map((line) =>
          line.id === id
            ? { ...line, qty: Math.min(line.stockQty, line.qty + delta) }
            : line,
        )
        .filter((line) => line.qty > 0),
    );
  }

  async function submitOrder(fulfillment: RestaurantQrFulfillment) {
    if (
      submittingRef.current ||
      payment.invoiceId ||
      (deliveryOnly && fulfillment.orderMode !== "DELIVERY") ||
      !menu?.orderingAvailable ||
      !cartQty ||
      cartTotal <= 0
    )
      return;
    submittingRef.current = true;
    setSubmitting(true);
    setOrderError("");
    try {
      const result = await createPublicRestaurantQPayInvoice(token, {
        orderMode: fulfillment.orderMode,
        ...(fulfillment.orderMode === "DELIVERY" && {
          deliveryAddress: fulfillment.deliveryAddress,
        }),
        ...(deliveryOnly && { deliveryPhone: details.phone.trim() }),
        note: details.note.trim() || undefined,
        lines: cart.map((line) => ({
          productId: line.id,
          qty: line.qty,
          note: line.note.trim() || undefined,
        })),
      });
      payment.track(result);
      setSheet("payment");
    } catch (cause) {
      setOrderError(
        cause instanceof Error
          ? cause.message
          : "Нэхэмжлэл үүсгэж чадсангүй. Дахин оролдоорой.",
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function leaveExpiredInvoice() {
    const status = await payment.refresh();
    if (status?.status !== "EXPIRED") return;
    payment.clear();
    setSheet(cart.length ? "cart" : null);
  }

  const showInvoice = Boolean(
    payment.invoiceId &&
    !payment.ticket &&
    (!loading || payment.invoice || payment.error),
  );
  const showDock = showInvoice || cart.length > 0;
  const ticket = payment.ticket;
  const barAmount = showInvoice ? payment.invoice?.amount : cartTotal;
  const currentMode = deliveryOnly
    ? "DELIVERY"
    : showInvoice
      ? payment.invoice?.orderMode
      : details.mode;
  const delivery = currentMode === "DELIVERY";
  const tableLabel = menu?.table ? `Ширээ ${menu.table.label}` : "";
  const locationValue = delivery
    ? details.address.trim() ||
      (showInvoice
        ? "Хүргэлтийн захиалга"
        : deliveryOnly
          ? "Оруулах"
          : "Хаягаа оруулна уу")
    : tableLabel;
  const invoiceLabel = currentMode
    ? delivery
      ? "Хүргэлтийн захиалга"
      : "Ширээний захиалга"
    : "Төлбөрийн мэдээлэл";
  const cartCover = cart.length
    ? menu?.products.find((product) => product.id === cart[0].id)?.imageUrl
    : null;
  const dockAction = showInvoice ? "Нэхэмжлэл харах" : "Сагс харах";
  const dockDetail = showInvoice ? invoiceLabel : `${cartQty} бүтээгдэхүүн`;
  const dockLabel = [
    showInvoice ? dockAction : `${dockAction} · ${dockDetail}`,
    barAmount !== undefined ? money(barAmount) : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className={`${styles.menu} min-h-screen`}>
      {menu && (
        <header className={styles.menuHeader}>
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 max-[23rem]:flex-nowrap max-[23rem]:gap-x-2 sm:px-6 sm:py-4">
            <div className="flex min-w-0 flex-[1_1_9rem] items-center gap-2.5 max-[23rem]:flex-[1_1_0%] max-[23rem]:gap-1.5">
              <span
                className={`${styles.brandMark} grid size-10 shrink-0 place-items-center rounded-xl`}
              >
                <UtensilsCrossed size={21} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 className="text-xl leading-[1.12] font-bold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">
                  {menu.organization.name}
                </h1>
                <p
                  className={`${styles.branch} mt-0.5 text-xs leading-tight [overflow-wrap:anywhere]`}
                >
                  {menu.branch.name}
                </p>
              </div>
            </div>
            <button
              type="button"
              className={styles.fulfillmentButton}
              aria-haspopup="dialog"
              aria-expanded={sheet === "fulfillment"}
              disabled={checkoutLocked}
              onClick={() => setSheet("fulfillment")}
            >
              <MapPin size={18} aria-hidden="true" className="shrink-0" />
              <span className={styles.fulfillmentCopy}>
                <span className={styles.fulfillmentTitle}>
                  {showInvoice && !currentMode
                    ? "Нэхэмжлэл"
                    : deliveryOnly
                      ? "Хаяг, утас"
                      : delivery
                        ? "Хүргэлтийн хаяг"
                        : "Ширээнд / Хүргэлт"}
                </span>
                <span className={styles.fulfillmentValue}>
                  {showInvoice && !currentMode ? invoiceLabel : locationValue}
                </span>
              </span>
              {!checkoutLocked && (
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  className={styles.fulfillmentArrow}
                />
              )}
            </button>
          </div>
        </header>
      )}

      <div
        className={`mx-auto max-w-5xl px-4 sm:px-6 ${showDock ? "pb-32" : "pb-10"}`}
      >
        {ticket && (
          <div
            role="status"
            className={`${styles.confirmation} mt-5 flex items-start gap-3 rounded-2xl p-4`}
          >
            <CheckCircle2
              size={23}
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <div>
              <h2 className="font-bold">
                Захиалга №
                {formatRestaurantOrderNumber(ticket.ticketNo, ticket.id)}{" "}
                баталгаажлаа
              </h2>
              <p className="mt-1 text-sm leading-5">
                {ticket.orderMode === "DELIVERY"
                  ? "Хүргэлтийн захиалга"
                  : "Ширээний захиалга"}{" "}
                касс болон гал тогоонд очлоо.
              </p>
            </div>
          </div>
        )}

        {payment.receipt && (
          <button
            type="button"
            onClick={() => setSheet("receipt")}
            className="mt-2 min-h-11 px-1 text-sm font-bold text-[var(--red-ink)]"
          >
            Баримт харах
          </button>
        )}

        {!menu && loading && <QrMenuLoading />}
        {menuError && (
          <div
            role="alert"
            className="my-6 rounded-2xl border border-stone-200 bg-white p-5"
          >
            <p className="font-semibold">Цэсийг ачаалж чадсангүй</p>
            <p className="mt-1 text-sm text-stone-600">{menuError}</p>
            <button
              type="button"
              onClick={() => void loadMenu()}
              className="mt-3 flex min-h-11 items-center gap-2 rounded-xl border border-stone-300 px-3 text-sm font-semibold"
            >
              <RefreshCw size={15} aria-hidden="true" />
              Дахин ачаалах
            </button>
          </div>
        )}
        {payment.error && !showInvoice && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
          >
            {payment.error}
          </p>
        )}

        {menu && (
          <>
            {!menu.orderingAvailable && (
              <p
                role="status"
                className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
              >
                Кассын ээлж хаалттай байна. Та цэсээ үзэх боломжтой.
              </p>
            )}
            {menu.products.length > 0 && (
              <div
                role="search"
                className={`${styles.searchBox} my-3 flex min-h-12 items-center gap-2.5 rounded-2xl px-3.5 sm:my-5 sm:px-4`}
              >
                <Search size={20} aria-hidden="true" className="shrink-0" />
                <input
                  ref={searchInput}
                  type="search"
                  aria-label="Цэснээс хайх"
                  placeholder="Цэснээс хайх"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none [&::-webkit-search-cancel-button]:hidden"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Хайлт арилгах"
                    onClick={clearSearch}
                    className="grid size-11 shrink-0 place-items-center rounded-full"
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            {categories.length > 0 && (
              <nav
                ref={categoryRail}
                aria-label="Цэсний ангилал"
                className={styles.categories}
              >
                {[allCategory, ...categories].map(
                  ({ code, name, imageUrl }, index) => {
                    const Icon =
                      code === "ALL" ? LayoutGrid : getQrMenuCategoryIcon(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        aria-pressed={activeCategory === code}
                        onClick={() => chooseCategory(code)}
                        className={styles.categoryButton}
                      >
                        <span
                          className={styles.categoryCover}
                          data-tone={
                            categoryTones[index % categoryTones.length]
                          }
                          aria-hidden="true"
                        >
                          <MenuThumbnail
                            src={imageUrl}
                            fallback={createElement(Icon, {
                              size: 24,
                              strokeWidth: 1.8,
                            })}
                          />
                        </span>
                        <span className={styles.categoryLabel}>{name}</span>
                      </button>
                    );
                  },
                )}
              </nav>
            )}
            <section
              ref={productSection}
              aria-label="Бүтээгдэхүүн"
              className="mt-5 sm:mt-6"
            >
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 sm:mb-4">
                <h2 className={styles.headline}>
                  {filter
                    ? "Хайлтын үр дүн"
                    : activeCategory === "ALL"
                      ? "Хоолны цэс"
                      : (categoryLabels.get(activeCategory) ?? activeCategory)}
                </h2>
                {menu.products.length > 0 && (
                  <span
                    role="status"
                    aria-atomic="true"
                    className={`${styles.muted} text-sm tabular-nums`}
                  >
                    {visibleProducts.length} бүтээгдэхүүн
                  </span>
                )}
              </div>
              {visibleProducts.length > 0 ? (
                <ul className={styles.products}>
                  {visibleProducts.map((product) => (
                    <li key={product.id} className="min-w-0">
                      <QrMenuProductCard
                        product={product}
                        category={
                          categoryLabels.get(getCategory(product)) ||
                          getCategory(product)
                        }
                        quantity={cartQuantities.get(product.id) || 0}
                        locked={!menu.orderingAvailable || checkoutLocked}
                        onAdd={addProduct}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-5 py-9 text-center">
                  <p className="text-sm font-semibold text-stone-600">
                    {filter
                      ? "Хайлтад тохирох бүтээгдэхүүн олдсонгүй."
                      : "Одоогоор энэ цэсэнд бүтээгдэхүүн алга."}
                  </p>
                  {filter && (
                    <button
                      type="button"
                      onClick={() => {
                        setCategory("ALL");
                        clearSearch();
                      }}
                      className="mx-auto mt-2 flex min-h-11 items-center gap-1 text-sm font-semibold text-[var(--red)]"
                    >
                      <X size={15} aria-hidden="true" />
                      Бүх бүтээгдэхүүн харах
                    </button>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {showDock && (
        <div className={styles.dock}>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={dockLabel}
            onClick={() => setSheet(showInvoice ? "payment" : "cart")}
            className={styles.cartBar}
          >
            <span className={styles.cartThumb} aria-hidden="true">
              <MenuThumbnail
                src={cartCover}
                fallback={<ShoppingBag size={23} />}
              />
            </span>
            <span className={styles.cartCopy}>
              <strong>{dockAction}</strong>
              <small>{dockDetail}</small>
            </span>
            {barAmount !== undefined && (
              <span className={styles.cartAmount}>{money(barAmount)}</span>
            )}
            <ArrowRight
              size={17}
              aria-hidden="true"
              className={styles.cartArrow}
            />
          </button>
        </div>
      )}

      {sheet === "fulfillment" && menu && !checkoutLocked && (
        <QrMenuFulfillmentDialog
          details={details}
          branchName={menu.branch.name}
          deliveryOnly={deliveryOnly}
          onSave={(nextDetails) => {
            setDetails(nextDetails);
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "cart" && menu && cart.length > 0 && !showInvoice && (
        <QrMenuCheckout
          cart={cart}
          total={cartTotal}
          tableLabel={menu.table?.label}
          deliveryOnly={deliveryOnly}
          details={details}
          onDetails={setDetails}
          onQuantity={changeQuantity}
          onLineNote={(id, note) =>
            setCart((current) =>
              current.map((line) =>
                line.id === id ? { ...line, note } : line,
              ),
            )
          }
          onSubmit={submitOrder}
          onClose={() => setSheet(null)}
          busy={submitting}
          orderingAvailable={menu.orderingAvailable}
          error={orderError}
        />
      )}
      {sheet === "receipt" && payment.receipt && menu && (
        <QrMenuReceipt
          receipt={payment.receipt}
          token={token}
          restaurantName={menu.organization.name}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "payment" && showInvoice && (
        <QrMenuPayment
          invoice={payment.invoice}
          tableLabel={menu?.table?.label}
          checking={payment.checking}
          cancelling={payment.cancelling}
          onCancel={async () => {
            if (await payment.cancel()) setSheet(cart.length ? "cart" : null);
          }}
          error={payment.error}
          hasCart={cart.length > 0}
          onClose={() => setSheet(null)}
          onCheck={() => void payment.refresh()}
          onExpired={() => void leaveExpiredInvoice()}
        />
      )}
    </div>
  );
}
