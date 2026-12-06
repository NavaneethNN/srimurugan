import { NextResponse } from "next/server";
import { refundFoodOrder } from "@/lib/foodRefund";

// Refunds a cancelled order in full, or retries a refund that failed. Admin auth is enforced by
// the proxy for every /api/admin route.

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, context: Context) {
  const orderId = Number((await context.params).id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return NextResponse.json({ error: "Invalid order ID." }, { status: 400 });
  try {
    const result = await refundFoodOrder(orderId, { type: "admin", name: "Admin" });
    if (result.ok) return NextResponse.json({ order: result.order });
    return NextResponse.json({ error: result.error, order: result.order ?? null }, { status: result.status });
  } catch (error) {
    console.error("Refund request failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "The refund could not be started. Please try again." }, { status: 500 });
  }
}
