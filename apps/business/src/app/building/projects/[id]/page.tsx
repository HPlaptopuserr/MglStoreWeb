import { EuroPlazaLanding } from "@/features/building/euro-plaza/EuroPlazaLanding";
import { EuroPlazaMasterplan } from "@/features/building/euro-plaza/EuroPlazaMasterplan";
import { notFound } from "next/navigation";
import { getWebsiteProject } from "@/features/building/server/building-website";
import { WebsiteProjectView } from "@/features/building/website/WebsiteProjectView";
import type { Metadata } from "next";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return id === "euro-plaza" ? { title: "Mgl Plaza — Хотхоны төлөвлөлт" } : {};
}

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    block?: string;
    floor?: string;
    region?: string;
    view?: string;
  }>;
}) {
  const { id } = await params;
  if (id === "euro-plaza") {
    const query = await searchParams;
    return query.view === "details" ? (
      <EuroPlazaLanding />
    ) : (
      <EuroPlazaMasterplan />
    );
  }
  const project = await getWebsiteProject(id);
  if (!project) notFound();
  return <WebsiteProjectView project={project} query={await searchParams} />;
}
