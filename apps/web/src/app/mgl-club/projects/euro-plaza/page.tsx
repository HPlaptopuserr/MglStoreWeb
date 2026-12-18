import type { Metadata } from "next";
import { ProjectProgressEditor } from "@/features/mgl-club/ProjectProgressEditor";
export const metadata: Metadata = {
  title: "MGL Plaza · Мэдээлэл засах",
  robots: { index: false, follow: false },
};
export default function ProjectEditorPage() {
  return <ProjectProgressEditor />;
}
