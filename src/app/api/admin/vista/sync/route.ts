import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { syncOrderToVista } from "@/lib/vistaSync";

// POST { orderId, confirmNotInVista? }  – send / re-send one order
// POST { retryFailed: true }           – re-send every "failed" order (not "check" ones)
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { orderId?: unknown; confirmNotInVista?: unknown; retryFailed?: unknown } | null;
  if (!body) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  if (body.retryFailed === true) {
    const failed = await getDb().select({ id: foodOrders.id }).from(foodOrders)
      .where(and(eq(foodOrders.paymentStatus, "paid"), eq(foodOrders.vistaStatus, "failed")))
      .orderBy(desc(foodOrders.id)).limit(25);
    let sent = 0;
    const errors: string[] = [];
    for (const { id } of failed) {
      const result = await syncOrderToVista(id, { manual: true });
      if (result.ok && result.status === "sent") sent += 1;
      else if (!result.ok) errors.push(`#${id}: ${result.error}`);
    }
    return NextResponse.json({ attempted: failed.length, sent, errors: errors.slice(0, 10) });
  }

  const orderId = Number(body.orderId);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return NextResponse.json({ error: "Invalid order." }, { status: 400 });
  const result = await syncOrderToVista(orderId, { manual: true, confirmNotInVista: body.confirmNotInVista === true });
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
