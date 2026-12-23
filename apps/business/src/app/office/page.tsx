import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { WORKFORCE_SESSION_COOKIE } from "@/shared/server/session-cookies";
import { OfficeApp } from "@/features/office/OfficeApp";
export const metadata: Metadata = {
  title: "Ажлын орчин · MGL Business",
  robots: { index: false, follow: false },
};
export default async function Page() {
  if (!(await cookies()).get(WORKFORCE_SESSION_COOKIE)?.value)
    redirect("/office/login");
  return <OfficeApp />;
}
