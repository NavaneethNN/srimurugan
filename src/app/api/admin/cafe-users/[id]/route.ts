import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, isUniqueViolation } from "@/lib/db";
import { cafeUsers } from "@/lib/schema";
import { hashPassword } from "@/lib/cafeAuth";
import { ADMIN_ROLE, authenticatedAdmin, isUserRole, STAFF_ROLE } from "@/lib/adminAuth";
import {
  accountProblem, parseStaffId, parseStaffInput, publicStaffColumns, usernameTakenMessage,
} from "@/lib/cafeUsers";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Admin-only: proxy.ts guards every /api/admin route. An admin cannot remove their own admin
// access (demote, deactivate or delete themselves), so there is always at least one admin left:
// whoever makes the change is an active admin who stays one.
type Context = { params: Promise<{ id: string }> };

const OWN_ACCOUNT = "You cannot remove your own admin access. Ask another admin to do it.";

async function signedInAdminId(request: NextRequest) {
  return (await authenticatedAdmin(request.cookies.get("admin-session")?.value))?.id ?? null;
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const userId = parseStaffId((await params).id);
  if (!userId) return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
  let body: unknown;
  try {
    body = await readJsonBody(request, 2_048);
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const input = parseStaffInput(body, "update");
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });

  try {
    const db = getDb();
    const [[current], actorId] = await Promise.all([
      db.select({ role: cafeUsers.role, username: cafeUsers.username, passwordHash: cafeUsers.passwordHash })
        .from(cafeUsers).where(eq(cafeUsers.id, userId)).limit(1),
      signedInAdminId(request),
    ]);
    if (!current) return NextResponse.json({ error: "User not found" }, { status: 404 });
    if (!actorId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const role = input.role ?? (isUserRole(current.role) ? current.role : STAFF_ROLE);
    const isAdmin = role === ADMIN_ROLE;
    if (userId === actorId && (!isAdmin || input.isActive === false)) {
      return NextResponse.json({ error: OWN_ACCOUNT }, { status: 409 });
    }
    const problem = accountProblem({
      role,
      username: input.username ?? current.username,
      hasPassword: Boolean(input.password || current.passwordHash),
    });
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const passwordHash = isAdmin && input.password ? await hashPassword(input.password) : undefined;
    const [user] = await db.update(cafeUsers)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        role,
        // Forgotten PIN: cleared, so the staff member creates a new one at their next sign-in.
        ...(input.resetPin ? { pin: null } : {}),
        ...(input.username ? { username: input.username } : {}),
        // Staff have no back-office sign-in: taking the admin role away removes the password.
        ...(isAdmin ? (passwordHash ? { passwordHash } : {}) : { passwordHash: null }),
        updatedAt: new Date(),
      })
      .where(eq(cafeUsers.id, userId))
      .returning(publicStaffColumns);
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });
    return NextResponse.json({ user, pinReset: Boolean(input.resetPin), passwordUpdated: Boolean(passwordHash) });
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: usernameTakenMessage(input.username ?? "") }, { status: 409 });
    console.error("Error updating cafe user", error);
    return NextResponse.json({ error: "Failed to update the user." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const userId = parseStaffId((await params).id);
  if (!userId) return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
  try {
    const actorId = await signedInAdminId(request);
    if (!actorId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (actorId === userId) return NextResponse.json({ error: OWN_ACCOUNT }, { status: 409 });
    const [deleted] = await getDb().delete(cafeUsers).where(eq(cafeUsers.id, userId)).returning({ id: cafeUsers.id });
    if (!deleted) return NextResponse.json({ error: "User not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting cafe user", error);
    return NextResponse.json({ error: "Failed to delete the user." }, { status: 500 });
  }
}
