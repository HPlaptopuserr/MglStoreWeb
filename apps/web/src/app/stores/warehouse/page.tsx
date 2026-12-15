import type { Metadata } from "next";
import { WarehouseStore } from "@/features/warehouse-store/WarehouseStore";

export const metadata: Metadata = {
  title: "Төв агуулах — Нийлүүлэгчид | MGL Store",
  description:
    "Төв агуулахын нийлүүлэгчдийн барааг нэг дороос үзэж, захиалаарай.",
};

export default function WarehousePage() {
  return <WarehouseStore />;
}
