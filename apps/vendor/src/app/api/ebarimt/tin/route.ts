import { NextResponse } from "next/server";

// Organization lookup must originate from the cashier's local bridge.
// Hosted-server requests are rejected by eBarimt's network restrictions.
export async function GET() {
  return NextResponse.json(
    { message: "Байгууллагын лавлагааг кассын локал bridge-ээр хийнэ. PAX A35 Connect-ийг шалгана уу." },
    { status: 503 },
  );
}
