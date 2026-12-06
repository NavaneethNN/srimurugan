import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { authenticatedCafeUser, verifyCafeSession } from "@/lib/cafeSession";
import { updateOrderStatus } from "@/lib/orderStatusUpdate";
import { staffOrderColumns } from "@/lib/foodOrderQueue";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

type Context = { params: Promise<{ id: string }> };

async function orderIdFrom(context: Context) {
  const orderId = Number((await context.params).id);
  return Number.isSafeInteger(orderId) && orderId >= 1 ? orderId : null;
}

export async function GET(request: NextRequest, context: Context) {
  const token = request.cookies.get("cafe-session")?.value;
  if (!verifyCafeSession(token, process.env.SESSION_SECRET)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = await orderIdFrom(context);
  if (!orderId) return NextResponse.json({ error: "Invalid order ID." }, { status: 400 });

  try {
    const [user, [order]] = await Promise.all([
      authenticatedCafeUser(token),
      getDb().select(staffOrderColumns).from(foodOrders).where(eq(foodOrders.id, orderId)).limit(1),
    ]);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    return NextResponse.json({ order }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Unable to fetch order", error);
    return NextResponse.json({ error: "Unable to fetch order." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  const user = await authenticatedCafeUser(request.cookies.get("cafe-session")?.value);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orderId = await orderIdFrom(context);
  let body: { status?: unknown; note?: unknown } | null;
  try {
    body = (await readJsonBody(request, 4_096)) as typeof body;
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  if (!orderId || !body || typeof body.status !== "string") {
    return NextResponse.json({ error: "Invalid order or status." }, { status: 400 });
  }
  if (body.status === "cancelled") {
    return NextResponse.json({ error: "Cafe staff cannot cancel orders. Please contact an admin." }, { status: 403 });
  }

  try {
    const result = await updateOrderStatus({
      orderId,
      nextStatus: body.status,
      actor: { type: "staff", id: user.id, name: user.name },
      note: typeof body.note === "string" ? body.note : undefined,
    });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ order: result.order });
  } catch (error) {
    console.error("Unable to update food order from POS", error);
    return NextResponse.json({ error: "Unable to update order." }, { status: 500 });
  }
}
