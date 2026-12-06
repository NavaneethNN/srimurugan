import { NextRequest, NextResponse } from "next/server";
import { authenticatedCafeUser } from "@/lib/cafeSession";
import { parseOrderingSwitchInput, setOrderingSwitch } from "@/lib/cafeOrdering";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Cafe staff pause or resume online orders from the POS (kitchen closed, rush, stock-out).
export async function PUT(request: NextRequest) {
  const user = await authenticatedCafeUser(request.cookies.get("cafe-session")?.value);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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
    return NextResponse.json({ ordering: await setOrderingSwitch(input.open, input.note, user.name) });
  } catch (error) {
    console.error("Ordering switch failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to change ordering." }, { status: 500 });
  }
}
