import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodCategories, foodOrders, foodProducts } from "@/lib/schema";
import { getVistaSettings, isVistaReady, publicVistaSettings, saveVistaSettings } from "@/lib/vistaSettings";

// Vista POS settings for the back office (admin-only via proxy.ts).

export async function GET() {
  try {
    const db = getDb();
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [settings, products, problems, recent] = await Promise.all([
      getVistaSettings(),
      db.select({ id: foodProducts.id, name: foodProducts.name, category: foodCategories.name, variants: foodProducts.variants, isAvailable: foodProducts.isAvailable })
        .from(foodProducts).innerJoin(foodCategories, eq(foodProducts.categoryId, foodCategories.id))
        .orderBy(asc(foodCategories.sortOrder), asc(foodProducts.sortOrder), asc(foodProducts.id)),
      db.select({ id: foodOrders.id, seat: foodOrders.seat, customerName: foodOrders.customerName, status: foodOrders.status,
        vistaStatus: foodOrders.vistaStatus, vistaError: foodOrders.vistaError, vistaAttempts: foodOrders.vistaAttempts,
        vistaLastAttemptAt: foodOrders.vistaLastAttemptAt, paidAt: foodOrders.paidAt })
        .from(foodOrders)
        .where(and(eq(foodOrders.paymentStatus, "paid"), inArray(foodOrders.vistaStatus, ["failed", "check"])))
        .orderBy(desc(foodOrders.id)).limit(50),
      db.select({ vistaStatus: foodOrders.vistaStatus, total: sql<number>`count(*)`.mapWith(Number) })
        .from(foodOrders).where(and(eq(foodOrders.paymentStatus, "paid"), gte(foodOrders.paidAt, since)))
        .groupBy(foodOrders.vistaStatus),
    ]);
    return NextResponse.json({
      settings: publicVistaSettings(settings),
      ready: isVistaReady(settings),
      products,
      problems,
      last24h: Object.fromEntries(recent.map((row) => [row.vistaStatus ?? "not_sent", row.total])),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Vista settings load failed", error);
    return NextResponse.json({ error: "Unable to load Vista settings." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown; itemMap?: unknown; bookingEmail?: unknown } | null;
  if (!body) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const settings = await getVistaSettings();

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "Invalid value." }, { status: 400 });
    if (body.enabled && !isVistaReady(settings)) {
      return NextResponse.json({ error: "Connect to Vista first." }, { status: 409 });
    }
    settings.enabled = body.enabled;
  }
  if (body.itemMap !== undefined) {
    if (!body.itemMap || typeof body.itemMap !== "object" || Array.isArray(body.itemMap)) {
      return NextResponse.json({ error: "Invalid item links." }, { status: 400 });
    }
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(body.itemMap as Record<string, unknown>)) {
      if (!/^\d+:[\w-]{1,64}$/.test(key) || typeof value !== "string") return NextResponse.json({ error: "Invalid item links." }, { status: 400 });
      const id = value.trim();
      if (id.length > 64) return NextResponse.json({ error: `Vista item ID is too long: ${id.slice(0, 20)}…` }, { status: 400 });
      if (id) next[key] = id;
    }
    settings.itemMap = next;
  }
  if (body.bookingEmail !== undefined) {
    const email = typeof body.bookingEmail === "string" ? body.bookingEmail.trim() : "";
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Enter a valid email or leave it blank." }, { status: 400 });
    settings.bookingEmail = email.slice(0, 120);
  }
  await saveVistaSettings(settings);
  return NextResponse.json({ settings: publicVistaSettings(settings), ready: isVistaReady(settings) });
}

/** Disconnect: forget the token and stop sending. Item links are kept for reconnecting. */
export async function DELETE() {
  const settings = await getVistaSettings();
  settings.enabled = false;
  settings.tokenEnc = null;
  settings.tokenHint = "";
  settings.connectedAt = null;
  settings.lastTest = null;
  await saveVistaSettings(settings);
  return NextResponse.json({ settings: publicVistaSettings(settings), ready: false });
}
