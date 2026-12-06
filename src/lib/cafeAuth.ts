import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Cafe staff PINs are stored as salted scrypt hashes. The async scrypt runs on Node's worker
// pool, so checking a PIN against every staff account never stalls other requests.
// Brute-force protection lives in the login route (see src/lib/throttle.ts).

const KEY_LENGTH = 32;

function deriveKey(pin: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(pin, salt, KEY_LENGTH, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** Hashes a 4–6 digit PIN with a random salt: `s1:<salt>:<hash>`. */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return `s1:${salt}:${(await deriveKey(pin, salt)).toString("hex")}`;
}

/** Checks a PIN against a stored hash, or against a legacy plaintext PIN from before hashing. */
export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  if (stored.startsWith("s1:")) {
    const parts = stored.split(":");
    if (parts.length !== 3) return false;
    const [, salt, expectedHash] = parts;
    const expected = Buffer.from(expectedHash, "hex");
    const computed = await deriveKey(pin, salt);
    return expected.length === computed.length && timingSafeEqual(expected, computed);
  }
  const a = Buffer.from(stored);
  const b = Buffer.from(pin);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Hashes an admin's back-office password the same way as a PIN. */
export async function hashPassword(password: string): Promise<string> {
  return hashPin(password);
}

// Checked against when no account matches, so an unknown user name takes as long as a wrong password.
const DUMMY_HASH = "s1:00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000";

/** Checks a back-office password. Unlike PINs there are no legacy plaintext passwords. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored?.startsWith("s1:")) {
    await verifyPin(password, DUMMY_HASH);
    return false;
  }
  return verifyPin(password, stored);
}

/** Every account whose PIN matches, checked in parallel. More than one means a shared PIN. */
export async function findUsersByPin<T extends { pin: string }>(pin: string, users: T[]): Promise<T[]> {
  const matches = await Promise.all(users.map((user) => verifyPin(pin, user.pin)));
  return users.filter((_, index) => matches[index]);
}
