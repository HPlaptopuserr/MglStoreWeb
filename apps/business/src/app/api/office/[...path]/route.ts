import { forwardOffice } from "@/features/office/server/handlers/proxy";
const handle = async (
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) => forwardOffice(request, (await context.params).path);
export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
