import Image from "next/image";
import type { ProjectProgressState } from "@mgl/types";
import { businessApiBase } from "@/shared/server/api-config";

export function ProjectProgressSection({
  state,
  unavailable,
}: {
  state: ProjectProgressState;
  unavailable: boolean;
}) {
  const { content } = state;
  return (
    <section id="progress" className="euro-section euro-progress">
      <p className="euro-eyebrow">ТӨСЛИЙН МЭДЭЭЛЭЛ</p>
      <h2>Бодит үйл явц</h2>
      {unavailable ? (
        <p role="alert">
          Шинэчилсэн мэдээллийг ачаалж чадсангүй. Түр хүлээгээд хуудсаа дахин
          ачаална уу.
        </p>
      ) : (
        <>
          {(content.statusLabel || content.completionLabel) && (
            <div className="euro-progress-status">
              {content.statusLabel && <span>{content.statusLabel}</span>}
              {content.completionLabel && (
                <span>{content.completionLabel}</span>
              )}
            </div>
          )}
          {content.photos.length ? (
            <div className="euro-progress-gallery">
              {content.photos.map((photo) => {
                const src = photo.imageUrl.startsWith("/api/")
                  ? `${businessApiBase}${photo.imageUrl}`
                  : photo.imageUrl;
                return (
                  <figure key={photo.id}>
                    <a
                      href={src}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${photo.caption || "Бодит зураг"} — бүтнээр харах`}
                    >
                      <Image
                        src={src}
                        alt={photo.caption || "Төслийн бодит үйл явцын зураг"}
                        width={1200}
                        height={800}
                        sizes="(max-width:760px) 100vw, 50vw"
                        unoptimized
                      />
                    </a>
                    <figcaption>
                      {photo.caption}
                      {photo.takenOn && (
                        <time dateTime={photo.takenOn}>{photo.takenOn}</time>
                      )}
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          ) : (
            <p className="euro-note">
              Төслийн бодит явцын зураг хараахан нэмэгдээгүй байна.
            </p>
          )}
          {state.updatedAt && (
            <p className="euro-note">
              Шинэчилсэн:{" "}
              <time dateTime={state.updatedAt}>
                {new Date(state.updatedAt).toLocaleDateString("mn-MN", {
                  timeZone: "Asia/Ulaanbaatar",
                })}
              </time>
            </p>
          )}
        </>
      )}
    </section>
  );
}
