import { NextRequest, NextResponse } from "next/server";
import { authenticatedAdmin } from "@/lib/adminAuth";

// Back-office pages and APIs need a signed-in user with the admin role. The session is checked
// against the database, so a deactivated or demoted admin is locked out at once.

async function isAdmin(token: string | undefined) {
  try {
    return Boolean(token && await authenticatedAdmin(token));
  } catch (error) {
    console.error("Admin session check failed", error instanceof Error ? error.name : "UnknownError");
    return null; // could not check: neither let in nor sign out
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/admin/login" || pathname === "/api/admin/login") return NextResponse.next();

  if (!process.env.SESSION_SECRET) {
    if (pathname.startsWith("/api/admin")) return NextResponse.json({ error: "Admin access is not configured." }, { status: 503 });
    return new NextResponse("Admin access is not configured.", { status: 503 });
  }

  const authCookie = request.cookies.get("admin-session")?.value;
  const admin = await isAdmin(authCookie);
  if (admin === null) {
    if (pathname.startsWith("/api/admin")) return NextResponse.json({ error: "Sign-in check is unavailable. Try again." }, { status: 503 });
    return new NextResponse("Sign-in check is unavailable. Reload the page in a moment.", { status: 503 });
  }

  if (pathname.startsWith("/api/admin")) {
    return admin ? NextResponse.next() : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Back-office pages, and the internal manual test pages.
  if (pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/test" || pathname.startsWith("/test/")) {
    if (admin) return NextResponse.next();
    // Sign in, then come back to the page that was asked for.
    const login = new URL("/admin/login", request.url);
    login.searchParams.set("redirect", `${pathname}${request.nextUrl.search}`);
    const response = NextResponse.redirect(login);
    if (authCookie) response.cookies.delete("admin-session");
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin/:path*", "/test", "/test/:path*"],
};
