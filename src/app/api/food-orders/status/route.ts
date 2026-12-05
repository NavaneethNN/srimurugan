import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { confirmFoodPayment, foodOrderConfirmation } from "@/lib/foodPayment";
import { fetchRazorpayOrderPayments, isCapturedFoodPayment, razorpayKeyId } from "@/lib/razorpay";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { attachCustomerOrderSession, CUSTOMER_ORDER_COOKIE } from "@/lib/customerOrderSession";

export async function POST(request: NextRequest) {
  let body: unknown;
  try { body = await readJsonBody(request, 1_024); } catch (error) {
    return NextResponse.json({ error: error instanceof RequestTooLargeError ? "Request is too large." : "Invalid checkout." }, { status: error instanceof RequestTooLargeError ? 413 : 400 });
  }
  const checkoutKey = (body as Record<string, unknown> | null)?.checkoutKey;
  if (typeof checkoutKey !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(checkoutKey)) {
    return NextResponse.json({ error: "Invalid checkout." }, { status: 400 });
  }
  try {
    const [order] = await getDb().select().from(foodOrders).where(eq(foodOrders.checkoutKey, checkoutKey)).limit(1);
    if (!order) return NextResponse.json({ error: "Checkout not found." }, { status: 404 });
    if (order.status === "cancelled" || order.paymentStatus === "cancelled") {
      return NextResponse.json({ error: "This order was cancelled. Please start a fresh checkout.", cancelled: true }, { status: 410 });
    }
    if (order.paymentStatus === "paid") {
      return attachCustomerOrderSession(NextResponse.json({ paymentStatus: "paid", ...foodOrderConfirmation(order) }, { headers: { "Cache-Control": "no-store" } }), order.id, request.cookies.get(CUSTOMER_ORDER_COOKIE)?.value);
    }
    const expired = !!order.createdAt && Date.now() - new Date(order.createdAt).getTime() > 60 * 60 * 1000;
    const expiredResponse = () => NextResponse.json({ error: "Checkout session has expired. Please start a fresh order.", expired: true }, { status: 410 });
    if (!order.razorpayOrderId || !order.amountPaise) {
      if (expired) return expiredResponse();
      if (order.paymentStatus === "create_failed") return NextResponse.json({ error: "Checkout can be retried." }, { status: 404 });
      return NextResponse.json({ error: "Checkout is being prepared. Please retry shortly." },
        { status: 202, headers: { "Retry-After": "2", "Cache-Control": "no-store" } });
    }
    let payments = { items: [] as import("@/lib/razorpay").RazorpayPayment[] };
    try {
      payments = await fetchRazorpayOrderPayments(order.razorpayOrderId);
    } catch (e) {
      console.warn("Could not fetch Razorpay payments for order", order.razorpayOrderId, e instanceof Error ? e.message : e);
    }
    // Check captured payments first; fall back to authorized (confirmFoodPayment will capture it server-side).
    // This path is server-to-server only — no client signature is available here, so we rely on
    // Razorpay's own payment record rather than a webhook signature.
    const successful = payments.items.find((payment) => isCapturedFoodPayment(payment, order.razorpayOrderId!, payment.id, order.amountPaise!)) ||
      payments.items.find((payment) => payment.status === "authorized" && payment.id &&
        payment.order_id === order.razorpayOrderId && payment.amount === order.amountPaise && payment.currency === "INR");
    if (successful) {
      const confirmed = await confirmFoodPayment(order.id, order.razorpayOrderId, successful.id, order.amountPaise);
      if (confirmed) {
        return attachCustomerOrderSession(NextResponse.json({ paymentStatus: "paid", ...foodOrderConfirmation(confirmed) }, { headers: { "Cache-Control": "no-store" } }), confirmed.id, request.cookies.get(CUSTOMER_ORDER_COOKIE)?.value);
      }
      return NextResponse.json({ error: "Payment confirmation is delayed. Please try again shortly." }, { status: 503 });
    }
    // Only give up on an old checkout after confirming no payment was made for it (paid orders are never "expired").
    if (expired) return expiredResponse();
    return NextResponse.json({
      paymentStatus: "created", orderId: order.id, razorpayOrderId: order.razorpayOrderId,
      keyId: razorpayKeyId(), amountPaise: order.amountPaise, currency: "INR",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Food order status lookup failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Could not check payment status. Please try again." }, { status: 503 });
  }
}
