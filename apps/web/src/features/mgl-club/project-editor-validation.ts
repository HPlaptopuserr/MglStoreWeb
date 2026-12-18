import {
  defaultProjectProgress,
  parseProjectProgressContent,
  type ProjectProgressContent,
} from "@mgl/types";
import type { ProjectEditorIssue } from "./project-editor-types";

/** Use the shared publication schema; attach the failing editor panel for navigation. */
export function validateProjectEditorContent(
  content: ProjectProgressContent,
): ProjectEditorIssue | null {
  const base = defaultProjectProgress().content;
  if (
    !parseProjectProgressContent({
      ...base,
      title: content.title,
      summary: content.summary,
      description: content.description,
      address: content.address,
      contactPhone: content.contactPhone,
      heroImageUrl: content.heroImageUrl,
      aboutImageUrl: content.aboutImageUrl,
    })
  )
    return {
      panel: "overview",
      message: "Төслийн нэр, үндсэн мэдээлэл болон зургуудаа шалгана уу.",
    };
  if (!parseProjectProgressContent({ ...base, facts: content.facts }))
    return {
      panel: "facts",
      message:
        "Үзүүлэлт бүрийн утга, тайлбарыг гүйцээнэ үү. 12 хүртэл үзүүлэлт оруулна.",
    };
  if (
    !parseProjectProgressContent({
      ...base,
      masterplanTitle: content.masterplanTitle,
      masterplanDescription: content.masterplanDescription,
      showMasterplan: content.showMasterplan,
      showLayouts: content.showLayouts,
    })
  )
    return {
      panel: "masterplan",
      message: "Ерөнхий төлөвлөлтийн гарчиг, тайлбарыг шалгана уу.",
    };
  if (!parseProjectProgressContent({ ...base, sections: content.sections })) {
    const item = content.sections.find(
      (section) =>
        !parseProjectProgressContent({ ...base, sections: [section] }),
    );
    return {
      panel: "sections",
      itemId: item?.id,
      message:
        "Хэсэг бүрд гарчиг оруулж, текст болон зургийг шалгана уу. 30 хүртэл хэсэг нэмнэ.",
    };
  }
  if (
    !parseProjectProgressContent({
      ...base,
      statusLabel: content.statusLabel,
      completionLabel: content.completionLabel,
      photos: content.photos,
    })
  ) {
    const item = content.photos.find(
      (photo) => !parseProjectProgressContent({ ...base, photos: [photo] }),
    );
    return {
      panel: "photos",
      itemId: item?.id,
      message:
        "Бодит зураг бүрийн файл, тайлбар, огноог шалгана уу. 30 хүртэл зураг оруулна.",
    };
  }
  return null;
}
