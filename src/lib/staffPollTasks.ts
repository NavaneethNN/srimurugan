import { after } from "next/server";
import { recordStaffHeartbeat } from "@/lib/cafeOrdering";
import { deleteAbandonedCheckouts, reconcileUnconfirmedPayments } from "@/lib/foodPayment";
import { resumeStaleRefunds } from "@/lib/foodRefund";
import { markInterruptedVistaSends, retryFailedVistaSends } from "@/lib/vistaSync";

// Background upkeep that rides on the staff order screens' polls (cafe POS, admin Food Orders).
// Those screens are open whenever online ordering is open, so this needs no cron. Each task runs
// at most once per interval per server instance, after the response has been sent.

type Task = { name: string; intervalMs: number; run: () => Promise<unknown> };

const TASKS: Task[] = [
  { name: "payment reconciliation", intervalMs: 60_000, run: reconcileUnconfirmedPayments },
  { name: "refund recovery", intervalMs: 5 * 60_000, run: resumeStaleRefunds },
  // Interrupted sends are flagged before failed ones are retried, so nothing is sent twice.
  { name: "vista interrupted sends", intervalMs: 60_000, run: markInterruptedVistaSends },
  { name: "vista retries", intervalMs: 60_000, run: retryFailedVistaSends },
  { name: "abandoned checkout clean-up", intervalMs: 60 * 60_000, run: deleteAbandonedCheckouts },
];

const lastRun = new Map<string, number>();

async function runDueTasks() {
  try {
    await recordStaffHeartbeat();
  } catch (error) {
    console.error("Staff heartbeat failed", error instanceof Error ? error.name : "UnknownError");
  }
  for (const task of TASKS) {
    const now = Date.now();
    if (now - (lastRun.get(task.name) ?? 0) < task.intervalMs) continue;
    lastRun.set(task.name, now);
    try {
      await task.run();
    } catch (error) {
      console.error(`Background task "${task.name}" failed`, error instanceof Error ? error.name : "UnknownError");
    }
  }
}

/** Call from a staff order-screen poll. Never delays or fails the response. */
export function scheduleStaffPollTasks() {
  after(runDueTasks);
}
