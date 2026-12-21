"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { MglAppBootLoader } from "@mgl/ui/mgl-app-boot-loader";

export function OrgAppBootLoader() {
  const segment = useSelectedLayoutSegment();
  if (segment === "menu") return null;
  return (
    <MglAppBootLoader
      label="Байгууллагын portal ачааллаж байна"
      className="org-app-boot-loader"
    />
  );
}
