import type { Metadata } from "next";
import { OfficeLogin } from "@/features/office/OfficeLogin";
export const metadata: Metadata = {
  title: "Ажлын орчин · Нэвтрэх",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <OfficeLogin />;
}
