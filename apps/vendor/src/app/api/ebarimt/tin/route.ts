import { NextRequest, NextResponse } from "next/server";
import {
  EBARIMT_TIN_LOOKUP_UNAVAILABLE_MESSAGE,
  EbarimtTinNotFoundError,
  fetchEbarimtCompany,
} from "@/features/pos/api/ebarimt-tin";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  if (process.env.NEXT_PUBLIC_EBARIMT_ENABLED !== "true") {
    return NextResponse.json({ message: "eBarimt идэвхгүй байна." }, { status: 503, headers });
  }
  const regNo = request.nextUrl.searchParams.get("regNo")?.trim() ?? "";
  if (!/^\d{7}$/.test(regNo)) {
    return NextResponse.json({ message: "Байгууллагын регистр 7 оронтой байна." }, { status: 400, headers });
  }

  try {
    const company = await fetchEbarimtCompany(regNo, AbortSignal.timeout(10_000));
    return NextResponse.json(company, { headers });
  } catch (error: unknown) {
    if (error instanceof EbarimtTinNotFoundError) {
      return NextResponse.json({ message: error.message }, { status: 404, headers });
    }
    return NextResponse.json({ message: EBARIMT_TIN_LOOKUP_UNAVAILABLE_MESSAGE }, { status: 503, headers });
  }
}
