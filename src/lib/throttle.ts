import { and, inArray, gt, lt, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { requestThrottle } from "@/lib/schema";

// Fixed-window rate limits shared by every server instance (state lives in Postgres).
//
// A rule allows `limit` hits per window. The hit that uses up the allowance blocks the key for
// `blockSeconds`, so the next attempt is refused. All times come from the database clock.

export type ThrottleRule = { limit: number; windowSeconds: number; blockSeconds: number };

export const THROTTLE_RULES = {
  /** Wrong admin passwords from one network. */
  adminLoginPerIp: { limit: 5, windowSeconds: 15 * 60, blockSeconds: 15 * 60 },
  /** Wrong admin passwords from everywhere together: stops guessing spread over many addresses. */
  adminLoginGlobal: { limit: 30, windowSeconds: 15 * 60, blockSeconds: 15 * 60 },
  /** Wrong cafe PINs from one network. */
  cafeLoginPerIp: { limit: 5, windowSeconds: 10 * 60, blockSeconds: 15 * 60 },
  /** Wrong PINs for one staff user name, from anywhere: a 4-digit PIN must not be guessable by trying them all. */
  cafeLoginPerUser: { limit: 5, windowSeconds: 10 * 60, blockSeconds: 15 * 60 },
  /** Wrong cafe PINs from everywhere together. PINs are short, so this is the real guard. */
  cafeLoginGlobal: { limit: 40, windowSeconds: 10 * 60, blockSeconds: 10 * 60 },
  /** New checkouts (each creates a Razorpay order). Generous: a full cinema can share one IP. */
  checkoutPerIp: { limit: 30, windowSeconds: 10 * 60, blockSeconds: 10 * 60 },
} satisfies Record<string, ThrottleRule>;

/** The caller's address. Vercel sets x-real-ip itself; x-forwarded-for is the fallback. */
export function clientIp(request: Request) {
  const ip = request.headers.get("x-real-ip")?.trim() || request.headers.get("x-forwarded-for")?.split(",")[0].trim();
  return (ip || "unknown").slice(0, 64);
}

/** Query for the longest remaining block among `keys`, in seconds. Batchable with other reads. */
export function throttleStateQuery(keys: string[]) {
  return getDb()
    .select({ retryAfter: sql<number>`ceil(extract(epoch from (${requestThrottle.blockedUntil} - now())))`.mapWith(Number) })
    .from(requestThrottle)
    .where(and(inArray(requestThrottle.key, keys), gt(requestThrottle.blockedUntil, sql`now()`)));
}

export function retryAfterSeconds(rows: { retryAfter: number }[]) {
  return rows.reduce((longest, row) => Math.max(longest, row.retryAfter), 0);
}

/** Seconds until any of `keys` may try again; 0 when none is blocked. */
export async function throttleRetryAfter(keys: string[]) {
  return retryAfterSeconds(await throttleStateQuery(keys));
}

/** Query that counts one hit for `key`, starting a new window when the old one has passed. */
export function recordHitQuery(key: string, rule: ThrottleRule) {
  const t = requestThrottle;
  const windowExpired = sql`${t.windowStartedAt} < now() - make_interval(secs => ${rule.windowSeconds})`;
  const nextHits = sql`(case when ${windowExpired} then 1 else ${t.hits} + 1 end)`;
  const blockUntil = sql`now() + make_interval(secs => ${rule.blockSeconds})`;
  return getDb()
    .insert(t)
    .values({ key, hits: 1, windowStartedAt: sql`now()`, blockedUntil: rule.limit <= 1 ? blockUntil : null })
    .onConflictDoUpdate({
      target: t.key,
      set: {
        hits: nextHits,
        windowStartedAt: sql`(case when ${windowExpired} then now() else ${t.windowStartedAt} end)`,
        blockedUntil: sql`(case when ${nextHits} >= ${rule.limit} then ${blockUntil} else ${t.blockedUntil} end)`,
      },
    });
}

/** Counts one hit for each entry in a single round trip. */
export async function recordHits(entries: { key: string; rule: ThrottleRule }[]) {
  const db = getDb();
  const [first, ...rest] = entries.map(({ key, rule }) => recordHitQuery(key, rule));
  if (!first) return;
  await db.batch([first, ...rest]);
  // Housekeeping now and then, so addresses seen once do not pile up forever.
  if (Math.random() < 0.02) await pruneThrottle().catch(() => undefined);
}

export async function clearThrottle(keys: string[]) {
  if (keys.length) await getDb().delete(requestThrottle).where(inArray(requestThrottle.key, keys));
}

function pruneThrottle() {
  const t = requestThrottle;
  return getDb().delete(t).where(and(
    lt(t.windowStartedAt, sql`now() - interval '1 day'`),
    or(isNull(t.blockedUntil), lt(t.blockedUntil, sql`now()`)),
  ));
}
