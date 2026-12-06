import { NextRequest, NextResponse } from "next/server";
import { checkAdminCredentials } from "@/lib/adminAuth";
import { authenticatedCafeUser } from "@/lib/cafeSession";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { clearThrottle, clientIp, recordHits, throttleRetryAfter, THROTTLE_RULES } from "@/lib/throttle";

// Only an admin may change a POS screen's printer settings. An admin signed in to the POS is let
// straight in; anyone else must enter an admin's user name and password. It only checks them:
// no admin session is given. Wrong guesses count against the same limits as the back-office
// sign-in, so this is no side door for guessing.

export async function POST(request: NextRequest) {
  const user = await authenticatedCafeUser(request.cookies.get("cafe-session")?.value);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.isAdmin) return NextResponse.json({ ok: true, by: user.name }, { headers: { "Cache-Control": "no-store" } });

  let body: unknown;
  try {
    body = await readJsonBody(request, 1_024);
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }

  const ipKey = `admin-login:ip:${clientIp(request)}`;
  const globalKey = "admin-login:all";
  try {
    const retryAfter = await throttleRetryAfter([ipKey, globalKey]);
    if (retryAfter > 0) {
      return NextResponse.json({ error: `Too many wrong passwords. Try again in ${Math.ceil(retryAfter / 60)} minute(s).` },
        { status: 429, headers: { "Retry-After": String(retryAfter) } });
    }
    const fields = (body ?? {}) as Record<string, unknown>;
    const admin = await checkAdminCredentials(fields.username, fields.password);
    if (!admin) {
      await recordHits([
        { key: ipKey, rule: THROTTLE_RULES.adminLoginPerIp },
        { key: globalKey, rule: THROTTLE_RULES.adminLoginGlobal },
      ]);
      return NextResponse.json({ error: "Wrong admin user name or password." }, { status: 403 });
    }
    await clearThrottle([ipKey]);
    return NextResponse.json({ ok: true, by: admin.name }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Printer access check failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not check the password. Try again." }, { status: 503 });
  }
}
