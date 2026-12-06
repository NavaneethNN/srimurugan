import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { cafeUsers } from "@/lib/schema";
import { createCafeSession } from "@/lib/cafeSession";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { hashPin, verifyPassword, verifyPin } from "@/lib/cafeAuth";
import { normalizeUsername } from "@/lib/adminAuth";
import { PIN_PATTERN, USERNAME_PATTERN } from "@/lib/cafeUsers";
import { clearThrottle, clientIp, recordHits, throttleRetryAfter, THROTTLE_RULES } from "@/lib/throttle";

const GLOBAL_KEY = "cafe-login:all";

// POS sign-in: a user name (staff have a 4-digit one) and a 4-digit PIN. A 4-digit PIN has only
// 10,000 possibilities, so wrong guesses are limited per user name, per address and across all
// addresses. Blocked callers are refused before any PIN hashing happens.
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
  if (!USERNAME_PATTERN.test(username) || typeof pin !== "string" || !PIN_PATTERN.test(pin)) {
    return NextResponse.json({ error: "Enter your 4-digit user name and 4-digit PIN." }, { status: 400 });
  }
  const secret = process.env.SESSION_SECRET;
  if (!secret) return NextResponse.json({ error: "Cafe access is unavailable." }, { status: 503 });

  const ipKey = `cafe-login:ip:${clientIp(request)}`;
  const userKey = `cafe-login:user:${username}`;
  try {
    const db = getDb();
    const retryAfter = await throttleRetryAfter([ipKey, userKey, GLOBAL_KEY]);
    if (retryAfter > 0) {
      return NextResponse.json(
        { error: "Too many failed attempts. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      );
    }

    const [user] = await db.select({ id: cafeUsers.id, name: cafeUsers.name, pin: cafeUsers.pin })
      .from(cafeUsers).where(and(eq(cafeUsers.username, username), eq(cafeUsers.isActive, true))).limit(1);
    // An unknown user name still costs one hash, so the answer does not say whether it exists.
    const valid = user?.pin ? await verifyPin(pin, user.pin) : (await verifyPassword(pin, null), false);
    if (!user || !valid) {
      await recordHits([
        { key: ipKey, rule: THROTTLE_RULES.cafeLoginPerIp },
        { key: userKey, rule: THROTTLE_RULES.cafeLoginPerUser },
        { key: GLOBAL_KEY, rule: THROTTLE_RULES.cafeLoginGlobal },
      ]);
      return NextResponse.json({ error: "Wrong user name or PIN." }, { status: 401 });
    }

    // Upgrade a legacy plaintext PIN to a hash on its first successful use.
    const upgradedPin = user.pin!.startsWith("s1:") ? {} : { pin: await hashPin(pin) };
    await Promise.all([
      db.update(cafeUsers).set({ ...upgradedPin, lastLoginAt: new Date() }).where(eq(cafeUsers.id, user.id)),
      clearThrottle([ipKey, userKey]),
    ]);

    const response = NextResponse.json({ user: { id: user.id, name: user.name } });
    response.cookies.set("cafe-session", createCafeSession(user.id, secret), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 12,
      path: "/",
    });
    return response;
  } catch (error) {
    console.error("Cafe login error", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}

export async function DELETE() {
  const response = NextResponse.json({ success: true });
  response.cookies.delete("cafe-session");
  return response;
}
