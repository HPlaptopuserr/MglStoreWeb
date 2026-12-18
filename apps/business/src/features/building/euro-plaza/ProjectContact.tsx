import Link from "next/link";
import { Phone } from "lucide-react";
export function ProjectContact({
  phone = "95114691",
  title = "Mgl Plaza",
  editHref = "https://mglstore.mn/mgl-club/projects/euro-plaza",
}: {
  phone?: string;
  title?: string;
  editHref?: string;
}) {
  return (
    <>
      <section id="contact" className="euro-section euro-contact">
        <p className="euro-eyebrow">ХОЛБОО БАРИХ</p>
        <h2>{title}</h2>
        {phone && (
          <a
            className="euro-button"
            href={`tel:${phone.replace(/[^+\d]/g, "")}`}
          >
            <Phone size={18} />
            {phone}
          </a>
        )}
        <p>
          <Link
            href="/building/projects/euro-plaza/introduction"
            className="euro-text-link"
          >
            MGL MALL танилцуулга ↗
          </Link>
        </p>
      </section>
      <footer className="euro-footer">
        <Link href="/building/projects/euro-plaza">{title}</Link>
        <span>Орон сууц · Худалдаа · Үйлчилгээ</span>
        <a href={editHref}>Мэдээлэл засах ↗</a>
      </footer>
    </>
  );
}
