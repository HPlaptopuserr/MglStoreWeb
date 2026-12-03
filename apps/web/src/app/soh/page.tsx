import type { Metadata } from "next";
import { SohPortal } from "@/features/soh/SohPortal";
export const metadata: Metadata = {
  title: "Манай СӨХ | MGL Store",
  description: "СӨХ-ийн төлбөр, бүртгэл, Minu Dynamic QR, имэйл сануулга.",
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const { view } = await searchParams;
  return <SohPortal mode="resident" embedded={view === "app"} />;
}
