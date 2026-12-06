import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// The back-office session cookie: `v2.<user id>.<expiry>.<nonce>.<signature>`. The signature
// covers the admin's password hash, so changing the password signs out every other session.
// Whether the user is still an active admin is checked in the database (src/lib/adminAuth.ts).

export const ADMIN_SESSION_SECONDS = 12 * 60 * 60;

function signature(payload: string, passwordHash: string, secret: string) {
  return createHmac("sha256", secret).update(`admin-session:${payload}|${passwordHash}`).digest("hex");
}

export function createAdminSession(userId: number, passwordHash: string, secret: string, now = Date.now()) {
  const payload = `v2.${userId}.${now + ADMIN_SESSION_SECONDS * 1000}.${randomBytes(16).toString("hex")}`;
  return `${payload}.${signature(payload, passwordHash, secret)}`;
}

/** The user id a well-formed, unexpired token claims. The signature is checked by verifyAdminSession. */
export function adminSessionUserId(token: string | undefined, now = Date.now()) {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== "v2" || !/^[1-9]\d{0,8}$/.test(parts[1]) || !/^\d{13}$/.test(parts[2]) ||
      !/^[a-f0-9]{32}$/.test(parts[3]) || !/^[a-f0-9]{64}$/.test(parts[4])) return null;
  const expiresAt = Number(parts[2]);
  if (expiresAt <= now || expiresAt > now + ADMIN_SESSION_SECONDS * 1000) return null;
  return Number(parts[1]);
}

export function verifyAdminSession(token: string | undefined, userId: number, passwordHash: string, secret: string, now = Date.now()) {
  if (adminSessionUserId(token, now) !== userId) return false;
  const parts = token!.split(".");
  const expected = Buffer.from(signature(parts.slice(0, 4).join("."), passwordHash, secret), "hex");
  return timingSafeEqual(Buffer.from(parts[4], "hex"), expected);
}

/** Timing-safe check of the old shared ADMIN_PASSWORD, used only to create the first admin account. */
export function isAdminPasswordValid(value: unknown, password: string) {
  if (typeof value !== "string" || value.length > 256) return false;
  const supplied = Buffer.from(value);
  const expected = Buffer.from(password);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
