import { NextRequest, NextResponse } from "next/server";
import { and, eq, gt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { SEAT_EDIT_WINDOW_LABEL, SEAT_EDIT_WINDOW_MS, verifySeatEditToken } from "@/lib/foodOrderEdit";
import { normalizeSeat, seatError } from "@/lib/seat";
import { resolveSeat } from "@/lib/seatLayoutStore";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { appendStatusLog } from "@/lib/orderStatusUpdate";

const windowEnded = () => NextResponse.json(
  { error: `The ${SEAT_EDIT_WINDOW_LABEL} seat change window has ended. Please ask the cafe staff to help with your seat.` },
  { status: 403 },
);
const alreadyAccepted = (status: string) => NextResponse.json(
  { error: "The kitchen staff has already accepted your order and printed your ticket. Seat changes are no longer allowed.", status },
  { status: 409 },
);

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const orderId = Number(id);
  let body: unknown;
  try { body = await readJsonBody(request, 1_024); } catch (error) {
    return NextResponse.json({ error: error instanceof RequestTooLargeError ? "Request is too large." : "Invalid seat details." },
      { status: error instanceof RequestTooLargeError ? 413 : 400 });
  }
  const data = body as Record<string, unknown> | null;
  let seat = typeof data?.seat === "string" ? normalizeSeat(data.seat) : "";
  const invalidSeat = seatError(seat);

  if (!Number.isSafeInteger(orderId) || orderId < 1 || invalidSeat) {
    return NextResponse.json({ error: invalidSeat || "Enter a valid seat number." }, { status: 400 });
  }
  if (!verifySeatEditToken(data?.editToken, orderId)) return windowEnded();

  try {
    const seatMatch = await resolveSeat(seat);
    if (!seatMatch.ok) return NextResponse.json({ error: seatMatch.error, seatInvalid: true }, { status: 400 });
    seat = seatMatch.code;
    const db = getDb();
    const editable = and(eq(foodOrders.id, orderId), eq(foodOrders.paymentStatus, "paid"),
      gt(foodOrders.paidAt, new Date(Date.now() - SEAT_EDIT_WINDOW_MS)));

    // One statement: only a pending order inside the window changes, and the log entry is
    // appended in the database (the old seat comes from the row itself).
    const entry = sql`jsonb_build_object(
      'action', 'seat_updated', 'status', 'pending', 'actorType', 'customer',
      'actorName', coalesce(nullif(trim(${foodOrders.customerName}), ''), 'Customer'),
      'timestamp', ${new Date().toISOString()}::text,
      'note', 'Seat corrected from "' || ${foodOrders.seat} || '" to "' || ${seat}::text || '"')`;
    const [order] = await db.update(foodOrders)
      .set({ seat, updatedAt: new Date(), statusLogs: appendStatusLog(entry) })
      .where(and(editable, eq(foodOrders.status, "pending")))
      .returning({ id: foodOrders.id, seat: foodOrders.seat, status: foodOrders.status, amountPaise: foodOrders.amountPaise });
    if (order) return NextResponse.json({ order }, { headers: { "Cache-Control": "no-store" } });

    // Rare path: tell the customer why.
    const [latest] = await db.select({ status: foodOrders.status }).from(foodOrders).where(editable).limit(1);
    return latest && latest.status !== "pending" ? alreadyAccepted(latest.status) : windowEnded();
  } catch (error) {
    console.error("Food order seat update failed", error);
    return NextResponse.json({ error: "We could not update your seat. Please try again." }, { status: 500 });
  }
}
