import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_SEAT_LAYOUT, listSeats, validateLayout, type SeatLayout } from "@/lib/seatLayout";
import { getSeatLayout, saveSeatLayout } from "@/lib/seatLayoutStore";

// Admin-only (proxy.ts): read / replace the auditorium seat layout.
export async function GET() {
  try {
    const { layout, saved } = await getSeatLayout();
    return NextResponse.json({ layout, saved, defaultLayout: DEFAULT_SEAT_LAYOUT }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Seat layout load failed", error);
    return NextResponse.json({ error: "Unable to load the seat layout." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { layout?: SeatLayout } | null;
  const layout = body?.layout;
  const problems = validateLayout(layout);
  if (!layout || problems.length) return NextResponse.json({ error: "Please fix the layout first.", problems }, { status: 400 });

  const clean: SeatLayout = {
    version: 1,
    sections: layout.sections.map((section) => ({
      id: section.id,
      name: section.name.trim(),
      ...(section.priceLabel?.trim() ? { priceLabel: section.priceLabel.trim() } : {}),
      ...(section.seatPrefix?.trim() ? { seatPrefix: section.seatPrefix.trim() } : {}),
      rows: section.rows.map((row) => ({ label: row.label.trim().toUpperCase(), spec: row.spec.trim(), ...(row.gapBefore ? { gapBefore: true } : {}) })),
    })),
    blocked: [],
  };
  // Keep only blocked codes that still exist in the new layout.
  const existing = new Set(listSeats(clean).map((seat) => seat.code));
  clean.blocked = [...new Set(layout.blocked.filter((code) => existing.has(code)))];

  try {
    await saveSeatLayout(clean);
    return NextResponse.json({ layout: clean, saved: true, seatCount: existing.size });
  } catch (error) {
    console.error("Seat layout save failed", error);
    return NextResponse.json({ error: "Unable to save the seat layout." }, { status: 500 });
  }
}
