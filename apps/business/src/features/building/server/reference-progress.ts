import "server-only";
import { defaultProjectProgress, parseProjectProgressState } from "@mgl/types";
import { businessApiBase } from "@/shared/server/api-config";

export async function getReferenceProgress() {
  try {
    const response = await fetch(
      `${businessApiBase}/api/building/reference-projects/euro-plaza`,
      { cache: "no-store", signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) throw new Error("Project unavailable");
    const state = parseProjectProgressState(await response.json());
    if (!state) throw new Error("Invalid project");
    return { state, unavailable: false };
  } catch {
    return { state: defaultProjectProgress(), unavailable: true };
  }
}
