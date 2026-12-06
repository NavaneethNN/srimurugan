import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { authenticatedCafeUser } from "@/lib/cafeSession";
import { paidOrder } from "@/lib/foodOrderQueue";
import { isStationKey } from "@/lib/kitchenStations";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Kitchen ticket printing, shared by every POS screen. An order has one ticket per kitchen
// station (see kitchenStations.ts), recorded in kot_prints under the station's key.
//
// POST { station, auto: true }  – claim the first print of a station's ticket. Exactly one screen
//                                 wins, so a ticket is auto-printed once however many are open.
// POST { station, auto: false } – a person pressed Print: always allowed, recorded if first.
// DELETE ?station=…             – give back an auto-print claim this screen could not print.

type Context = { params: Promise<{ id: string }> };

async function orderId(context: Context) {
  const id = Number((await context.params).id);
  return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

export async function POST(request: NextRequest, context: Context) {
  const user = await authenticatedCafeUser(request.cookies.get("cafe-session")?.value);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = await orderId(context);
  let body: { auto?: unknown; station?: unknown } | null;
  try {
    body = (await readJsonBody(request, 256)) as typeof body;
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const station = body?.station;
  if (!id || typeof body?.auto !== "boolean" || !isStationKey(station)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  try {
    const printed = sql`(${foodOrders.kotPrints} -> ${station}::text) IS NOT NULL`;
    const entry = sql`jsonb_build_object(${station}::text, jsonb_build_object('at', now(), 'by', ${user.name}::text))`;
    const open = and(eq(foodOrders.id, id), paidOrder, inArray(foodOrders.status, ["pending", "preparing"]));
    const [row] = await getDb().update(foodOrders)
      // Only the first print is recorded; a reprint leaves the record as it is.
      .set({ kotPrints: sql`CASE WHEN ${printed} THEN ${foodOrders.kotPrints} ELSE ${foodOrders.kotPrints} || ${entry} END` })
      .where(body.auto ? and(open, sql`NOT ${printed}`) : open)
      .returning({ kotPrints: foodOrders.kotPrints });
    // For auto prints, no row means another screen already claimed it (or the order closed).
    return NextResponse.json({ claimed: !!row, kotPrints: row?.kotPrints ?? null });
  } catch (error) {
    console.error("KOT claim failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not record the ticket." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  const user = await authenticatedCafeUser(request.cookies.get("cafe-session")?.value);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = await orderId(context);
  const station = request.nextUrl.searchParams.get("station");
  if (!id || !isStationKey(station)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  try {
    // Only a claim made by this staff member in the last few minutes can be released.
    const claim = sql`${foodOrders.kotPrints} -> ${station}::text`;
    const [row] = await getDb().update(foodOrders)
      .set({ kotPrints: sql`${foodOrders.kotPrints} - ${station}::text` })
      .where(and(eq(foodOrders.id, id),
        sql`${claim} ->> 'by' = ${user.name}::text`,
        sql`(${claim} ->> 'at')::timestamptz > now() - interval '5 minutes'`))
      .returning({ kotPrints: foodOrders.kotPrints });
    return NextResponse.json({ released: !!row, kotPrints: row?.kotPrints ?? null });
  } catch (error) {
    console.error("KOT release failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not release the ticket." }, { status: 500 });
  }
}
