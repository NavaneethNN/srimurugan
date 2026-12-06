// Create an admin account (or give an existing user name a new password and the admin role).
//
//   npx tsx scripts/create-admin.ts                         "admin", named Admin, with the old ADMIN_PASSWORD
//   npx tsx scripts/create-admin.ts --username priya --name "Priya S"   asks for the password
//   ... --password-from-env       use ADMIN_PASSWORD (the default when --username is not given)
//
// This is how the admin who used the shared ADMIN_PASSWORD becomes an account in the database,
// and how to get back in if every admin is locked out. Uses DATABASE_URL from the environment
// or .env.local. Run migration drizzle/0011_user_roles.sql first.

import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

function loadEnvFile(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
}

function option(args: string[], name: string) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function askPassword() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const first = await rl.question("Password (8–128 characters): ");
    const second = await rl.question("Again: ");
    if (first !== second) throw new Error("The passwords do not match.");
    return first;
  } finally {
    rl.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  loadEnvFile(".env.local");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (environment or .env.local).");

  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("../src/lib/db");
  const { cafeUsers } = await import("../src/lib/schema");
  const { hashPassword } = await import("../src/lib/cafeAuth");
  const { FIRST_ADMIN_USERNAME, normalizeUsername } = await import("../src/lib/adminAuth");
  const { USERNAME_PATTERN } = await import("../src/lib/cafeUsers");

  const username = normalizeUsername(option(args, "--username") ?? FIRST_ADMIN_USERNAME);
  const name = (option(args, "--name") ?? (username === FIRST_ADMIN_USERNAME ? "Admin" : username)).trim();
  if (!USERNAME_PATTERN.test(username)) throw new Error("User name must be 3–40 letters, numbers, dots, dashes or underscores.");
  if (!name || name.length > 120) throw new Error("Name must be 1–120 characters.");

  const fromEnv = args.includes("--password-from-env") || !option(args, "--username");
  const password = fromEnv ? process.env.ADMIN_PASSWORD : await askPassword();
  if (!password) throw new Error("ADMIN_PASSWORD is not set (environment or .env.local).");
  // The old shared password is kept as it is, even if short; new passwords follow the form's rule.
  if (!fromEnv && (password.length < 8 || password.length > 128)) throw new Error("Password must be 8–128 characters.");

  const db = getDb();
  const passwordHash = await hashPassword(password);
  const [existing] = await db.select({ id: cafeUsers.id }).from(cafeUsers).where(eq(cafeUsers.username, username)).limit(1);
  if (existing) {
    await db.update(cafeUsers)
      .set({ role: "admin", passwordHash, isActive: true, updatedAt: new Date() })
      .where(eq(cafeUsers.id, existing.id));
    console.log(`"${username}" (user #${existing.id}) is an active admin with the new password.`);
  } else {
    const [created] = await db.insert(cafeUsers)
      .values({ name, username, role: "admin", passwordHash, pin: null })
      .returning({ id: cafeUsers.id });
    console.log(`Admin "${name}" created (user #${created.id}). Sign in to /admin/login as "${username}".`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
