import { after } from "next/server";
import { and, eq, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { foodOrders } from "@/lib/schema";
import type { FoodOrderItem } from "@/lib/foodMenu";
import { createVistaConcessionBooking, VistaError } from "@/lib/vista";
import { decryptSecret, getVistaSettings, isVistaReady, vistaItemKey } from "@/lib/vistaSettings";

// Sends paid website orders to Vista as unpaid concession bookings.
//
// vista_status:
//   null     – not sent (integration was off when the order was paid)
//   sending  – a send is in progress (claimed by one worker)
//   sent     – booking created; vista_booking_id is set
//   failed   – Vista refused / unreachable before anything was created. Safe to retry.
//   check    – Vista may or may not have created the booking (timeout). A person must check
//              Vista before retrying, otherwise the order could be booked twice.

export type VistaSyncStatus = "sending" | "sent" | "failed" | "check";

const STALE_SENDING_MS = 2 * 60_000;

export type SyncOptions = {
  /** Admin/staff pressed "Retry" / "Send to Vista": works even for orders paid while disabled. */
  manual?: boolean;
  /** Admin confirmed the booking is NOT in Vista: allow retrying a "check" order. */
  confirmNotInVista?: boolean;
};

export type SyncResult =
  | { ok: true; status: VistaSyncStatus; bookingId?: string | null }
  | { ok: false; status: VistaSyncStatus | null; error: string };

export async function syncOrderToVista(orderId: number, options: SyncOptions = {}): Promise<SyncResult> {
  const settings = await getVistaSettings();
  if (!settings.enabled && !options.manual) return { ok: false, status: null, error: "Vista integration is turned off." };
  if (!isVistaReady(settings)) return { ok: false, status: null, error: "Vista is not connected. Set it up in Admin › Vista POS." };
  const token = decryptSecret(settings.tokenEnc);
  if (!token) return { ok: false, status: null, error: "The saved Vista token can't be read. Re-enter it in Admin › Vista POS." };

  const db = getDb();
  const now = new Date();
  const claimable: SQL[] = [
    isNull(foodOrders.vistaStatus),
    eq(foodOrders.vistaStatus, "failed"),
    and(eq(foodOrders.vistaStatus, "sending"), lt(foodOrders.vistaLastAttemptAt, new Date(now.getTime() - STALE_SENDING_MS)))!,
  ];
  if (options.confirmNotInVista) claimable.push(eq(foodOrders.vistaStatus, "check"));

  // Claim the order atomically so two triggers can never both create a Vista booking.
  const [order] = await db
    .update(foodOrders)
    .set({
      vistaStatus: "sending",
      vistaAttempts: sql`${foodOrders.vistaAttempts} + 1`,
      vistaLastAttemptAt: now,
      vistaError: null,
    })
    .where(and(
      eq(foodOrders.id, orderId),
      eq(foodOrders.paymentStatus, "paid"),
      ne(foodOrders.status, "cancelled"),
      isNull(foodOrders.vistaBookingId),
      or(...claimable),
    ))
    .returning();

  if (!order) {
    const [current] = await db
      .select({ vistaStatus: foodOrders.vistaStatus, vistaBookingId: foodOrders.vistaBookingId, vistaError: foodOrders.vistaError, status: foodOrders.status })
      .from(foodOrders).where(eq(foodOrders.id, orderId)).limit(1);
    if (!current) return { ok: false, status: null, error: "Order not found." };
    if (current.vistaBookingId) return { ok: true, status: "sent", bookingId: current.vistaBookingId };
    if (current.status === "cancelled") return { ok: false, status: current.vistaStatus as VistaSyncStatus | null, error: "Cancelled orders are not sent to Vista." };
    if (current.vistaStatus === "sending") return { ok: true, status: "sending" };
    if (current.vistaStatus === "check") {
      return { ok: false, status: "check", error: "Vista may already have this order. Check Vista, then confirm it is not there before sending again." };
    }
    return { ok: false, status: current.vistaStatus as VistaSyncStatus | null, error: current.vistaError || "Could not send to Vista." };
  }

  const fail = async (status: "failed" | "check", message: string): Promise<SyncResult> => {
    await db.update(foodOrders).set({ vistaStatus: status, vistaError: message.slice(0, 500) }).where(eq(foodOrders.id, orderId));
    return { ok: false, status, error: message };
  };

  // Map our menu items to Vista item IDs, merging duplicates.
  const items = (Array.isArray(order.items) ? order.items : []) as FoodOrderItem[];
  const quantities = new Map<string, number>();
  const unlinked: string[] = [];
  for (const item of items) {
    const vistaId = settings.itemMap[vistaItemKey(item.productId, item.variantId)]?.trim();
    if (!vistaId) {
      unlinked.push(`${item.name}${item.variantName ? ` (${item.variantName})` : ""}`);
      continue;
    }
    quantities.set(vistaId, (quantities.get(vistaId) || 0) + item.quantity);
  }
  if (unlinked.length) return fail("failed", `Not linked to a Vista item: ${unlinked.join(", ")}. Link it in Admin › Vista POS, then retry.`);
  if (!quantities.size) return fail("failed", "Order has no items to send.");

  try {
    const booking = await createVistaConcessionBooking(
      { baseUrl: settings.baseUrl, token, cinemaId: settings.cinemaId, tenantId: settings.tenantId || undefined },
      {
        orderId,
        customerName: order.customerName?.trim() || "Guest",
        seat: order.seat,
        email: settings.bookingEmail,
        amountPaise: order.amountPaise,
        lines: [...quantities].map(([itemId, quantity]) => ({ itemId, quantity })),
      },
    );
    await db.update(foodOrders).set({
      vistaStatus: "sent",
      vistaBookingId: booking.bookingId.slice(0, 80),
      vistaBookingNumber: booking.bookingNumber.slice(0, 80) || null,
      vistaError: null,
    }).where(eq(foodOrders.id, orderId));
    return { ok: true, status: "sent", bookingId: booking.bookingId };
  } catch (cause) {
    if (cause instanceof VistaError) {
      return fail(cause.uncertain ? "check" : "failed", cause.uncertain
        ? `${cause.message} Vista may have created the booking. Check Vista for "Web #${orderId}" before sending again.`
        : cause.message);
    }
    console.error("Vista sync failed", orderId, cause instanceof Error ? cause.name : "UnknownError");
    return fail("check", `Unexpected error while sending. Check Vista for "Web #${orderId}" before sending again.`);
  }
}

/** Fire-and-forget after the customer's response is sent. Never throws. */
export function scheduleVistaSync(orderId: number) {
  const run = () => syncOrderToVista(orderId).catch((error) => {
    console.error("Vista sync crashed", orderId, error instanceof Error ? error.name : "UnknownError");
  });
  try {
    after(run);
  } catch {
    // Outside a request scope (scripts/tests): run it directly.
    void run();
  }
}
