import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { appSettings } from "@/lib/schema";
import { DEFAULT_SEAT_LAYOUT, matchSeat, validateLayout, type SeatLayout, type SeatMatch } from "@/lib/seatLayout";

const KEY = "seat_layout";
const CACHE_MS = 15_000;
let cache: { layout: SeatLayout; saved: boolean; at: number } | null = null;

/** The saved layout, or the built-in Sri Murugan layout if none has been saved yet. */
export async function getSeatLayout(): Promise<{ layout: SeatLayout; saved: boolean }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, KEY)).limit(1);
  const stored = row?.value as SeatLayout | undefined;
  const valid = stored && validateLayout(stored).length === 0;
  if (stored && !valid) console.error("Saved seat layout is invalid; using the default layout.");
  cache = { layout: valid ? stored : DEFAULT_SEAT_LAYOUT, saved: !!valid, at: Date.now() };
  return cache;
}

export async function saveSeatLayout(layout: SeatLayout) {
  const now = new Date();
  await getDb()
    .insert(appSettings)
    .values({ key: KEY, value: layout, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: layout, updatedAt: now } });
  cache = { layout, saved: true, at: Date.now() };
}

export async function resolveSeat(input: string): Promise<SeatMatch> {
  return matchSeat((await getSeatLayout()).layout, input);
}
