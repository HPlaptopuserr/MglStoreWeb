import type { Metadata } from "next";
import { MallConversionPresentation } from "@/features/mgl-mall/MallPresentation";

export const metadata: Metadata = {
  title: "Бэлэн объектоо MGL MALL болгох",
  description:
    "Бэлэн худалдаа, үйлчилгээний объектоо MGL MALL сүлжээнд оруулах хамтын ажиллагааны санал.",
};

export default function MallConversionPage() {
  return <MallConversionPresentation />;
}
