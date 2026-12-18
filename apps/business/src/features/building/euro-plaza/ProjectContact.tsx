import Link from "next/link";
import { ProjectPresentationContact } from "@mgl/ui/project-presentation";

export function ProjectContact({
  phone = "95114691",
  title = "Mgl Plaza",
  address = "",
  editHref = "https://mglstore.mn/mgl-club/projects/euro-plaza",
}: {
  phone?: string;
  title?: string;
  address?: string;
  editHref?: string;
}) {
  return (
    <>
      <ProjectPresentationContact
        id="contact"
        content={{ title, address, contactPhone: phone }}
        introductionHref="/building/projects/euro-plaza/introduction"
      />
      <footer className="euro-footer">
        <Link href="/building/projects/euro-plaza">{title}</Link>
        <span>Орон сууц · Худалдаа · Үйлчилгээ</span>
        <a href={editHref}>Мэдээлэл засах ↗</a>
      </footer>
    </>
  );
}
