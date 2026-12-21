import { forwardOfficeMail } from "@/features/officemail/server/handlers/proxy";

async function forward(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return forwardOfficeMail(request, path);
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
export const DELETE = forward;
