import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, gte, ilike, isNotNull, lt, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { cafeUsers, foodOrders } from "@/lib/schema";

// Full, filterable order history for the back office: who accepted / delivered / cancelled
// each order and when. Dates are calendar days in India time (IST, UTC+05:30).

const STATUSES = ["all", "pending", "preparing", "completed", "cancelled"] as const;
const PAGE_SIZES = [25, 50, 100];
const CSV_LIMIT = 5000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function istDayStart(day: string) {
  const date = new Date(`${day}T00:00:00+05:30`);
  return Number.isNaN(date.getTime()) ? null : date;
}

type HistoryItem = { name?: string; variantName?: string; quantity?: number; unitPricePaise?: number | null };

function itemsText(items: unknown) {
  if (!Array.isArray(items)) return "";
  return (items as HistoryItem[])
    .map((item) => `${item.quantity ?? 1} x ${item.name ?? "Item"}${item.variantName ? ` (${item.variantName})` : ""}`)
    .join("; ");
}

function ist(date: Date | null) {
  if (!date) return "";
  return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
}

function minutesBetween(start: Date | null, end: Date | null) {
  if (!start || !end) return "";
  return String(Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000)));
}

// Quote every cell, and neutralise values a spreadsheet would run as a formula.
function csvCell(value: string | number | null | undefined) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const status = params.get("status") || "all";
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const staff = (params.get("staff") || "").trim().slice(0, 120);
  const q = (params.get("q") || "").trim().slice(0, 80);
  const page = Number(params.get("page") || "1");
  const pageSize = Number(params.get("pageSize") || "50");
  const csv = params.get("format") === "csv";

  if (
    !STATUSES.includes(status as (typeof STATUSES)[number]) ||
    (from && !DAY_PATTERN.test(from)) ||
    (to && !DAY_PATTERN.test(to)) ||
    !Number.isSafeInteger(page) || page < 1 || page > 10_000 ||
    !PAGE_SIZES.includes(pageSize)
  ) {
    return NextResponse.json({ error: "Invalid history filter." }, { status: 400 });
  }

  const fromDate = from ? istDayStart(from) : null;
  const toDateStart = to ? istDayStart(to) : null;
  if ((from && !fromDate) || (to && !toDateStart)) {
    return NextResponse.json({ error: "Invalid date." }, { status: 400 });
  }

  const conditions: SQL[] = [
    eq(foodOrders.paymentStatus, "paid"),
    isNotNull(foodOrders.paidAt),
    isNotNull(foodOrders.razorpayPaymentId),
  ];
  if (fromDate) conditions.push(gte(foodOrders.paidAt, fromDate));
  if (toDateStart) conditions.push(lt(foodOrders.paidAt, new Date(toDateStart.getTime() + 24 * 60 * 60 * 1000)));
  if (status !== "all") conditions.push(eq(foodOrders.status, status));
  if (staff) {
    conditions.push(or(eq(foodOrders.acceptedBy, staff), eq(foodOrders.completedBy, staff), eq(foodOrders.cancelledBy, staff))!);
  }
  if (q) {
    const term = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const id = Number(q.replace(/^#/, ""));
    const textMatch = or(
      ilike(foodOrders.seat, term),
      ilike(foodOrders.customerName, term),
      ilike(foodOrders.razorpayPaymentId, term),
      ilike(foodOrders.vistaBookingId, term),
    )!;
    conditions.push(Number.isSafeInteger(id) && id > 0 ? or(eq(foodOrders.id, id), textMatch)! : textMatch);
  }
  const where = and(...conditions)!;

  try {
    const db = getDb();

    if (csv) {
      const rows = await db.select().from(foodOrders).where(where).orderBy(desc(foodOrders.id)).limit(CSV_LIMIT);
      const header = [
        "Order", "Placed (IST)", "Customer", "Seat", "Items", "Amount (INR)", "Status", "Payment ID",
        "Accepted by", "Accepted at (IST)", "Minutes to accept",
        "Delivered by", "Delivered at (IST)", "Minutes to deliver",
        "Cancelled by", "Cancelled at (IST)", "Vista booking ID", "Vista status",
      ];
      const lines = rows.map((row) => [
        row.id, ist(row.paidAt), row.customerName, row.seat, itemsText(row.items),
        row.amountPaise === null ? "" : (row.amountPaise / 100).toFixed(2), row.status, row.razorpayPaymentId,
        row.acceptedBy, ist(row.acceptedAt), minutesBetween(row.paidAt, row.acceptedAt),
        row.completedBy, ist(row.completedAt), minutesBetween(row.paidAt, row.completedAt),
        row.cancelledBy, ist(row.cancelledAt), row.vistaBookingId, row.vistaStatus || "not sent",
      ].map(csvCell).join(","));
      const body = "﻿" + [header.map(csvCell).join(","), ...lines].join("\r\n");
      const name = `order-history${from ? `-${from}` : ""}${to ? `-to-${to}` : ""}.csv`;
      return new NextResponse(body, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${name}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const seconds = (later: AnyPgColumn) =>
      sql<number | null>`avg(extract(epoch from (${later} - ${foodOrders.paidAt})))`.mapWith((v) => (v === null ? null : Number(v)));

    const [rows, summary, accepted, delivered, cancelled, staffFromOrders, staffAccounts] = await db.batch([
      db.select().from(foodOrders).where(where).orderBy(desc(foodOrders.id)).limit(pageSize).offset((page - 1) * pageSize),
      db.select({
        total: count(),
        salesPaise: sql<number>`coalesce(sum(case when ${foodOrders.status} <> 'cancelled' then ${foodOrders.amountPaise} else 0 end), 0)`.mapWith(Number),
        cancelledCount: sql<number>`count(*) filter (where ${foodOrders.status} = 'cancelled')`.mapWith(Number),
        cancelledPaise: sql<number>`coalesce(sum(case when ${foodOrders.status} = 'cancelled' then ${foodOrders.amountPaise} else 0 end), 0)`.mapWith(Number),
        activeCount: sql<number>`count(*) filter (where ${foodOrders.status} in ('pending', 'preparing'))`.mapWith(Number),
        avgAcceptSeconds: seconds(foodOrders.acceptedAt),
        avgDeliverSeconds: seconds(foodOrders.completedAt),
      }).from(foodOrders).where(where),
      db.select({ name: foodOrders.acceptedBy, total: count() }).from(foodOrders).where(and(where, isNotNull(foodOrders.acceptedBy))).groupBy(foodOrders.acceptedBy),
      db.select({ name: foodOrders.completedBy, total: count() }).from(foodOrders).where(and(where, isNotNull(foodOrders.completedBy))).groupBy(foodOrders.completedBy),
      db.select({ name: foodOrders.cancelledBy, total: count() }).from(foodOrders).where(and(where, isNotNull(foodOrders.cancelledBy))).groupBy(foodOrders.cancelledBy),
      db.selectDistinct({ a: foodOrders.acceptedBy, c: foodOrders.completedBy, x: foodOrders.cancelledBy }).from(foodOrders).where(eq(foodOrders.paymentStatus, "paid")),
      db.select({ name: cafeUsers.name }).from(cafeUsers),
    ]);

    const staffStats = new Map<string, { name: string; accepted: number; delivered: number; cancelled: number }>();
    const bump = (name: string | null, key: "accepted" | "delivered" | "cancelled", total: number) => {
      if (!name) return;
      const entry = staffStats.get(name) || { name, accepted: 0, delivered: 0, cancelled: 0 };
      entry[key] += total;
      staffStats.set(name, entry);
    };
    accepted.forEach((row) => bump(row.name, "accepted", row.total));
    delivered.forEach((row) => bump(row.name, "delivered", row.total));
    cancelled.forEach((row) => bump(row.name, "cancelled", row.total));

    const staffNames = new Set<string>();
    staffFromOrders.forEach((row) => [row.a, row.c, row.x].forEach((name) => name && staffNames.add(name)));
    staffAccounts.forEach((row) => staffNames.add(row.name));

    const totals = summary[0];
    return NextResponse.json({
      orders: rows,
      total: totals?.total ?? 0,
      page,
      pageSize,
      summary: {
        orders: totals?.total ?? 0,
        salesPaise: totals?.salesPaise ?? 0,
        cancelledCount: totals?.cancelledCount ?? 0,
        cancelledPaise: totals?.cancelledPaise ?? 0,
        activeCount: totals?.activeCount ?? 0,
        avgAcceptMinutes: totals?.avgAcceptSeconds == null ? null : totals.avgAcceptSeconds / 60,
        avgDeliverMinutes: totals?.avgDeliverSeconds == null ? null : totals.avgDeliverSeconds / 60,
      },
      staff: [...staffStats.values()].sort((a, b) => b.accepted + b.delivered - (a.accepted + a.delivered)),
      staffNames: [...staffNames].sort((a, b) => a.localeCompare(b)),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Order history failed", error);
    return NextResponse.json({ error: "Unable to load order history." }, { status: 500 });
  }
}
