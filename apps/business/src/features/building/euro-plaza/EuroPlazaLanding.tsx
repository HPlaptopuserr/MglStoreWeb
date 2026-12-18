import { ApartmentLayouts } from "./ApartmentLayouts";
import { ProjectContact } from "./ProjectContact";
import { ProjectHeader } from "./ProjectHeader";
import { ProjectOverview } from "./ProjectOverview";
import { ProjectProgressSection } from "./ProjectProgressSection";
import { getReferenceProgress } from "../server/reference-progress";
import "./euro-plaza.css";

export async function EuroPlazaLanding() {
  const { state, unavailable } = await getReferenceProgress();
  const store = (
    process.env.NEXT_PUBLIC_STORE_URL ||
    (process.env.NODE_ENV === "production"
      ? "https://mglstore.mn"
      : "http://localhost:3001")
  ).replace(/\/$/, "");
  return (
    <div className="euro-plaza">
      <a href="#about" className="euro-skip">
        Үндсэн агуулга руу
      </a>
      <ProjectHeader
        title={state.content.title}
        chooseHref="/building/projects/euro-plaza"
        navigation={[
          { href: "#about", label: "Төслийн тухай" },
          { href: "#masterplan", label: "Ерөнхий төлөвлөлт" },
          { href: "#progress", label: "Бодит үйл явц" },
        ]}
      />
      <main>
        {unavailable && (
          <p role="alert" className="euro-content-notice">
            Шинэчилсэн мэдээлэл ачаалагдсангүй. Эх танилцуулгыг харуулж байна.
          </p>
        )}
        <ProjectOverview content={state.content} />
        <ProjectProgressSection state={state} unavailable={unavailable} />
        {state.content.showLayouts && <ApartmentLayouts />}
        <ProjectContact
          phone={state.content.contactPhone}
          title={state.content.title}
          editHref={`${store}/mgl-club/projects/euro-plaza`}
        />
      </main>
    </div>
  );
}
