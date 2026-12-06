import { inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { appSettings } from "@/lib/schema";

// Whether customers may place (and pay for) online food orders right now.
//
// Two guards, both needed before money is taken:
//   1. A switch staff or the admin flip to pause online orders (kitchen closed, rush, stock-out).
//   2. A staff order screen (cafe POS or admin Food Orders) must have been open recently, so a paid
//      order always lands in front of someone. Those screens poll every few seconds and record a
//      heartbeat here.

const SWITCH_KEY = "cafe_ordering";
const HEARTBEAT_KEY = "staff_heartbeat";

/** How long after the last staff screen poll ordering stays open. */
export const STAFF_OFFLINE_AFTER_SECONDS = 120;
/** One heartbeat write per server instance per this interval is plenty. */
const HEARTBEAT_WRITE_INTERVAL_MS = 30_000;
const STATUS_CACHE_MS = 5_000;
export const MAX_PAUSE_NOTE_LENGTH = 160;

export type OrderingSwitch = { open: boolean; note: string; changedBy: string | null; changedAt: string | null };
export type OrderingStatus = {
  open: boolean;
  reason: "open" | "paused" | "no_staff";
  /** What the customer is told when ordering is closed. */
  message: string;
  /** The switch alone, for staff screens. */
  switchOpen: boolean;
  note: string;
  changedBy: string | null;
  staffOnline: boolean;
};

const DEFAULT_SWITCH: OrderingSwitch = { open: true, note: "", changedBy: null, changedAt: null };

export function describeOrdering(sw: OrderingSwitch, staffOnline: boolean): OrderingStatus {
  const base = { switchOpen: sw.open, note: sw.note, changedBy: sw.changedBy, staffOnline };
  if (!sw.open) {
    return { ...base, open: false, reason: "paused", message: sw.note || "Online food ordering is paused right now. Please order at the cafe counter." };
  }
  if (!staffOnline) {
    return { ...base, open: false, reason: "no_staff", message: "Online food ordering opens when the cafe counter is staffed. Please order at the counter." };
  }
  return { ...base, open: true, reason: "open", message: "" };
}

function parseSwitch(value: unknown): OrderingSwitch {
  if (!value || typeof value !== "object") return DEFAULT_SWITCH;
  const v = value as Partial<OrderingSwitch>;
  return {
    open: v.open !== false,
    note: typeof v.note === "string" ? v.note : "",
    changedBy: typeof v.changedBy === "string" ? v.changedBy : null,
    changedAt: typeof v.changedAt === "string" ? v.changedAt : null,
  };
}

let cached: { status: OrderingStatus; at: number } | null = null;

/** Current ordering status (cached for a few seconds per instance; one small query otherwise). */
export async function getOrderingStatus({ fresh = false } = {}): Promise<OrderingStatus> {
  if (!fresh && cached && Date.now() - cached.at < STATUS_CACHE_MS) return cached.status;
  const rows = await getDb()
    .select({
      key: appSettings.key,
      value: appSettings.value,
      // Age from the database clock, so server clock drift cannot open or close ordering.
      ageSeconds: sql<number>`extract(epoch from (now()::timestamp - ${appSettings.updatedAt}))`.mapWith(Number),
    })
    .from(appSettings)
    .where(inArray(appSettings.key, [SWITCH_KEY, HEARTBEAT_KEY]));
  const sw = parseSwitch(rows.find((row) => row.key === SWITCH_KEY)?.value);
  const heartbeat = rows.find((row) => row.key === HEARTBEAT_KEY);
  const staffOnline = !!heartbeat && heartbeat.ageSeconds <= STAFF_OFFLINE_AFTER_SECONDS;
  const status = describeOrdering(sw, staffOnline);
  cached = { status, at: Date.now() };
  return status;
}

export async function setOrderingSwitch(open: boolean, note: string, changedBy: string) {
  const value: OrderingSwitch = { open, note: note.trim().slice(0, MAX_PAUSE_NOTE_LENGTH), changedBy, changedAt: new Date().toISOString() };
  await getDb()
    .insert(appSettings)
    .values({ key: SWITCH_KEY, value, updatedAt: sql`now()` })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: sql`now()` } });
  cached = null;
  return getOrderingStatus({ fresh: true });
}

let lastHeartbeatWrite = 0;

/** Called by staff order screens' polls. Writes at most every 30 s per instance. Never throws. */
export async function recordStaffHeartbeat() {
  if (Date.now() - lastHeartbeatWrite < HEARTBEAT_WRITE_INTERVAL_MS) return;
  lastHeartbeatWrite = Date.now();
  try {
    await getDb()
      .insert(appSettings)
      .values({ key: HEARTBEAT_KEY, value: {}, updatedAt: sql`now()` })
      .onConflictDoUpdate({ target: appSettings.key, set: { updatedAt: sql`now()` } });
  } catch (error) {
    lastHeartbeatWrite = 0;
    console.error("Staff heartbeat failed", error instanceof Error ? error.name : "UnknownError");
  }
}

/** Validates a staff/admin request to open or pause ordering. */
export function parseOrderingSwitchInput(body: unknown): { open: boolean; note: string } | string {
  if (!body || typeof body !== "object") return "Invalid request.";
  const { open, note } = body as { open?: unknown; note?: unknown };
  if (typeof open !== "boolean") return "Choose open or paused.";
  if (note !== undefined && typeof note !== "string") return "Invalid note.";
  if (typeof note === "string" && note.trim().length > MAX_PAUSE_NOTE_LENGTH) return `Keep the note under ${MAX_PAUSE_NOTE_LENGTH} characters.`;
  return { open, note: typeof note === "string" ? note : "" };
}
