import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import type { ProjectProgressContent } from "@mgl/types";
import { ProjectHero } from "./ProjectHero";
import { MasterplanSection } from "./masterplan/MasterplanSection";

function imageUrl(url: string) {
  return url.startsWith("/api/")
    ? `${process.env.API_PROXY_TARGET || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"}${url}`
    : url;
}
export function ProjectOverview({
  content,
}: {
  content: ProjectProgressContent;
}) {
  return (
    <>
      <ProjectHero
        image={content.heroImageUrl ? imageUrl(content.heroImageUrl) : null}
        imageAlt="Mgl Plaza төслийн танилцуулгын зураг"
        eyebrow="Mgl Plaza · MGL ХОТХОН"
        title={content.title}
        description={content.summary}
        location={content.address}
        chooseHref="/building/projects/euro-plaza"
      />
      {content.facts.length > 0 && (
        <section className="euro-facts" aria-label="Төслийн гол үзүүлэлтүүд">
          {content.facts.map((fact) => (
            <div key={fact.id}>
              <strong>{fact.value}</strong>
              <span>{fact.label}</span>
            </div>
          ))}
        </section>
      )}
      {content.description && (
        <section id="about" className="euro-section euro-about">
          <div>
            <p className="euro-eyebrow">ТӨСЛИЙН ТУХАЙ</p>
            <h2>{content.title}</h2>
            <p style={{ whiteSpace: "pre-line" }}>{content.description}</p>
            <Link
              className="euro-text-link"
              href="/building/projects/euro-plaza/introduction"
            >
              MGL MALL танилцуулга ↗
            </Link>
          </div>
          {content.aboutImageUrl && (
            <figure>
              <Image
                src={imageUrl(content.aboutImageUrl)}
                alt="Төслийн танилцуулгын зураг"
                width={1170}
                height={846}
                sizes="(max-width:760px) 100vw, 50vw"
                unoptimized={
                  content.aboutImageUrl.startsWith("http") ||
                  content.aboutImageUrl.startsWith("/api/")
                }
              />
              <figcaption>Төслийн танилцуулга</figcaption>
            </figure>
          )}
        </section>
      )}
      {content.showMasterplan && (
        <section id="masterplan" className="euro-section euro-masterplan">
          <div className="euro-section-heading">
            <div>
              <p className="euro-eyebrow">ЕРӨНХИЙ ТӨЛӨВЛӨЛТ</p>
              <h2>{content.masterplanTitle}</h2>
            </div>
            <p style={{ whiteSpace: "pre-line" }}>
              {content.masterplanDescription}
            </p>
          </div>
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
      {content.sections.map((section) => (
        <section
          key={section.id}
          id={section.id}
          className={`euro-section${section.imageUrl ? " euro-about" : ""}`}
        >
          <div>
            <h2>{section.title}</h2>
            <p className="euro-editable-copy">{section.body}</p>
          </div>
          {section.imageUrl && (
            <figure>
              <Image
                src={imageUrl(section.imageUrl)}
                alt={section.caption || section.title}
                width={1170}
                height={846}
                sizes="(max-width:760px) 100vw, 50vw"
                unoptimized={
                  section.imageUrl.startsWith("http") ||
                  section.imageUrl.startsWith("/api/")
                }
              />
              {section.caption && <figcaption>{section.caption}</figcaption>}
            </figure>
          )}
        </section>
      ))}
    </>
  );
}
