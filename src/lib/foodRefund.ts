import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders, type OrderStatusLog } from "@/lib/schema";
import { paidOrder, staffOrderColumns } from "@/lib/foodOrderQueue";
import { appendStatusLog, statusLogEntry } from "@/lib/orderStatusUpdate";
import { createRazorpayRefund, fetchPaymentRefunds, RazorpayRequestError, type RazorpayRefund } from "@/lib/razorpay";
import { formatPrice } from "@/lib/foodMenu";

// Refunds of food orders through Razorpay. Refund state lives on the order:
//   refund_status null → "pending" (a server is talking to Razorpay) → "refunded" | "failed".
// "failed" can be retried; a "pending" left behind by a crash is retried after STALE_MINUTES.

const STALE_MINUTES = 5;

/**
 * Refunds `amountPaise` of a payment, counting refunds Razorpay already has for it, so a retry
 * after a lost response (or two servers at once) never pays the customer twice.
 */
export async function refundPayment(paymentId: string, amountPaise: number, orderId: number, reason: string): Promise<RazorpayRefund> {
  const settled = async () => {
    const { items } = await fetchPaymentRefunds(paymentId);
    const live = items.filter((refund) => refund.status !== "failed");
    return live.reduce((sum, refund) => sum + refund.amount, 0) >= amountPaise ? live[0] : null;
  };
  const existing = await settled();
  if (existing) return existing;
  try {
    return await createRazorpayRefund(paymentId, amountPaise, `food-${orderId}`, { order_id: String(orderId), reason });
  } catch (error) {
    // Another request may have refunded it in between; Razorpay then refuses this one.
    const raced = await settled().catch(() => null);
    if (raced) return raced;
    throw error;
  }
}

function refundFailureMessage(error: unknown) {
  if (error instanceof RazorpayRequestError && error.description) return error.description;
  return "Razorpay could not be reached. Try the refund again in a few minutes.";
}

export type RefundResult =
  | { ok: true; order: Awaited<ReturnType<typeof loadStaffOrder>> }
  | { ok: false; status: number; error: string; order?: Awaited<ReturnType<typeof loadStaffOrder>> };

async function loadStaffOrder(orderId: number) {
  const [order] = await getDb().select(staffOrderColumns).from(foodOrders).where(eq(foodOrders.id, orderId)).limit(1);
  return order;
}

/**
 * Refunds a cancelled, paid order in full. The order is claimed first (only one request can move
 * it to "pending"), so two admins pressing Refund at once still refund once.
 */
export async function refundFoodOrder(orderId: number, actor: { type: "admin" | "system"; name: string }): Promise<RefundResult> {
  const db = getDb();
  const [claimed] = await db.update(foodOrders)
    .set({ refundStatus: "pending", refundError: null, updatedAt: sql`now()` })
    .where(and(
      eq(foodOrders.id, orderId),
      paidOrder,
      eq(foodOrders.status, "cancelled"),
      or(
        isNull(foodOrders.refundStatus),
        eq(foodOrders.refundStatus, "failed"),
        and(eq(foodOrders.refundStatus, "pending"), lt(foodOrders.updatedAt, sql`now() - make_interval(mins => ${STALE_MINUTES})`)),
      ),
    ))
    .returning({ paymentId: foodOrders.razorpayPaymentId, amountPaise: foodOrders.amountPaise });

  if (!claimed?.paymentId || !claimed.amountPaise) {
    const order = await loadStaffOrder(orderId);
    if (!order) return { ok: false, status: 404, error: "Order not found." };
    if (order.status !== "cancelled") return { ok: false, status: 409, error: "Cancel the order before refunding it.", order };
    if (order.refundStatus === "refunded") return { ok: false, status: 409, error: "This order has already been refunded.", order };
    if (order.refundStatus === "pending") return { ok: false, status: 409, error: "A refund for this order is already in progress.", order };
    return { ok: false, status: 409, error: "This order has no confirmed payment to refund.", order };
  }

  try {
    const refund = await refundPayment(claimed.paymentId, claimed.amountPaise, orderId, "Order cancelled");
    const entry: OrderStatusLog = {
      action: "refunded",
      status: "cancelled",
      actorType: actor.type,
      actorName: actor.name,
      timestamp: new Date().toISOString(),
      note: `Refund of ${formatPrice(claimed.amountPaise)} issued to the customer (${refund.id}). It reaches their account in 5–7 working days.`,
    };
    const [order] = await db.update(foodOrders)
      .set({
        refundStatus: "refunded",
        razorpayRefundId: refund.id,
        refundedAt: sql`now()`,
        refundError: null,
        updatedAt: sql`now()`,
        statusLogs: appendStatusLog(statusLogEntry(entry)),
      })
      .where(eq(foodOrders.id, orderId))
      .returning(staffOrderColumns);
    return { ok: true, order };
  } catch (error) {
    const message = refundFailureMessage(error);
    console.error("Food order refund failed", orderId, error instanceof Error ? error.name : "UnknownError");
    const [order] = await db.update(foodOrders)
      .set({ refundStatus: "failed", refundError: message, updatedAt: sql`now()` })
      .where(eq(foodOrders.id, orderId))
      .returning(staffOrderColumns);
    return { ok: false, status: 502, error: `The order is cancelled, but the refund failed: ${message}`, order };
  }
}

/** Finishes refunds a crashed request left "pending". Runs from the staff-poll background tasks. */
export async function resumeStaleRefunds() {
  const stale = await getDb().select({ id: foodOrders.id }).from(foodOrders)
    .where(and(eq(foodOrders.refundStatus, "pending"), lt(foodOrders.updatedAt, sql`now() - make_interval(mins => ${STALE_MINUTES})`)))
    .limit(3);
  for (const { id } of stale) await refundFoodOrder(id, { type: "system", name: "Automatic retry" });
  return stale.length;
}

/**
 * A second payment for an order that is already paid, e.g. the customer paid again while a slow
 * UPI app was still finishing the first. A captured one is refunded in full; an authorized one is
 * left uncaptured, and Razorpay releases it back to the customer by itself. The order's log
 * records what happened, once per payment.
 */
export async function refundDuplicatePayment(orderId: number, payment: { id: string; amount: number; status: string }) {
  if (payment.status !== "captured") return;
  let note: string;
  try {
    const refund = await refundPayment(payment.id, payment.amount, orderId, "Duplicate payment");
    note = `The customer paid twice. The extra payment ${payment.id} (${formatPrice(payment.amount)}) was refunded automatically (${refund.id}).`;
  } catch (error) {
    console.error("Duplicate payment refund failed", orderId, error instanceof Error ? error.name : "UnknownError");
    note = `The customer paid twice. The extra payment ${payment.id} (${formatPrice(payment.amount)}) could not be refunded automatically: ` +
      `${refundFailureMessage(error)} Refund it from the Razorpay dashboard.`;
  }
  const entry: OrderStatusLog = {
    action: "note",
    status: "",
    actorType: "system",
    actorName: "Payments",
    timestamp: new Date().toISOString(),
    note,
  };
  // The entry carries the order's status at the time; payment ids are [A-Za-z0-9_], safe in LIKE.
  await getDb().update(foodOrders)
    .set({ statusLogs: appendStatusLog(sql`jsonb_set(${statusLogEntry(entry)}, '{status}', to_jsonb(${foodOrders.status}))`) })
    .where(and(eq(foodOrders.id, orderId), sql`not coalesce(${foodOrders.statusLogs}::text like ${`%${payment.id}%`}, false)`));
}
