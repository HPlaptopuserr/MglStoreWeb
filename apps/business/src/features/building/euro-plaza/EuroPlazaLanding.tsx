import { ApartmentLayouts } from "./ApartmentLayouts";
import { ProjectContact } from "./ProjectContact";
import { ProjectHeader } from "./ProjectHeader";
import { ProjectOverview } from "./ProjectOverview";
import { ProjectProgressSection } from "./ProjectProgressSection";
import { getReferenceProgress } from "../server/reference-progress";
import "./euro-plaza.css";

export async function EuroPlazaLanding() {
  const { state, unavailable } = await getReferenceProgress();
  const { content } = state;
  const hasAbout = Boolean(content.description || content.aboutImageUrl);
  const navigation = [
    ...(hasAbout ? [{ href: "#about", label: "Төслийн тухай" }] : []),
    ...(content.showMasterplan
      ? [{ href: "#masterplan", label: "Ерөнхий төлөвлөлт" }]
      : []),
    { href: "#progress", label: "Бодит үйл явц" },
    ...(content.showLayouts
      ? [{ href: "#layouts", label: "Байрны төлөвлөлт" }]
      : []),
  ];
  const store = (
    process.env.NEXT_PUBLIC_STORE_URL ||
    (process.env.NODE_ENV === "production"
      ? "https://mglstore.mn"
      : "http://localhost:3001")
  ).replace(/\/$/, "");
  return (
    <div className="euro-plaza">
      <a href="#project-content" className="euro-skip">
        Үндсэн агуулга руу
      </a>
      <ProjectHeader
        title={content.title}
        chooseHref={
          content.showMasterplan || content.showLayouts
            ? "/building/projects/euro-plaza"
            : undefined
        }
        navigation={navigation}
      />
      <main id="project-content" tabIndex={-1}>
        {unavailable && (
          <p role="alert" className="euro-content-notice">
            Шинэчилсэн мэдээлэл ачаалагдсангүй. Эх танилцуулгыг харуулж байна.
          </p>
        )}
        <ProjectOverview content={content} />
        <ProjectProgressSection state={state} unavailable={unavailable} />
        {content.showLayouts && (
          <ApartmentLayouts contactPhone={content.contactPhone} />
        )}
        <ProjectContact
          phone={content.contactPhone}
          title={content.title}
          address={content.address}
          editHref={`${store}/mgl-club/projects/euro-plaza`}
        />
      </main>
    </div>
  );
}
