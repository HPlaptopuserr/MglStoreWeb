import type { ProjectProgressContent } from "@mgl/types";
import { ProjectPresentationHero } from "@mgl/ui/project-presentation";
import { businessApiBase } from "@/shared/server/api-config";

export function ProjectHero({ content }: { content: ProjectProgressContent }) {
  const hasAbout = Boolean(content.description || content.aboutImageUrl);
  return (
    <ProjectPresentationHero
      content={content}
      assets={{ apiOrigin: businessApiBase }}
      chooseHref={
        content.showMasterplan || content.showLayouts
          ? "/building/projects/euro-plaza"
          : undefined
      }
      detailsHref={hasAbout ? "#about" : "#progress"}
    />
  );
}
