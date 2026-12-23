import { handleOfficeSession } from "@/features/office/server/handlers/session";
const handle = (request: Request) => handleOfficeSession(request);
export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
