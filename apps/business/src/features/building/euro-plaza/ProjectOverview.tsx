import { Suspense } from "react";
import type { ProjectProgressContent } from "@mgl/types";
import {
  ProjectPresentationAbout,
  ProjectPresentationFacts,
  ProjectPresentationPlanHeader,
  ProjectPresentationSection,
} from "@mgl/ui/project-presentation";
import { businessApiBase } from "@/shared/server/api-config";
import { ProjectHero } from "./ProjectHero";
import { MasterplanSection } from "./masterplan/MasterplanSection";

export function ProjectOverview({
  content,
}: {
  content: ProjectProgressContent;
}) {
  const assets = { apiOrigin: businessApiBase };
  return (
    <>
      <ProjectHero content={content} />
      <ProjectPresentationFacts facts={content.facts} />
      <ProjectPresentationAbout
        id="about"
        content={content}
        assets={assets}
        introductionHref="/building/projects/euro-plaza/introduction"
      />
      {content.showMasterplan && (
        <section id="masterplan" className="euro-section euro-masterplan">
          <ProjectPresentationPlanHeader content={content} />
          <Suspense
            fallback={
              <div className="masterplan-loading" role="status">
                Блок, давхрын мэдээлэл ачаалж байна…
              </div>
            }
          >
            <MasterplanSection />
          </Suspense>
        </section>
      )}
      {content.sections.map((section, index) => (
        <ProjectPresentationSection
          key={section.id}
          id={section.id}
          section={section}
          index={index}
          assets={assets}
        />
      ))}
    </>
  );
}
