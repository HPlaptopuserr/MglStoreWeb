"use client";

import type { AdminSalesStore } from "@/lib/admin-sales-stores-api";
import { SalesStoreDetails } from "./SalesStoreDetails";
import { StatisticsDialog } from "./StatisticsDialog";

export function SalesStoreDetailsDialog({
  id,
  store,
  onDismiss,
}: {
  id: string;
  store: AdminSalesStore;
  onDismiss: () => void;
}) {
  return (
    <StatisticsDialog
      id={id}
      eyebrow="MGL Store-ууд"
      title={`${store.name} — дэлгэрэнгүй`}
      onDismiss={onDismiss}
    >
      <SalesStoreDetails store={store} />
    </StatisticsDialog>
  );
}
