import { NextRequest, NextResponse } from "next/server";
import { asc, desc } from "drizzle-orm";
import { getDb, isUniqueViolation } from "@/lib/db";
import { cafeUsers } from "@/lib/schema";
import { hashPassword } from "@/lib/cafeAuth";
import { STAFF_ROLE } from "@/lib/adminAuth";
import {
  accountProblem, parseStaffInput, publicStaffColumns, usernameTakenMessage,
} from "@/lib/cafeUsers";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Users (POS staff and admins). Admin-only: proxy.ts guards every /api/admin route.

export async function GET() {
  try {
    const users = await getDb().select(publicStaffColumns).from(cafeUsers).orderBy(asc(cafeUsers.role), desc(cafeUsers.isActive), asc(cafeUsers.name));
    return NextResponse.json({ users }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Error fetching cafe users", error);
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await readJsonBody(request, 2_048);
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const input = parseStaffInput(body, "create");
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
  const role = input.role ?? STAFF_ROLE;
  const isAdmin = role !== STAFF_ROLE;
  const problem = accountProblem({ role, username: input.username ?? null, hasPassword: Boolean(input.password) });
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  try {
    const passwordHash = isAdmin && input.password ? await hashPassword(input.password) : null;
    const [user] = await getDb().insert(cafeUsers)
      .values({
        name: input.name!,
        role,
        pin: null, // staff create their own PIN at first sign-in
        // Staff: 4-digit POS user name. Admin: back-office user name (also used at the POS).
        username: input.username!,
        passwordHash,
        isActive: input.isActive ?? true,
      })
      .returning(publicStaffColumns);
    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: usernameTakenMessage(input.username ?? "") }, { status: 409 });
    console.error("Error creating cafe user", error);
    return NextResponse.json({ error: "Failed to create the user." }, { status: 500 });
  }
}
