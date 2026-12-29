import type { Metadata } from "next";
import { parsePosCreditVoucherCode } from "@mgl/types";
import { GiftVoucher } from "@/features/credit-voucher/GiftVoucher";

export const metadata: Metadata = {
  title: "Шинэ оны бэлэг | MGL Store",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  icons: { icon: "/gift/mgl.webp" },
};

export default async function GiftPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <GiftVoucher code={parsePosCreditVoucherCode(code)} />;
}
