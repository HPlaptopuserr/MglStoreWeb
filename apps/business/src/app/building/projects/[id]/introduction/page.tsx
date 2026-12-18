import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectIntroduction } from "@/features/building/euro-plaza/ProjectIntroduction";
export const metadata: Metadata = {
  title: "MGL Plaza доторх MGL MALL · Танилцуулга",
};
export default async function IntroductionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if ((await params).id !== "euro-plaza") notFound();
  return <ProjectIntroduction />;
}
