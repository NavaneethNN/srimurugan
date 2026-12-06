import { NextRequest, NextResponse } from "next/server";
import { authenticatedCafeUser } from "@/lib/cafeSession";
import { stationsQuery } from "@/lib/foodMenuDb";

// Kitchen stations, for choosing which printer prints each station on a POS screen.
export async function GET(request: NextRequest) {
  const user = await authenticatedCafeUser(request.cookies.get("cafe-session")?.value);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ stations: await stationsQuery() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Unable to load stations", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to load stations." }, { status: 500 });
  }
}
