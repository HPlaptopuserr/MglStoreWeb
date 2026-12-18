import type { ProjectProgressContent } from "@mgl/types";

export const projectEditorPanels = [
  {
    id: "overview",
    label: "Үндсэн мэдээлэл",
    description: "Нэр, байршил, төслийн тухай болон нүүрний зураг",
  },
  {
    id: "facts",
    label: "Төслийн үзүүлэлт",
    description: "Тоон мэдээлэл, гол үзүүлэлтүүд",
  },
  {
    id: "masterplan",
    label: "Ерөнхий төлөвлөлт",
    description: "Төлөвлөлтийн тайлбар, харагдах хэсгүүд",
  },
  {
    id: "sections",
    label: "Мэдээллийн хэсгүүд",
    description: "Гарчиг, тайлбар, зурагтай хэсгүүд",
  },
  {
    id: "photos",
    label: "Бодит зураг",
    description: "Бодит явцын зураг, тайлбар, огноо",
  },
] as const;
export type ProjectEditorPanel = (typeof projectEditorPanels)[number]["id"];
export interface ProjectEditorIssue {
  panel: ProjectEditorPanel;
  message: string;
  itemId?: string;
}
export interface ProjectEditorFieldsProps {
  content: ProjectProgressContent;
  disabled: boolean;
  uploadUrl: string;
  onChange: (patch: Partial<ProjectProgressContent>) => void;
  onUpdate: (
    update: (content: ProjectProgressContent) => ProjectProgressContent,
  ) => void;
  onBusy: (id: string, busy: boolean) => void;
}

export function isProjectEditorPanel(
  value: unknown,
): value is ProjectEditorPanel {
  return projectEditorPanels.some((panel) => panel.id === value);
}
