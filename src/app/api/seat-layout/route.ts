import { NextResponse } from "next/server";
import { getSeatLayout } from "@/lib/seatLayoutStore";

// Public: the seat map customers pick from when ordering.
export async function GET() {
  try {
    const { layout } = await getSeatLayout();
    return NextResponse.json({ layout }, { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=300" } });
  } catch (error) {
    console.error("Seat layout load failed", error);
    return NextResponse.json({ error: "Unable to load seats." }, { status: 500 });
  }
}
