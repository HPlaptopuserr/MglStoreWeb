import { createElement, useState } from "react";
import {
  CakeSlice,
  Check,
  Clock3,
  Coffee,
  CookingPot,
  Croissant,
  CupSoda,
  Flame,
  GlassWater,
  Plus,
  Salad,
  Sandwich,
  Soup,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import type { RestaurantPublicMenuProduct } from "@/lib/restaurant-pos-api";
import { money } from "@/lib/org-format";
import styles from "./QrMenu.module.css";

type Props = {
  product: RestaurantPublicMenuProduct;
  category: string;
  quantity: number;
  locked: boolean;
  onAdd: (product: RestaurantPublicMenuProduct) => void;
};

const categoryIcons: Readonly<Partial<Record<string, LucideIcon>>> = {
  HOT: CookingPot,
  GRILL: Flame,
  SOUP: Soup,
  DESSERT: CakeSlice,
  APPETIZER: Salad,
  COLD: Salad,
  SET_MENU: UtensilsCrossed,
  BAKERY: Croissant,
  SANDWICH: Sandwich,
  COFFEE: Coffee,
  TEA: Coffee,
  DRINK: CupSoda,
  WATER: GlassWater,
};

export function getQrMenuCategoryIcon(
  code: string | null,
  station?: string | null,
): LucideIcon {
  return (
    categoryIcons[code?.toUpperCase() ?? ""] ??
    (station === "BAR" ? CupSoda : CookingPot)
  );
}

export function QrMenuProductCard({
  product,
  category,
  quantity,
  locked,
  onAdd,
}: Props) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const hasPhoto = Boolean(
    product.imageUrl && product.imageUrl !== failedImage,
  );
  const Icon = getQrMenuCategoryIcon(
    product.menuCategory,
    product.kitchenStation,
  );
  const drink =
    product.kitchenStation === "BAR" ||
    Icon === Coffee ||
    Icon === CupSoda ||
    Icon === GlassWater;
  const soldOut = product.stockQty <= 0;
  const reachedLimit = quantity >= product.stockQty;
  const actionLabel = soldOut
    ? "дууссан"
    : reachedLimit
      ? "үлдэгдэл бүгд сагсанд байна"
      : locked
        ? "одоогоор нэмэх боломжгүй"
        : "сагсанд нэмэх";

  return (
    <button
      type="button"
      className={styles.product}
      data-selected={quantity > 0}
      data-sold-out={soldOut}
      onClick={() => onAdd(product)}
      disabled={locked || reachedLimit}
      aria-label={`${product.name} ${actionLabel}, ${money(product.price)}${quantity ? `, сагсанд ${quantity}` : ""}${product.preparationMinutes ? `, ${product.preparationMinutes} мин` : ""}`}
    >
      <span
        className={styles.media}
        data-kind={hasPhoto ? "photo" : drink ? "drink" : "food"}
      >
        {hasPhoto && product.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={product.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailedImage(product.imageUrl)}
          />
        ) : (
          <span className={styles.coverArt} aria-hidden="true">
            {createElement(Icon, { strokeWidth: 1.65 })}
          </span>
        )}
        {!hasPhoto && (
          <span className={styles.coverCategory} aria-hidden="true">
            {category}
          </span>
        )}
        {quantity > 0 && (
          <span className={styles.quantity} aria-hidden="true">
            <Check size={12} strokeWidth={2.5} />
            {quantity}
          </span>
        )}
        {(reachedLimit || !locked) && (
          <span className={styles.add} aria-hidden="true">
            {reachedLimit ? (
              <span className={styles.stockState}>
                {soldOut ? "Дууссан" : "Сагсанд"}
              </span>
            ) : (
              <span className={styles.addSymbol}>
                <Plus size={20} strokeWidth={2.5} />
              </span>
            )}
          </span>
        )}
      </span>
      <span className={styles.productBody}>
        <span className={styles.productName}>{product.name}</span>
        <span className={styles.productMeta}>
          <span className={styles.price}>{money(product.price)}</span>
          {Boolean(product.preparationMinutes) && (
            <span className={styles.minutes}>
              <Clock3 size={14} aria-hidden="true" />
              {product.preparationMinutes} мин
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
