import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, lt, or } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { foodOrders, foodProducts, foodStations } from "@/lib/schema";
import type { FoodOrderItem } from "@/lib/foodMenu";
import {
  assertRazorpayConfigured, createRazorpayOrder, razorpayKeyId, RazorpayAuthError, RazorpayBusyError, RazorpayConfigError,
} from "@/lib/razorpay";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";
import { normalizeSeat, seatError } from "@/lib/seat";
import { normalizeIndianMobile } from "@/lib/phone";
import { resolveSeat } from "@/lib/seatLayoutStore";
import { retryRead } from "@/lib/retryRead";
import { getOrderingStatus } from "@/lib/cafeOrdering";
import { clientIp, recordHitQuery, retryAfterSeconds, throttleStateQuery, THROTTLE_RULES } from "@/lib/throttle";

type RequestedItem = { productId: number; variantId: string; quantity: number };
type Order = typeof foodOrders.$inferSelect;
type CheckoutRequest = { customerName: string; customerPhone: string; seat: string; items: RequestedItem[]; checkoutKey: string };

const CHECKOUT_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const noStore = { "Cache-Control": "no-store" };

function readyCheckout(order: Pick<Order, "id" | "razorpayOrderId" | "amountPaise">) {
  return NextResponse.json({
    orderId: order.id, razorpayOrderId: order.razorpayOrderId,
    keyId: razorpayKeyId(), amountPaise: order.amountPaise, currency: "INR",
  }, { headers: noStore });
}

function checkoutPreparing() {
  return NextResponse.json({ error: "Checkout is being prepared. Please retry shortly." },
    { status: 202, headers: { "Retry-After": "2", ...noStore } });
}

const fail = (status: number, error: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  NextResponse.json({ error, ...extra }, { status, headers: { ...noStore, ...headers } });

/** Shape and content checks; returns the clean request or an error message. */
function parseCheckout(body: unknown): CheckoutRequest | string {
  if (!body || typeof body !== "object") return "Enter your name, seat and at least one menu item.";
  const record = body as Record<string, unknown>;
  const customerName = typeof record.customerName === "string" ? record.customerName.trim() : "";
  const customerPhone = normalizeIndianMobile(typeof record.customerPhone === "string" ? record.customerPhone : "");
  const seat = typeof record.seat === "string" ? normalizeSeat(record.seat) : "";
  const requested: unknown[] = Array.isArray(record.items) ? record.items : [];
  const checkoutKey = typeof record.checkoutKey === "string" ? record.checkoutKey : "";
  const validShape = requested.every((item): item is RequestedItem => {
    if (!item || typeof item !== "object") return false;
    const entry = item as Partial<RequestedItem>;
    return Number.isSafeInteger(entry.productId) && Number(entry.productId) > 0 &&
      typeof entry.variantId === "string" && entry.variantId.length > 0 && entry.variantId.length <= 100 &&
      Number.isInteger(entry.quantity) && Number(entry.quantity) > 0 && Number(entry.quantity) <= 20;
  });
  if (!customerName) return "Please enter your name for the order.";
  if (customerName.length > 120) return "Name is too long (120 characters maximum).";
  if (customerPhone === null) return "Enter a valid 10-digit mobile number, or leave it blank.";
  const invalidSeat = seatError(seat);
  if (invalidSeat) return invalidSeat;
  if (!requested.length) return "Your cart is empty. Add at least one item.";
  if (requested.length > 30) return "Too many different items in one order (30 maximum).";
  if (!validShape) return "One of the cart items is invalid or has more than 20 units. Please review your cart.";
  if (!CHECKOUT_KEY_PATTERN.test(checkoutKey)) return "Checkout could not start. Please refresh the page and try again.";
  const items = requested as RequestedItem[];
  if (new Set(items.map((item) => `${item.productId}:${item.variantId}`)).size !== items.length) return "Duplicate menu items are not allowed.";
  return { customerName, customerPhone, seat, items, checkoutKey };
}

type PricedCart = { ok: true; items: FoodOrderItem[]; amountPaise: number } | { ok: false; error: string };

/** What checkout needs of a product, with the name of the station that makes it. */
const checkoutProductColumns = {
  id: foodProducts.id,
  name: foodProducts.name,
  variants: foodProducts.variants,
  isAvailable: foodProducts.isAvailable,
  stationId: foodProducts.stationId,
  stationName: foodStations.name,
};
type CheckoutProduct = { id: number; name: string; variants: (typeof foodProducts.$inferSelect)["variants"];
  isAvailable: boolean; stationId: number | null; stationName: string | null };

/** Prices the cart from the database. Returns the order lines or a reason the cart is stale. */
function priceCart(selected: RequestedItem[], products: CheckoutProduct[]): PricedCart {
  const byId = new Map(products.map((product) => [product.id, product]));
  const items: FoodOrderItem[] = [];
  let amountPaise = 0;
  for (const requestedItem of selected) {
    const product = byId.get(requestedItem.productId);
    const variant = product?.variants.find((choice) => choice.id === requestedItem.variantId);
    if (!product?.isAvailable || !variant) return { ok: false, error: "Your menu has changed. Please refresh the page and review your order." };
    if (!Number.isSafeInteger(variant.pricePaise) || variant.pricePaise === null || variant.pricePaise <= 0) {
      return { ok: false, error: "Some items are not yet priced. Please choose priced items only." };
    }
    amountPaise += variant.pricePaise * requestedItem.quantity;
    // The station is copied onto the order, so its kitchen tickets do not change if the menu does.
    items.push({ productId: product.id, variantId: variant.id, name: product.name, variantName: variant.name,
      unitPricePaise: variant.pricePaise, quantity: requestedItem.quantity,
      stationId: product.stationId, stationName: product.stationName });
  }
  return { ok: true, items, amountPaise };
}

export async function POST(request: NextRequest) {
  try {
    const parsed = parseCheckout(await readJsonBody(request));
    if (typeof parsed === "string") return fail(400, parsed);
    const { customerName, customerPhone, items: selected, checkoutKey } = parsed;

    if (!process.env.SESSION_SECRET) {
      console.error("Food ordering is off: SESSION_SECRET is not set.");
      return fail(503, "Ordering is temporarily unavailable.");
    }
    assertRazorpayConfigured();

    // Only seats that exist in the auditorium layout (Admin › Seat Layout) are accepted.
    const [seatMatch, ordering] = await Promise.all([resolveSeat(parsed.seat), getOrderingStatus()]);
    if (!ordering.open) return fail(503, ordering.message, { orderingClosed: true });
    if (!seatMatch.ok) return fail(400, seatMatch.error, { seatInvalid: true });
    const seat = seatMatch.code;

    const db = getDb();
    const throttleKey = `checkout:ip:${clientIp(request)}`;
    const requestHash = createHash("sha256").update(JSON.stringify({
      customerName, customerPhone, seat, items: selected.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity }))
        .sort((a, b) => a.productId - b.productId || a.variantId.localeCompare(b.variantId)),
    })).digest("hex");
    // One round trip: any earlier attempt with this key, the products, and the caller's rate limit.
    const [existingRows, products, throttleRows] = await retryRead(() => db.batch([
      db.select({ id: foodOrders.id, requestHash: foodOrders.requestHash, paymentStatus: foodOrders.paymentStatus,
        razorpayOrderId: foodOrders.razorpayOrderId, amountPaise: foodOrders.amountPaise })
        .from(foodOrders).where(eq(foodOrders.checkoutKey, checkoutKey)).limit(1),
      db.select(checkoutProductColumns).from(foodProducts)
        .leftJoin(foodStations, eq(foodStations.id, foodProducts.stationId))
        .where(inArray(foodProducts.id, [...new Set(selected.map((item) => item.productId))])),
      throttleStateQuery([throttleKey]),
    ]));

    const [existing] = existingRows;
    let claimedOrderId: number;
    let amountPaise: number;
    if (existing) {
      // A retry of the same checkout (double tap, lost response): reuse it, never create a second.
      if (existing.requestHash !== requestHash) return fail(409, "Your cart changed. Please start a new checkout.", { cartChanged: true });
      if (existing.paymentStatus === "paid") return fail(409, "This order is already paid. Check your order confirmation.");
      if (existing.paymentStatus === "created" && existing.razorpayOrderId && existing.amountPaise) return readyCheckout(existing);
      const [claimed] = await db.update(foodOrders).set({ paymentStatus: "creating", updatedAt: new Date() })
        .where(and(eq(foodOrders.id, existing.id), eq(foodOrders.requestHash, requestHash),
          or(eq(foodOrders.paymentStatus, "create_failed"),
            and(eq(foodOrders.paymentStatus, "creating"), lt(foodOrders.updatedAt, new Date(Date.now() - 30_000))))))
        .returning({ id: foodOrders.id });
      if (!claimed) return checkoutPreparing();
      claimedOrderId = claimed.id;
      amountPaise = existing.amountPaise || 0;
    } else {
      const retryAfter = retryAfterSeconds(throttleRows);
      if (retryAfter > 0) {
        return fail(429, "Too many checkouts were started from this network. Please wait a few minutes and try again.", {}, { "Retry-After": String(retryAfter) });
      }
      const priced = priceCart(selected, products);
      if (!priced.ok) return fail(409, priced.error, { menuChanged: true });
      amountPaise = priced.amountPaise;
      if (!Number.isSafeInteger(amountPaise) || amountPaise < 100 || amountPaise > 100_000_000) {
        return fail(400, "The order total must be between ₹1 and ₹10,00,000.");
      }
      const [insertedRows] = await db.batch([
        db.insert(foodOrders).values({
          customerName, customerPhone: customerPhone || null, seat, items: priced.items, amountPaise,
          paymentStatus: "creating", status: "awaiting_payment", checkoutKey, requestHash,
        }).onConflictDoNothing({ target: foodOrders.checkoutKey }).returning({ id: foodOrders.id }),
        recordHitQuery(throttleKey, THROTTLE_RULES.checkoutPerIp),
      ]);
      const [inserted] = insertedRows;
      if (!inserted) {
        // Lost a race with a parallel request for the same checkout key.
        const [duplicate] = await retryRead(() => db.select().from(foodOrders).where(eq(foodOrders.checkoutKey, checkoutKey)).limit(1));
        if (duplicate?.requestHash !== requestHash) return fail(409, "Your cart changed. Please start a new checkout.", { cartChanged: true });
        if (duplicate.paymentStatus === "created" && duplicate.razorpayOrderId) return readyCheckout(duplicate);
        return checkoutPreparing();
      }
      claimedOrderId = inserted.id;
    }

    try {
      const paymentOrder = await createRazorpayOrder(amountPaise, `cafe_${randomUUID().replaceAll("-", "")}`);
      if (!paymentOrder.id || paymentOrder.amount !== amountPaise || paymentOrder.currency !== "INR") {
        throw new Error("Razorpay returned an invalid order");
      }
      const [ready] = await db.update(foodOrders).set({ razorpayOrderId: paymentOrder.id, paymentStatus: "created", updatedAt: new Date() })
        .where(and(eq(foodOrders.id, claimedOrderId), eq(foodOrders.paymentStatus, "creating")))
        .returning({ id: foodOrders.id, razorpayOrderId: foodOrders.razorpayOrderId, amountPaise: foodOrders.amountPaise });
      if (ready) return readyCheckout(ready);
      throw new Error("Checkout could not be completed");
    } catch (error) {
      const [ready] = await retryRead(() => db.select().from(foodOrders).where(eq(foodOrders.id, claimedOrderId)).limit(1)).catch(() => []);
      if (ready?.paymentStatus === "created" && ready.razorpayOrderId) return readyCheckout(ready);
      await db.update(foodOrders).set({ paymentStatus: "create_failed", updatedAt: new Date() })
        .where(and(eq(foodOrders.id, claimedOrderId), eq(foodOrders.paymentStatus, "creating"))).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (error instanceof RequestTooLargeError) return fail(413, "The order is too large.");
    if (error instanceof RazorpayAuthError || error instanceof RazorpayConfigError) return fail(503, error.message);
    if (error instanceof RazorpayBusyError) return fail(503, error.message, {}, { "Retry-After": String(error.retryAfterSeconds) });
    console.error("Food order submission failed", error instanceof Error ? error.name : "UnknownError");
    return fail(500, "We could not send your order. Please try again.");
  }
}
