"use client";

import { useEffect, useState } from "react";
import { API } from "@/lib/api";
import type {
  SharedCatalog,
  SharedProduct,
} from "@/features/shared-store/types";

export interface WarehouseSupplier {
  id: string;
  name: string;
  productCount: number;
}
export interface WarehouseSupplierProduct extends SharedProduct {
  supplier: Pick<WarehouseSupplier, "id" | "name">;
}
interface WarehouseCatalog extends Omit<SharedCatalog, "products"> {
  suppliers: WarehouseSupplier[];
  products: WarehouseSupplierProduct[];
}

export function useWarehouseSuppliers() {
  const [search, setSearch] = useState("");
  const [supplier, setSupplier] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<WarehouseCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const query = new URLSearchParams({
          view: "suppliers",
          search,
          supplier,
          limit: "24",
          offset: String(page * 24),
          supplierOffset: String(page * 12),
        });
        const response = await fetch(
          `${API}/store/mini-apps/shared-store/products?${query}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (!response.ok)
          throw new Error("Нийлүүлэгчдийн барааг ачаалж чадсангүй.");
        const catalog = (await response.json()) as WarehouseCatalog;
        if (catalog.configured && !Array.isArray(catalog.suppliers)) {
          throw new Error(
            "Агуулахын каталог шинэчлэгдэж байна. Түр хүлээгээд дахин оролдоно уу.",
          );
        }
        if (!controller.signal.aborted)
          setData((previous) => ({
            ...catalog,
            suppliers: catalog.suppliers ?? [],
            products:
              page && previous
                ? [
                    ...new Map(
                      [...previous.products, ...catalog.products].map(
                        (product) => [product.id, product],
                      ),
                    ).values(),
                  ]
                : catalog.products,
          }));
      } catch (cause: unknown) {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : "Алдаа гарлаа.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, supplier, page, revision]);
  return {
    data,
    search,
    supplier,
    loading,
    error,
    page,
    setSearch: (value: string) => {
      setSearch(value);
      setPage(0);
      setData((previous) =>
        previous ? { ...previous, products: [], hasMore: false } : null,
      );
    },
    setSupplier: (value: string) => {
      setSupplier(value);
      setPage(0);
      setData((previous) =>
        previous ? { ...previous, products: [], hasMore: false } : null,
      );
    },
    loadMore: () => setPage((value) => value + 1),
    retry: () => setRevision((value) => value + 1),
  };
}
