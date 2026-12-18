import type { ProjectProgressState } from "@mgl/types";
import { ProjectPresentationPhotos } from "@mgl/ui/project-presentation";
import { businessApiBase } from "@/shared/server/api-config";

export function ProjectProgressSection({
  state,
  unavailable,
}: {
  state: ProjectProgressState;
  unavailable: boolean;
}) {
  return (
    <ProjectPresentationPhotos
      id="progress"
      content={state.content}
      assets={{ apiOrigin: businessApiBase }}
      updatedAt={state.updatedAt}
      unavailable={unavailable}
      uploadHref="https://mglstore.mn/mgl-club/projects/euro-plaza?panel=photos"
    />
  );
}
