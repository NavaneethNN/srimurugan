import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, isUniqueViolation } from "@/lib/db";
import { foodStations } from "@/lib/schema";
import { stationsQuery } from "@/lib/foodMenuDb";
import { parseStationInput } from "@/lib/foodMenuValidation";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Kitchen stations (where items are made). Each gets its own kitchen ticket; every POS screen
// chooses which printer prints which station.

export async function GET() {
  try {
    return NextResponse.json({ stations: await stationsQuery() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Unable to load stations", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to load stations." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  let input;
  try {
    input = parseStationInput(await readJsonBody(request, 1_024));
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid station." }, { status: 400 });
  }
  try {
    const db = getDb();
    // Names are unique ignoring case: "Bar" and "BAR" would be the same station on a ticket.
    const [clash] = await db.select({ id: foodStations.id }).from(foodStations)
      .where(sql`lower(${foodStations.name}) = lower(${input.name})`).limit(1);
    if (clash) return NextResponse.json({ error: "A station with this name already exists." }, { status: 409 });
    const [station] = await db.insert(foodStations).values(input).returning();
    return NextResponse.json({ station }, { status: 201 });
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: "A station with this name already exists." }, { status: 409 });
    console.error("Unable to create station", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to create the station." }, { status: 500 });
  }
}
