import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, lt, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";

// Shared listing for the admin order board and the cafe POS. Both poll this, so it selects only
// the columns the screens use (never checkout keys or request hashes) and skips work a caller
// does not need.

export const ORDER_FILTERS = ["pending", "preparing", "completed", "cancelled", "active", "all"] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number];

/** Columns the POS needs for an order card and kitchen ticket. */
const posOrderColumns = {
  id: foodOrders.id,
  customerName: foodOrders.customerName,
  seat: foodOrders.seat,
  items: foodOrders.items,
  status: foodOrders.status,
  amountPaise: foodOrders.amountPaise,
  razorpayPaymentId: foodOrders.razorpayPaymentId,
  acceptedBy: foodOrders.acceptedBy,
  acceptedAt: foodOrders.acceptedAt,
  completedBy: foodOrders.completedBy,
  completedAt: foodOrders.completedAt,
  cancelledBy: foodOrders.cancelledBy,
  cancelledAt: foodOrders.cancelledAt,
  vistaStatus: foodOrders.vistaStatus,
  vistaBookingId: foodOrders.vistaBookingId,
  vistaBookingNumber: foodOrders.vistaBookingNumber,
  vistaError: foodOrders.vistaError,
  kotPrints: foodOrders.kotPrints,
  createdAt: foodOrders.createdAt,
};

/** Adds the audit timeline and refund state, which the admin board shows and the POS does not. */
export const staffOrderColumns = {
  ...posOrderColumns,
  statusLogs: foodOrders.statusLogs,
  refundStatus: foodOrders.refundStatus,
  razorpayRefundId: foodOrders.razorpayRefundId,
  refundedAt: foodOrders.refundedAt,
  refundError: foodOrders.refundError,
};

/** Paid orders only: unpaid checkouts never reach the kitchen. */
export const paidOrder = and(
  eq(foodOrders.paymentStatus, "paid"),
  isNotNull(foodOrders.paidAt),
  isNotNull(foodOrders.razorpayPaymentId),
)!;

export type OrderListQuery = { status: OrderFilter; cursor: number | null; limit: number };

export function parseOrderListQuery(params: URLSearchParams): OrderListQuery | null {
  const status = params.get("status") || "pending";
  const cursorText = params.get("cursor");
  const cursor = cursorText ? Number(cursorText) : null;
  const limitText = params.get("limit");
  const limit = limitText ? Number(limitText) : 50;
  if (!ORDER_FILTERS.includes(status as OrderFilter) ||
      (cursor !== null && (!Number.isSafeInteger(cursor) || cursor < 1)) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return null;
  return { status: status as OrderFilter, cursor, limit };
}

export async function listFoodOrders(query: OrderListQuery, options: { counts: boolean; logs: boolean }) {
  const db = getDb();
  const { status, cursor, limit } = query;
  const oldestFirst = status === "pending" || status === "preparing" || status === "active";
  const conditions: SQL[] = [paidOrder];
  if (status === "active") conditions.push(inArray(foodOrders.status, ["pending", "preparing"]));
  else if (status !== "all") conditions.push(eq(foodOrders.status, status));
  if (cursor !== null) conditions.push(oldestFirst ? gt(foodOrders.id, cursor) : lt(foodOrders.id, cursor));

  const rowsQuery = db.select(options.logs ? staffOrderColumns : posOrderColumns).from(foodOrders)
    .where(and(...conditions))
    .orderBy(oldestFirst ? asc(foodOrders.id) : desc(foodOrders.id))
    .limit(limit + 1);

  // One HTTP round trip to Neon when both are needed.
  let rows: Awaited<typeof rowsQuery>;
  let counts: Record<string, number> | undefined;
  if (options.counts) {
    const [found, totals] = await db.batch([
      rowsQuery,
      db.select({ status: foodOrders.status, total: count() }).from(foodOrders).where(paidOrder).groupBy(foodOrders.status),
    ]);
    rows = found;
    counts = Object.fromEntries(totals.map((row) => [row.status, row.total]));
  } else {
    rows = await rowsQuery;
  }

  const orders = rows.length > limit ? rows.slice(0, limit) : rows;
  return {
    orders,
    ...(counts ? { counts } : {}),
    nextCursor: rows.length > limit ? orders[orders.length - 1].id : null,
  };
}

/**
 * JSON response with a content ETag. Pollers send it back in If-None-Match and get an empty 304
 * when nothing changed, which saves bandwidth and lets the client skip re-rendering.
 */
export function jsonWithEtag(request: Request, payload: unknown) {
  const body = JSON.stringify(payload);
  const etag = `W/"${createHash("sha1").update(body).digest("base64url")}"`;
  const headers = { "Cache-Control": "no-store", ETag: etag };
  if (request.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });
  return new NextResponse(body, { headers: { ...headers, "Content-Type": "application/json" } });
}
