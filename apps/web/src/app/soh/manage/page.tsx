import type { Metadata } from "next";
import { SohPortal } from "@/features/soh/SohPortal";
export const metadata: Metadata = { title: "СӨХ удирдлага | MGL Store" };
export default function Page() {
  return <SohPortal mode="admin" />;
}
