import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders, type OrderStatusLog } from "@/lib/schema";
import { paidOrder, staffOrderColumns } from "@/lib/foodOrderQueue";

export const ORDER_TRANSITIONS: Record<string, string[]> = {
  preparing: ["pending"],
  completed: ["preparing"],
  // Cancellation is an exceptional, admin-only action; the admin chooses whether to refund.
  cancelled: ["pending", "preparing"],
};

export type OrderActor = {
  type: "staff" | "admin" | "customer" | "system";
  name: string;
  id?: number;
};

/**
 * The order's status log with `entry` appended, as one SQL expression so concurrent writers
 * (staff accepting while the customer fixes their seat) never overwrite each other's entries.
 * Orders from before logs existed get their "placed" entry rebuilt first.
 */
export function appendStatusLog(entry: SQL): SQL {
  return sql`(case when jsonb_typeof(${foodOrders.statusLogs}) = 'array' and jsonb_array_length(${foodOrders.statusLogs}) > 0
    then ${foodOrders.statusLogs}
    else jsonb_build_array(jsonb_build_object(
      'action', 'placed', 'status', 'pending', 'actorType', 'customer',
      'actorName', coalesce(nullif(trim(${foodOrders.customerName}), ''), 'Customer'),
      'timestamp', to_char(coalesce(${foodOrders.paidAt}, ${foodOrders.createdAt}), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'note', 'Order placed online · Delivering to ' || ${foodOrders.seat}))
    end) || jsonb_build_array(${entry})`;
}

export function statusLogEntry(log: OrderStatusLog): SQL {
  return sql`${JSON.stringify(log)}::jsonb`;
}

export type UpdateOrderOptions = {
  orderId: number;
  nextStatus: string;
  actor: OrderActor;
  note?: string;
  reason?: string;
};

function eventNote(nextStatus: string, actor: OrderActor, note?: string, reason?: string) {
  const custom = typeof note === "string" ? note.trim().slice(0, 500) : "";
  const why = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (nextStatus === "preparing") return custom || `Order accepted and preparation started by staff: ${actor.name}`;
  if (nextStatus === "completed") return custom || `Order fulfilled and delivered to seat by staff: ${actor.name}`;
  return why ? `Order cancelled by staff: ${actor.name} (Reason: ${why})` : custom || `Order cancelled by staff: ${actor.name}`;
}

const ACTIONS: Record<string, OrderStatusLog["action"]> = { preparing: "accepted", completed: "completed", cancelled: "cancelled" };

export async function updateOrderStatus({ orderId, nextStatus, actor, note, reason }: UpdateOrderOptions) {
  if (!Number.isSafeInteger(orderId) || orderId < 1 || typeof nextStatus !== "string" || !Object.hasOwn(ORDER_TRANSITIONS, nextStatus)) {
    return { error: "Invalid order or status transition.", status: 400 };
  }
  if (nextStatus === "cancelled" && actor.type !== "admin") {
    return { error: "Only an admin can cancel an order. Cafe staff must accept every order.", status: 403 };
  }

  const db = getDb();
  const now = new Date();
  const entry: OrderStatusLog = {
    action: ACTIONS[nextStatus],
    status: nextStatus,
    actorType: actor.type,
    actorName: actor.name,
    actorId: actor.id,
    timestamp: now.toISOString(),
    note: eventNote(nextStatus, actor, note, reason),
  };
  const actorFields =
    nextStatus === "preparing" ? { acceptedBy: actor.name, acceptedAt: now }
      : nextStatus === "completed" ? { completedBy: actor.name, completedAt: now }
        : { cancelledBy: actor.name, cancelledAt: now };

  // Check and change in one statement: the WHERE clause is the transition rule, so two staff
  // pressing at once can never both win.
  const [updated] = await db.update(foodOrders)
    .set({ status: nextStatus, updatedAt: now, statusLogs: appendStatusLog(statusLogEntry(entry)), ...actorFields })
    .where(and(eq(foodOrders.id, orderId), paidOrder, inArray(foodOrders.status, ORDER_TRANSITIONS[nextStatus])))
    .returning(staffOrderColumns);
  if (updated) return { order: updated, status: 200 };

  // Rare path: work out why, for a useful message.
  const [current] = await db.select({ status: foodOrders.status }).from(foodOrders)
    .where(and(eq(foodOrders.id, orderId), paidOrder)).limit(1);
  if (!current) return { error: "Order not found or payment not confirmed.", status: 404 };
  if (nextStatus === "cancelled" && current.status === "completed") {
    return { error: `Order #${orderId} has already been delivered and cannot be cancelled.`, status: 409 };
  }
  if (current.status === nextStatus) {
    return { error: `Order #${orderId} was already updated by another staff member. Please refresh the queue.`, status: 409 };
  }
  return { error: `Order #${orderId} is currently "${current.status}" and cannot transition to "${nextStatus}".`, status: 409 };
}
