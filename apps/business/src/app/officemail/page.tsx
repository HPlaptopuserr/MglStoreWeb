import type { Metadata } from "next";
import OfficeMail from "@/features/officemail/OfficeMail";
import "@/features/officemail/office-mail.css";

export const metadata: Metadata = {
  title: "Албан имэйл",
  robots: { index: false, follow: false },
};

export default function OfficeMailPage() {
  return (
    <div className="office-mail-root">
      <OfficeMail />
    </div>
  );
}
