import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { foodOrderConfirmation } from "@/lib/foodPayment";
import { CUSTOMER_ORDER_COOKIE, verifyCustomerOrderSessionIds } from "@/lib/customerOrderSession";

export async function GET(request: NextRequest) {
  const noStore = { "Cache-Control": "no-store" };
  const ids = verifyCustomerOrderSessionIds(request.cookies.get(CUSTOMER_ORDER_COOKIE)?.value, process.env.SESSION_SECRET);
  if (!ids.length) return NextResponse.json({ error: "No current order." }, { status: 401, headers: noStore });
  try {
    const orders = await getDb().select().from(foodOrders).where(and(
      inArray(foodOrders.id, ids), eq(foodOrders.paymentStatus, "paid"),
      isNotNull(foodOrders.razorpayPaymentId), isNotNull(foodOrders.paidAt),
    ));
    orders.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    const [latest, ...others] = orders;
    if (!latest) return NextResponse.json({ error: "Order not found." }, { status: 404, headers: noStore });
    return NextResponse.json({
      ...foodOrderConfirmation(latest),
      otherOrders: others.map((order) => ({
        id: order.id, status: order.status, seat: order.seat, amountPaise: order.amountPaise,
        itemCount: (order.items as { quantity: number }[]).reduce((sum, item) => sum + item.quantity, 0),
      })),
    }, { headers: noStore });
  } catch (error) {
    console.error("Customer order status lookup failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not load order status." }, { status: 503, headers: noStore });
  }
}
