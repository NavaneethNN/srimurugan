import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { cafeUsers } from "@/lib/schema";
import { ADMIN_SESSION_SECONDS, createAdminSession } from "@/lib/adminSession";
import { authenticatedAdmin, checkAdminCredentials } from "@/lib/adminAuth";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { clearThrottle, clientIp, recordHits, throttleRetryAfter, THROTTLE_RULES } from "@/lib/throttle";

const GLOBAL_KEY = "admin-login:all";

function tooManyAttempts(retryAfter: number) {
  return NextResponse.json(
    { error: `Too many failed attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).` },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

/** The signed-in admin, for the back-office pages. */
export async function GET(request: NextRequest) {
  const admin = await authenticatedAdmin(request.cookies.get("admin-session")?.value);
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ user: { id: admin.id, name: admin.name, username: admin.username } },
    { headers: { "Cache-Control": "no-store" } });
}

// Back-office sign-in with an admin account's user name and password.
export async function POST(request: NextRequest) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return NextResponse.json({ error: "Admin access is not configured." }, { status: 503 });
  let body: unknown;
  try { body = await readJsonBody(request, 1_024); } catch (error) {
    return NextResponse.json({ error: error instanceof RequestTooLargeError ? "Request is too large." : "Invalid request." }, { status: error instanceof RequestTooLargeError ? 413 : 400 });
  }

  // Failed guesses are counted per address and in total; a blocked caller is refused before the
  // password is even checked.
  const ipKey = `admin-login:ip:${clientIp(request)}`;
  try {
    const retryAfter = await throttleRetryAfter([ipKey, GLOBAL_KEY]);
    if (retryAfter > 0) return tooManyAttempts(retryAfter);

    const fields = (body ?? {}) as Record<string, unknown>;
    const admin = await checkAdminCredentials(fields.username, fields.password);
    if (!admin) {
      await recordHits([
        { key: ipKey, rule: THROTTLE_RULES.adminLoginPerIp },
        { key: GLOBAL_KEY, rule: THROTTLE_RULES.adminLoginGlobal },
      ]);
      return NextResponse.json({ error: "Wrong user name or password." }, { status: 401 });
    }

    await Promise.all([
      clearThrottle([ipKey]),
      getDb().update(cafeUsers).set({ lastLoginAt: new Date() }).where(eq(cafeUsers.id, admin.id)),
    ]);
    const response = NextResponse.json({ success: true, user: { id: admin.id, name: admin.name, username: admin.username } });
    response.cookies.set("admin-session", createAdminSession(admin.id, admin.passwordHash, secret), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: ADMIN_SESSION_SECONDS,
      path: "/",
    });
    return response;
  } catch (error) {
    console.error("Admin login failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Login is temporarily unavailable." }, { status: 503 });
  }
}

export async function DELETE() {
  const response = NextResponse.json({ success: true });
  response.cookies.delete("admin-session");
  return response;
}
