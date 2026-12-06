import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { updateOrderStatus } from "@/lib/orderStatusUpdate";
import { refundFoodOrder } from "@/lib/foodRefund";
import { noteOpenVistaBooking } from "@/lib/vistaSync";
import { staffOrderColumns } from "@/lib/foodOrderQueue";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

type Context = { params: Promise<{ id: string }> };

async function orderIdFrom(context: Context) {
  const orderId = Number((await context.params).id);
  return Number.isSafeInteger(orderId) && orderId >= 1 ? orderId : null;
}

export async function GET(_request: NextRequest, context: Context) {
  const orderId = await orderIdFrom(context);
  if (!orderId) return NextResponse.json({ error: "Invalid order ID." }, { status: 400 });
  try {
    const [order] = await getDb().select(staffOrderColumns).from(foodOrders).where(eq(foodOrders.id, orderId)).limit(1);
    if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    return NextResponse.json({ order }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Unable to fetch food order", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to fetch order." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  const orderId = await orderIdFrom(context);
  let body: { status?: unknown; note?: unknown; reason?: unknown; staffName?: unknown; refund?: unknown } | null;
  try {
    body = (await readJsonBody(request, 4_096)) as typeof body;
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  if (!orderId || !body || typeof body.status !== "string" ||
      (body.refund !== undefined && (typeof body.refund !== "boolean" || body.status !== "cancelled"))) {
    return NextResponse.json({ error: "Invalid order or status." }, { status: 400 });
  }

  try {
    // This route sits behind the admin proxy, so the actor is always an admin.
    const staffName = typeof body.staffName === "string" ? body.staffName.trim().slice(0, 120) : "";
    const result = await updateOrderStatus({
      orderId,
      nextStatus: body.status,
      actor: { type: "admin", name: staffName || "Admin" },
      note: typeof body.note === "string" ? body.note : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
    // Cancelling here does not cancel the Vista booking: record that someone must do it in Vista.
    const order = body.status === "cancelled" && result.order?.vistaBookingId
      ? (await noteOpenVistaBooking(orderId)) ?? result.order
      : result.order;
    if (!body.refund) return NextResponse.json({ order });
    // Cancel and refund: the cancellation stands even if the refund fails; it can be retried.
    const refund = await refundFoodOrder(orderId, { type: "admin", name: staffName || "Admin" });
    return NextResponse.json(refund.ok
      ? { order: refund.order }
      : { order: refund.order ?? order, refundError: refund.error });
  } catch (error) {
    console.error("Unable to update food order", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to update order." }, { status: 500 });
  }
}
