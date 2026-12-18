import type { Metadata } from "next";
import { ProjectProgressEditor } from "@/features/mgl-club/ProjectProgressEditor";
import { isProjectEditorPanel } from "@/features/mgl-club/project-editor-types";
export const metadata: Metadata = {
  title: "MGL Plaza · Танилцуулга удирдах",
  robots: { index: false, follow: false },
};
export default async function ProjectEditorPage({
  searchParams,
}: {
  searchParams: Promise<{ panel?: string | string[] }>;
}) {
  const { panel } = await searchParams;
  return (
    <ProjectProgressEditor
      initialPanel={isProjectEditorPanel(panel) ? panel : "overview"}
    />
  );
}
