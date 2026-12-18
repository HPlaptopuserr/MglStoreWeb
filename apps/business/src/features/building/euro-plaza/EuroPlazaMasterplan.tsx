import { Suspense } from "react";
import { MasterplanSection } from "./masterplan/MasterplanSection";
import "./euro-plaza.css";
import "./masterplan/masterplan-page.css";
import "./masterplan/experience.css";

export function EuroPlazaMasterplan() {
  return (
    <main className="euro-plaza masterplan-page">
      <Suspense
        fallback={
          <div className="masterplan-page-loading" role="status">
            Хотхоны зураг, блокийн мэдээллийг ачаалж байна…
          </div>
        }
      >
        <MasterplanSection fullPage />
      </Suspense>
    </main>
  );
}
