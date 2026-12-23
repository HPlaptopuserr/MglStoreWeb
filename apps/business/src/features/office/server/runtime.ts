import { cookies } from "next/headers";
import { businessApiBase } from "@/shared/server/api-config";
import { businessSameOrigin } from "@/shared/server/request-origin";
import { WORKFORCE_SESSION_COOKIE } from "@/shared/server/session-cookies";
export interface OfficeRuntime {
  apiBase: string;
  fetcher: typeof fetch;
  sameOrigin: (request: Request) => boolean;
  token: () => Promise<string | undefined>;
}
export const officeRuntime: OfficeRuntime = {
  apiBase: businessApiBase,
  fetcher: fetch,
  sameOrigin: businessSameOrigin,
  token: async () => (await cookies()).get(WORKFORCE_SESSION_COOKIE)?.value,
};
