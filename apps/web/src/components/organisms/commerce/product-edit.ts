import type { ManagedProduct } from "@/app/profile/_components/managed-product.types";
import {
  buildQuickProductPatch,
  productPrice,
} from "@/app/profile/_components/managed-product-display";

export interface ProductEditValues {
  name: string;
  description: string;
  price: string;
  stock: string;
  images: string[];
}

export interface ProductEditPatch {
  name?: string;
  description?: string | null;
  price?: number;
  preorderPriceAmount?: number;
  stock?: number;
  images?: string[];
}

export function productEditValues(product: ManagedProduct): ProductEditValues {
  return {
    name: product.name,
    description: product.description ?? "",
    price: String(productPrice(product) ?? ""),
    stock: String(product.stock ?? 0),
    images: (product.images ?? []).flatMap((image) =>
      image.url ? [image.url] : [],
    ),
  };
}

export function buildProductEditPatch(
  product: ManagedProduct,
  values: ProductEditValues,
): ProductEditPatch {
  const name = values.name.trim();
  if (!name) throw new Error("Барааны нэрийг оруулна уу.");
  if (values.images.length > 5) throw new Error("5 хүртэл зураг оруулна уу.");
  const patch: ProductEditPatch = buildQuickProductPatch(
    product,
    values.price,
    values.stock,
  );
  if (name !== product.name) patch.name = name;
  const description = values.description.trim();
  if (description !== (product.description ?? ""))
    patch.description = description || null;
  const originalImages = productEditValues(product).images;
  if (
    values.images.length !== originalImages.length ||
    values.images.some((url, index) => url !== originalImages[index])
  ) {
    patch.images = values.images;
  }
  return patch;
}
