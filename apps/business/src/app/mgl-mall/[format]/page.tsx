import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MallFormatPresentation } from "@/features/mgl-mall/MallPresentation";
import { mallFormats } from "@/features/mgl-mall/content";

interface PageProps {
  params: Promise<{ format: string }>;
}

export function generateStaticParams() {
  return mallFormats.map((format) => ({ format: format.id }));
}

export const dynamicParams = false;

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { format: id } = await params;
  const format = mallFormats.find((item) => item.id === id);
  return format
    ? { title: `${format.name} — Танилцуулга`, description: format.description }
    : {};
}

export default async function MglMallFormatPage({ params }: PageProps) {
  const { format: id } = await params;
  const format = mallFormats.find((item) => item.id === id);
  if (!format) notFound();
  return <MallFormatPresentation format={format} />;
}
