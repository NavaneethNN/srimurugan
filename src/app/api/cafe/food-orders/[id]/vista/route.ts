import { NextRequest, NextResponse } from "next/server";
import { authenticatedCafeUser } from "@/lib/cafeSession";
import { syncOrderToVista } from "@/lib/vistaSync";

// POS "Send to Vista again". Staff can retry a failed send, but cannot override a
// "check Vista" order: that needs a manager to confirm it isn't already in Vista.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await authenticatedCafeUser(request.cookies.get("cafe-session")?.value);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = Number((await params).id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return NextResponse.json({ error: "Invalid order." }, { status: 400 });
  const result = await syncOrderToVista(orderId, { manual: true });
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
