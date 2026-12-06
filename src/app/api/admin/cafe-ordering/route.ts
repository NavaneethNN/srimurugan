import { NextRequest, NextResponse } from "next/server";
import { getOrderingStatus, parseOrderingSwitchInput, setOrderingSwitch } from "@/lib/cafeOrdering";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Admin-only (proxy.ts): see or change whether customers can place online food orders.

export async function GET() {
  try {
    return NextResponse.json({ ordering: await getOrderingStatus({ fresh: true }) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Ordering status load failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to load ordering status." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  let body: unknown;
  try {
    body = await readJsonBody(request, 1_024);
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const input = parseOrderingSwitchInput(body);
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
  try {
    return NextResponse.json({ ordering: await setOrderingSwitch(input.open, input.note, "Admin") });
  } catch (error) {
    console.error("Ordering switch failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to change ordering." }, { status: 500 });
  }
}
