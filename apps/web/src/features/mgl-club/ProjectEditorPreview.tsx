"use client";
import {
  ProjectPresentationHero,
  ProjectPresentationAbout,
  ProjectPresentationFacts,
  ProjectPresentationSection,
  ProjectPresentationPhotos,
  ProjectPresentationPlanHeader,
  ProjectPresentationContact,
  resolveProjectImageUrl,
} from "@mgl/ui/project-presentation";
import Image from "next/image";
import type { ProjectProgressContent } from "@mgl/types";
import { companySiteOrigin } from "@/lib/company-site-url";
import { API_BASE } from "@/lib/api";
import type { ProjectEditorPanel } from "./project-editor-types";
import styles from "./project-admin.module.css";

export function ProjectEditorPreview({
  content,
  panel,
  selectedSectionId,
  selectedPhotoId,
}: {
  content: ProjectProgressContent;
  panel: ProjectEditorPanel;
  selectedSectionId: string | null;
  selectedPhotoId: string | null;
}) {
  const assets = { assetOrigin: companySiteOrigin, apiOrigin: API_BASE };
  if (panel === "overview")
    return (
      <>
        <div data-preview-section="hero">
          <ProjectPresentationHero content={content} assets={assets} />
        </div>
        <div data-preview-section="about">
          <ProjectPresentationAbout content={content} assets={assets} />
        </div>
        <div data-preview-section="contact">
          <ProjectPresentationContact content={content} interactive={false} />
        </div>
      </>
    );
  if (panel === "facts")
    return content.facts.length ? (
      <ProjectPresentationFacts facts={content.facts} />
    ) : (
      <div className={styles.emptyPreview}>
        Үзүүлэлт нэмэхэд энд шууд харагдана.
      </div>
    );
  if (panel === "masterplan")
    return (
      <>
        <div className={styles.previewPlan}>
          {content.showMasterplan ? (
            <>
              <ProjectPresentationPlanHeader content={content} />
              <Image
                src={resolveProjectImageUrl(
                  "/building/euro-plaza/vision-mgl-mall-surrounding-parking.png",
                  assets,
                )}
                alt="Хотхоны ерөнхий төлөвлөлтийн дүрслэл"
                width={1671}
                height={941}
                unoptimized
              />
              <p>Ерөнхий төлөвлөлтийн интерактив зураг</p>
            </>
          ) : (
            <div className={styles.emptyPreview}>
              Ерөнхий төлөвлөлтийн хэсэг нийтэд харагдахгүй.
            </div>
          )}
        </div>
        <div className={styles.visibilityNote}>
          Орон сууцны төлөвлөлт:{" "}
          {content.showLayouts ? "Харагдана" : "Харагдахгүй"}
        </div>
      </>
    );
  if (panel === "sections") {
    const section =
      content.sections.find((item) => item.id === selectedSectionId) ??
      content.sections[0];
    return section ? (
      <ProjectPresentationSection
        section={section}
        index={content.sections.findIndex((item) => item.id === section.id)}
        assets={assets}
      />
    ) : (
      <div className={styles.emptyPreview}>
        Шинэ хэсэг нэмээд текст, зургаа оруулна уу.
      </div>
    );
  }
  const selected = content.photos.find((photo) => photo.id === selectedPhotoId);
  return (
    <ProjectPresentationPhotos
      content={{ ...content, photos: selected ? [selected] : content.photos }}
      assets={assets}
      interactive={false}
    />
  );
}
