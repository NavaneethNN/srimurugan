import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { cafeUsers } from "@/lib/schema";
import { createCafeSession } from "@/lib/cafeSession";
import { hashPin } from "@/lib/cafeAuth";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { normalizeUsername, STAFF_ROLE } from "@/lib/adminAuth";
import { PIN_PATTERN, STAFF_CODE_PATTERN, weakPinProblem } from "@/lib/cafeUsers";
import { clientIp, recordHits, throttleRetryAfter, THROTTLE_RULES } from "@/lib/throttle";

const GLOBAL_KEY = "cafe-login:all";

// A staff member creates their own PIN the first time they sign in (and again after the admin
// resets a forgotten one). Nobody else, the admin included, ever sees it. It can only be set while
// the account has no PIN, in one atomic update, so it can never overwrite an existing PIN.
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = ((await readJsonBody(request, 1_024)) as Record<string, unknown> | null) ?? {};
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const username = normalizeUsername(body.username);
  const pin = body.pin;
  if (!STAFF_CODE_PATTERN.test(username) || typeof pin !== "string" || !PIN_PATTERN.test(pin)) {
    return NextResponse.json({ error: "Enter your 4-digit user name and choose a 4-digit PIN." }, { status: 400 });
  }
  const weak = weakPinProblem(pin);
  if (weak) return NextResponse.json({ error: weak }, { status: 400 });
  const secret = process.env.SESSION_SECRET;
  if (!secret) return NextResponse.json({ error: "Cafe access is unavailable." }, { status: 503 });

  const ipKey = `cafe-login:ip:${clientIp(request)}`;
  try {
    const retryAfter = await throttleRetryAfter([ipKey, GLOBAL_KEY]);
    if (retryAfter > 0) {
      return NextResponse.json({ error: "Too many tries. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(retryAfter) } });
    }
    const [user] = await getDb().update(cafeUsers)
      .set({ pin: await hashPin(pin), lastLoginAt: new Date(), updatedAt: new Date() })
      .where(and(eq(cafeUsers.username, username), eq(cafeUsers.role, STAFF_ROLE), eq(cafeUsers.isActive, true), isNull(cafeUsers.pin)))
      .returning({ id: cafeUsers.id, name: cafeUsers.name });
    if (!user) {
      await recordHits([
        { key: ipKey, rule: THROTTLE_RULES.cafeLoginPerIp },
        { key: GLOBAL_KEY, rule: THROTTLE_RULES.cafeLoginGlobal },
      ]);
      return NextResponse.json({ error: "A PIN is already set for this user name. Sign in with it, or ask the admin to reset it." }, { status: 409 });
    }
    const response = NextResponse.json({ user });
    response.cookies.set("cafe-session", createCafeSession(user.id, secret), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 12,
      path: "/",
    });
    return response;
  } catch (error) {
    console.error("Cafe PIN setup error", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not save the PIN. Try again." }, { status: 500 });
  }
}
