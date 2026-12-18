import type {
  ProjectFact,
  ProjectInfoSection,
  ProjectProgressContent,
} from "@mgl/types";

export interface ProjectPresentationAssets {
  assetOrigin?: string;
  apiOrigin?: string;
}

export interface ProjectPresentationHeroProps {
  content: Pick<
    ProjectProgressContent,
    "title" | "summary" | "address" | "heroImageUrl"
  >;
  assets?: ProjectPresentationAssets;
  chooseHref?: string;
  detailsHref?: string;
  eyebrow?: string;
}

export interface ProjectPresentationFactsProps {
  facts: readonly ProjectFact[];
}

export interface ProjectPresentationAboutProps {
  content: Pick<
    ProjectProgressContent,
    "title" | "description" | "aboutImageUrl"
  >;
  assets?: ProjectPresentationAssets;
  introductionHref?: string;
  id?: string;
}

export interface ProjectPresentationSectionProps {
  section: ProjectInfoSection;
  assets?: ProjectPresentationAssets;
  index?: number;
  id?: string;
}

export interface ProjectPresentationPlanHeaderProps {
  content: Pick<
    ProjectProgressContent,
    "masterplanTitle" | "masterplanDescription"
  >;
}

export interface ProjectPresentationPhotosProps {
  content: Pick<
    ProjectProgressContent,
    "statusLabel" | "completionLabel" | "photos"
  >;
  assets?: ProjectPresentationAssets;
  updatedAt?: string | null;
  unavailable?: boolean;
  uploadHref?: string;
  id?: string;
  interactive?: boolean;
}

export interface ProjectPresentationContactProps {
  content: Pick<ProjectProgressContent, "title" | "address" | "contactPhone">;
  introductionHref?: string;
  id?: string;
  interactive?: boolean;
}
