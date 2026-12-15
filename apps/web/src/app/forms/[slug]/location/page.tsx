import { notFound } from "next/navigation";
import { StoreOwnerLocationEditor } from "./StoreOwnerLocationEditor";

export const metadata = { title: "Дэлгүүрийн байршлаа нэмэх | MGL Store" };

export default async function StoreLocationPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (slug !== "ii8jbLVL") notFound();
  return <StoreOwnerLocationEditor />;
}
