import { sql } from "drizzle-orm";
import { cafeUsers } from "@/lib/schema";
import { ADMIN_ROLE, isUserRole, normalizeUsername, STAFF_ROLE, type UserRole } from "@/lib/adminAuth";

// Shared validation for the admin's user screens. Never returns PIN or password hashes.

export const publicStaffColumns = {
  id: cafeUsers.id,
  name: cafeUsers.name,
  role: cafeUsers.role,
  username: cafeUsers.username,
  hasPin: sql<boolean>`(${cafeUsers.pin} is not null)`,
  isActive: cafeUsers.isActive,
  lastLoginAt: cafeUsers.lastLoginAt,
  createdAt: cafeUsers.createdAt,
  updatedAt: cafeUsers.updatedAt,
};

export const PIN_PATTERN = /^\d{4}$/;
/** A staff member's user name: 4 digits. */
export const STAFF_CODE_PATTERN = /^\d{4}$/;
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export type StaffInput = { name?: string; isActive?: boolean; role?: UserRole; username?: string; password?: string; resetPin?: boolean };

/** What an account has, after a create or an update, to check it is usable for its role. */
export type AccountShape = { role: UserRole; username: string | null; hasPassword: boolean };

/**
 * Validates a create (staff: name and 4-digit user name; admin: name, user name and password) or an update (any subset). Empty PIN,
 * user name or password on update mean "leave it unchanged". Returns an error message or the clean input.
 */
export function parseStaffInput(body: unknown, mode: "create" | "update"): StaffInput | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Invalid request.";
  const record = body as Record<string, unknown>;
  const input: StaffInput = {};

  if (record.name !== undefined || mode === "create") {
    const name = typeof record.name === "string" ? record.name.trim().replace(/\s+/g, " ") : "";
    if (!name) return "Name cannot be empty.";
    if (name.length > 120) return "Name must be 120 characters or fewer.";
    input.name = name;
  }
  if (record.role !== undefined) {
    if (!isUserRole(record.role)) return "Role must be staff or admin.";
    input.role = record.role;
  }
  const role = input.role ?? STAFF_ROLE;
  if (mode === "create" && role === STAFF_ROLE && (typeof record.username !== "string" || !STAFF_CODE_PATTERN.test(record.username.trim()))) {
    return "Staff user name must be 4 digits.";
  }
  if (record.username !== undefined && record.username !== "" && record.username !== null) {
    const username = normalizeUsername(record.username);
    if (!USERNAME_PATTERN.test(username)) {
      return "User name must be 3–40 characters: letters, numbers, dots, dashes or underscores.";
    }
    input.username = username;
  }
  if (record.password !== undefined && record.password !== "" && record.password !== null) {
    if (typeof record.password !== "string" || record.password.length < PASSWORD_MIN || record.password.length > PASSWORD_MAX) {
      return `Password must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`;
    }
    input.password = record.password;
  }
  // The admin never sees or sets a PIN: staff create their own at first sign-in. "Reset" clears it
  // so they can create a new one (forgotten PIN).
  if (record.resetPin !== undefined) {
    if (typeof record.resetPin !== "boolean") return "Invalid request.";
    if (record.resetPin) input.resetPin = true;
  }
  if (record.isActive !== undefined) {
    if (typeof record.isActive !== "boolean") return "Invalid active status.";
    input.isActive = record.isActive;
  }
  return input;
}

/** Why an account could not be used for its role, or null. */
export function accountProblem(account: AccountShape): string | null {
  if (account.role === ADMIN_ROLE) {
    if (!account.username) return "An admin needs a user name to sign in to the back office.";
    if (!account.hasPassword) return "An admin needs a password to sign in to the back office.";
    return null;
  }
  if (!account.username || !STAFF_CODE_PATTERN.test(account.username)) return "Staff need a 4-digit user name to sign in to the POS.";
  return null;
}

export function usernameTakenMessage(username: string) {
  return `The user name "${username}" is already taken.`;
}

export function parseStaffId(raw: string) {
  return /^\d{1,9}$/.test(raw) && Number(raw) >= 1 ? Number(raw) : null;
}

/** Why a PIN a staff member chose is too easy to guess, or null. */
export function weakPinProblem(pin: string): string | null {
  if (/^(\d)\1+$/.test(pin)) return "Choose a PIN that is not the same digit four times.";
  if ("0123456789".includes(pin) || "9876543210".includes(pin)) return "Choose a PIN that is not a run of numbers like 1234.";
  return null;
}
