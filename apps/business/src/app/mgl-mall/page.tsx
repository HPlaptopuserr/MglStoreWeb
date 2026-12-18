import type { Metadata } from "next";
import { MallOverview } from "@/features/mgl-mall/MallPresentation";

export const metadata: Metadata = {
  title: "MGL MALL — Худалдаа, үйлчилгээний төвүүд",
  description:
    "MGL MALL S, M, L, XL загваруудын төсөв, талбай, төлөвлөсөн байршлууд болон MGL PLAZA хотхоны танилцуулга.",
};

export default function MglMallPage() {
  return <MallOverview />;
}
