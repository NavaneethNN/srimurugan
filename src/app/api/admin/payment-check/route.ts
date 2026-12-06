import { NextResponse } from "next/server";
import { checkRazorpay } from "@/lib/razorpay";

// Admin-only (proxy.ts guards /api/admin). Open /api/admin/payment-check while signed in to the
// back office to see why online payments are switched off. It never shows a key or secret.
export async function GET() {
  const result = await checkRazorpay();
  return NextResponse.json(result, { status: result.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
