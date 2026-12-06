import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { cafeUsers } from "@/lib/schema";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { normalizeUsername } from "@/lib/adminAuth";
import { USERNAME_PATTERN } from "@/lib/cafeUsers";
import { clientIp, recordHits, throttleRetryAfter, THROTTLE_RULES } from "@/lib/throttle";

const GLOBAL_KEY = "cafe-login:all";

// Step 1 of POS sign-in: has this user name made its PIN yet? A new staff member's PIN is empty
// until they create it at their first sign-in. Unknown user names count as wrong tries, so this
// cannot be used to list the accounts.
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = ((await readJsonBody(request, 1_024)) as Record<string, unknown> | null) ?? {};
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const username = normalizeUsername(body.username);
  if (!USERNAME_PATTERN.test(username)) return NextResponse.json({ error: "Enter your user name." }, { status: 400 });

  const ipKey = `cafe-login:ip:${clientIp(request)}`;
  try {
    const retryAfter = await throttleRetryAfter([ipKey, GLOBAL_KEY]);
    if (retryAfter > 0) {
      return NextResponse.json({ error: "Too many tries. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(retryAfter) } });
    }
    const [user] = await getDb().select({ pin: cafeUsers.pin, role: cafeUsers.role })
      .from(cafeUsers).where(and(eq(cafeUsers.username, username), eq(cafeUsers.isActive, true))).limit(1);
    // Only staff create their own PIN; an admin without one cannot sign in to the POS.
    const status = user?.pin ? "pin" : user?.role === "staff" ? "setup" : null;
    if (!status) {
      await recordHits([
        { key: ipKey, rule: THROTTLE_RULES.cafeLoginPerIp },
        { key: GLOBAL_KEY, rule: THROTTLE_RULES.cafeLoginGlobal },
      ]);
      return NextResponse.json({ error: "That user name is not on the list. Ask the admin." }, { status: 404 });
    }
    return NextResponse.json({ status }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Cafe user check error", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not check the user name. Try again." }, { status: 500 });
  }
}
