import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import { captureRazorpayPayment, fetchRazorpayOrderPayments, fetchRazorpayPayment, isCapturedFoodPayment, type RazorpayPayment } from "@/lib/razorpay";
import { createSeatEditToken, SEAT_EDIT_WINDOW_MS } from "@/lib/foodOrderEdit";
import { scheduleVistaSync } from "@/lib/vistaSync";
import { refundDuplicatePayment } from "@/lib/foodRefund";
import type { FoodOrderItem } from "@/lib/foodMenu";

export type ConfirmedFoodOrder = Pick<
  typeof foodOrders.$inferSelect,
  "id" | "status" | "customerName" | "seat" | "items" | "amountPaise" | "paymentStatus" | "paidAt" | "razorpayPaymentId"
>;

export function foodOrderConfirmation(order: ConfirmedFoodOrder) {
  if (order.paymentStatus !== "paid" || !order.paidAt || !order.razorpayPaymentId) throw new Error("Order payment is not confirmed");
  const expiresAt = order.paidAt.getTime() + SEAT_EDIT_WINDOW_MS;
  const isPending = order.status === "pending";
  const canEditSeat = isPending && expiresAt > Date.now();
  return {
    order: { id: order.id, status: order.status, customerName: order.customerName, seat: order.seat, items: order.items as FoodOrderItem[], amountPaise: order.amountPaise },
    editToken: createSeatEditToken(order.id, expiresAt),
    editRemainingMs: canEditSeat ? Math.max(0, expiresAt - Date.now()) : 0,
    editWindowMs: SEAT_EDIT_WINDOW_MS,
    canEditSeat,
  };
}

export async function confirmFoodPayment(orderId: number, razorpayOrderId: string, paymentId: string, amountPaise: number) {
  let payment = await fetchRazorpayPayment(paymentId);
  if (payment.id !== paymentId || payment.order_id !== razorpayOrderId || payment.amount !== amountPaise || payment.currency !== "INR") return null;
  if (payment.status === "authorized") {
    try {
      payment = await captureRazorpayPayment(paymentId, amountPaise);
    } catch {
      // An automatic capture may finish between fetch and capture. Check the final state.
      payment = await fetchRazorpayPayment(paymentId);
    }
  }
  if (!isCapturedFoodPayment(payment, razorpayOrderId, paymentId, amountPaise)) return null;

  const db = getDb();
  const now = new Date();
  // The first log entry is built in the database from the row's own customer name, so this
  // needs no read before the write.
  const placed = sql`jsonb_build_array(jsonb_build_object(
    'action', 'placed', 'status', 'pending', 'actorType', 'customer',
    'actorName', coalesce(nullif(trim(${foodOrders.customerName}), ''), 'Customer'),
    'timestamp', ${now.toISOString()}::text,
    'note', ${`Order placed online · Payment confirmed (${paymentId})`}::text))`;

  const [updated] = await db.update(foodOrders).set({
    paymentStatus: "paid",
    status: "pending",
    razorpayPaymentId: paymentId,
    paidAt: now,
    updatedAt: now,
    statusLogs: placed,
  }).where(and(eq(foodOrders.id, orderId), eq(foodOrders.razorpayOrderId, razorpayOrderId), eq(foodOrders.paymentStatus, "created")))
    .returning();
  // Only the call that actually marked it paid sends it to Vista (webhook/verify/status can race).
  if (updated) {
    scheduleVistaSync(updated.id);
    return updated;
  }
  const [current] = await db.select().from(foodOrders).where(eq(foodOrders.id, orderId)).limit(1);
  if (current?.paymentStatus !== "paid") return null;
  if (current.razorpayPaymentId === paymentId) return current;
  // Another payment settled this order first, so this captured one is a duplicate.
  await refundDuplicatePayment(current.id, payment);
  return null;
}

/**
 * A payment that arrives for an order another payment already settled. Captured ones are refunded;
 * see refundDuplicatePayment. Callers must have checked the payment belongs to this order.
 */
export async function settleExtraPayment(orderId: number, razorpayOrderId: string, paymentId: string) {
  const payment = await fetchRazorpayPayment(paymentId);
  if (payment.id !== paymentId || payment.order_id !== razorpayOrderId || payment.currency !== "INR") return;
  await refundDuplicatePayment(orderId, payment);
}

/**
 * The payment that settles a checkout: a captured one first, else an authorized one (which
 * confirmFoodPayment captures). Only payments for this Razorpay order and exact amount count.
 */
export function findSettlingPayment(payments: RazorpayPayment[], razorpayOrderId: string, amountPaise: number) {
  return payments.find((payment) => isCapturedFoodPayment(payment, razorpayOrderId, payment.id, amountPaise)) ||
    payments.find((payment) => payment.status === "authorized" && !!payment.id &&
      payment.order_id === razorpayOrderId && payment.amount === amountPaise && payment.currency === "INR");
}

/** Asks Razorpay whether a checkout was paid and confirms it if so. Returns the paid order or null. */
export async function confirmFromRazorpay(order: { id: number; razorpayOrderId: string; amountPaise: number }) {
  const { items } = await fetchRazorpayOrderPayments(order.razorpayOrderId);
  const payment = findSettlingPayment(items, order.razorpayOrderId, order.amountPaise);
  return payment ? confirmFoodPayment(order.id, order.razorpayOrderId, payment.id, order.amountPaise) : null;
}

const RECONCILE_BATCH = 5;

/**
 * Safety net for payments whose confirmation never arrived (browser closed right after paying and
 * the webhook missing or delayed). Looks at checkouts still unpaid 2 minutes to 2 hours after they
 * started, each at most every 5 minutes, and confirms any Razorpay reports as paid. Rows are
 * claimed with SKIP LOCKED, so parallel servers never check the same checkout twice.
 */
export async function reconcileUnconfirmedPayments() {
  const db = getDb();
  const due = db.select({ id: foodOrders.id }).from(foodOrders)
    .where(and(
      eq(foodOrders.paymentStatus, "created"),
      isNotNull(foodOrders.razorpayOrderId),
      isNotNull(foodOrders.amountPaise),
      lt(foodOrders.createdAt, sql`now() - interval '2 minutes'`),
      gt(foodOrders.createdAt, sql`now() - interval '2 hours'`),
      or(isNull(foodOrders.paymentCheckedAt), lt(foodOrders.paymentCheckedAt, sql`now() - interval '5 minutes'`)),
    ))
    .orderBy(foodOrders.id)
    .limit(RECONCILE_BATCH)
    .for("update", { skipLocked: true });
  const claimed = await db.update(foodOrders)
    .set({ paymentCheckedAt: sql`now()` })
    .where(inArray(foodOrders.id, due))
    .returning({ id: foodOrders.id, razorpayOrderId: foodOrders.razorpayOrderId, amountPaise: foodOrders.amountPaise });

  let confirmed = 0;
  for (const order of claimed) {
    try {
      if (await confirmFromRazorpay({ id: order.id, razorpayOrderId: order.razorpayOrderId!, amountPaise: order.amountPaise! })) confirmed += 1;
    } catch (error) {
      console.error("Payment reconciliation failed", order.id, error instanceof Error ? error.name : "UnknownError");
    }
  }
  if (confirmed) console.info(`Payment reconciliation confirmed ${confirmed} order(s) that had no confirmation.`);
  return confirmed;
}

const ABANDONED_AFTER_DAYS = 7;
const CLEANUP_BATCH = 500;

/**
 * Deletes checkouts that were never paid, a week after they started. By then Razorpay can no
 * longer take a payment for them (and reconciliation stopped looking after 2 hours), so they are
 * only clutter. Paid orders are never touched. Runs in small batches to keep each delete short.
 */
export async function deleteAbandonedCheckouts() {
  const db = getDb();
  const stale = db.select({ id: foodOrders.id }).from(foodOrders)
    .where(and(
      inArray(foodOrders.paymentStatus, ["creating", "created", "awaiting_payment"]),
      lt(foodOrders.createdAt, sql`now() - make_interval(days => ${ABANDONED_AFTER_DAYS})`),
    ))
    .limit(CLEANUP_BATCH);
  const deleted = await db.delete(foodOrders).where(inArray(foodOrders.id, stale)).returning({ id: foodOrders.id });
  if (deleted.length) console.info(`Deleted ${deleted.length} abandoned checkout(s) older than ${ABANDONED_AFTER_DAYS} days.`);
  return deleted.length;
}
