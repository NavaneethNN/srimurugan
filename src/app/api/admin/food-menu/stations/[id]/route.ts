import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, ne, sql } from "drizzle-orm";
import { getDb, isUniqueViolation } from "@/lib/db";
import { foodProducts, foodStations } from "@/lib/schema";
import { parseStationInput } from "@/lib/foodMenuValidation";
import { parseRecordId } from "@/lib/movieInput";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, { params }: Context) {
  const id = parseRecordId((await params).id);
  if (!id) return NextResponse.json({ error: "Invalid station." }, { status: 400 });
  let input;
  try {
    input = parseStationInput(await readJsonBody(request, 1_024));
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid station." }, { status: 400 });
  }
  try {
    const db = getDb();
    const [[clash], [station]] = await db.batch([
      db.select({ id: foodStations.id }).from(foodStations)
        .where(and(ne(foodStations.id, id), sql`lower(${foodStations.name}) = lower(${input.name})`)).limit(1),
      db.update(foodStations).set(input)
        .where(and(eq(foodStations.id, id), sql`NOT EXISTS (SELECT 1 FROM ${foodStations} other
          WHERE other.id <> ${id} AND lower(other.name) = lower(${input.name}))`))
        .returning(),
    ]);
    if (clash) return NextResponse.json({ error: "A station with this name already exists." }, { status: 409 });
    if (!station) return NextResponse.json({ error: "Station not found." }, { status: 404 });
    return NextResponse.json({ station });
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: "A station with this name already exists." }, { status: 409 });
    console.error("Unable to update station", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to update the station." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const id = parseRecordId((await params).id);
  if (!id) return NextResponse.json({ error: "Invalid station." }, { status: 400 });
  try {
    const db = getDb();
    const [usage] = await db.select({ total: count() }).from(foodProducts).where(eq(foodProducts.stationId, id));
    if (usage.total > 0) {
      return NextResponse.json({ error: `${usage.total} product${usage.total === 1 ? " uses" : "s use"} this station. Move them to another station first.` }, { status: 409 });
    }
    const [station] = await db.delete(foodStations).where(eq(foodStations.id, id)).returning({ id: foodStations.id });
    if (!station) return NextResponse.json({ error: "Station not found." }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Unable to delete station", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to delete the station." }, { status: 500 });
  }
}
