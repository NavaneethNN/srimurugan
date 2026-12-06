import { and, eq, isNotNull } from "drizzle-orm";
import { getDb, isUniqueViolation } from "@/lib/db";
import { cafeUsers } from "@/lib/schema";
import { adminSessionUserId, isAdminPasswordValid, verifyAdminSession } from "@/lib/adminSession";
import { hashPassword, verifyPassword } from "@/lib/cafeAuth";

// Admins are cafe_users with role "admin", a user name and a password. They sign in to the back
// office with those, and to the POS with their PIN like anyone else (if they have one).

export const ADMIN_ROLE = "admin";
export const STAFF_ROLE = "staff";
export type UserRole = typeof ADMIN_ROLE | typeof STAFF_ROLE;
export const isUserRole = (value: unknown): value is UserRole => value === ADMIN_ROLE || value === STAFF_ROLE;

/** The user name the first admin account gets when it is made from the old ADMIN_PASSWORD. */
export const FIRST_ADMIN_USERNAME = "admin";

export type AdminUser = { id: number; name: string; username: string; passwordHash: string };

const adminColumns = {
  id: cafeUsers.id,
  name: cafeUsers.name,
  username: cafeUsers.username,
  passwordHash: cafeUsers.passwordHash,
  role: cafeUsers.role,
  isActive: cafeUsers.isActive,
};
type AdminRow = { id: number; name: string; username: string | null; passwordHash: string | null; role: string; isActive: boolean };

function asAdmin(row: AdminRow | undefined): AdminUser | null {
  if (!row || row.role !== ADMIN_ROLE || !row.isActive || !row.username || !row.passwordHash) return null;
  return { id: row.id, name: row.name, username: row.username, passwordHash: row.passwordHash };
}

export function normalizeUsername(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** The signed-in admin for an `admin-session` cookie, or null. One indexed lookup. */
export async function authenticatedAdmin(token: string | undefined): Promise<AdminUser | null> {
  const secret = process.env.SESSION_SECRET;
  const userId = adminSessionUserId(token);
  if (!secret || !userId) return null;
  const [row] = await getDb().select(adminColumns).from(cafeUsers).where(eq(cafeUsers.id, userId)).limit(1);
  const admin = asAdmin(row);
  return admin && verifyAdminSession(token, admin.id, admin.passwordHash, secret) ? admin : null;
}

async function anyActiveAdmin() {
  const [row] = await getDb().select({ id: cafeUsers.id }).from(cafeUsers)
    .where(and(eq(cafeUsers.role, ADMIN_ROLE), eq(cafeUsers.isActive, true), isNotNull(cafeUsers.passwordHash)))
    .limit(1);
  return Boolean(row);
}

/**
 * Creates the first admin account from the old shared ADMIN_PASSWORD, so the admin who used it can
 * still sign in after the change (as "admin", with the same password). Does nothing once any
 * active admin exists: from then on ADMIN_PASSWORD is not accepted anywhere.
 */
async function createFirstAdmin(password: string): Promise<AdminUser | null> {
  const legacy = process.env.ADMIN_PASSWORD;
  if (!legacy || !isAdminPasswordValid(password, legacy) || await anyActiveAdmin()) return null;
  try {
    const [row] = await getDb().insert(cafeUsers)
      .values({ name: "Admin", username: FIRST_ADMIN_USERNAME, role: ADMIN_ROLE, passwordHash: await hashPassword(password), pin: null })
      .returning(adminColumns);
    return asAdmin(row);
  } catch (error) {
    if (isUniqueViolation(error)) return null; // "admin" is taken (e.g. a deactivated account)
    throw error;
  }
}

/** The admin these credentials belong to, or null. Always does one password hash, found or not. */
export async function checkAdminCredentials(usernameInput: unknown, password: unknown): Promise<AdminUser | null> {
  const username = normalizeUsername(usernameInput);
  if (typeof password !== "string" || !password || password.length > 256 || !username || username.length > 40) {
    await verifyPassword("", null);
    return null;
  }
  const [row] = await getDb().select(adminColumns).from(cafeUsers).where(eq(cafeUsers.username, username)).limit(1);
  if (!row && username === FIRST_ADMIN_USERNAME) {
    const created = await createFirstAdmin(password);
    if (created) return created;
  }
  const admin = asAdmin(row);
  const valid = await verifyPassword(password, admin?.passwordHash);
  return admin && valid ? admin : null;
}
