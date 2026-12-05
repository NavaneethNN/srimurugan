import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";

export const CUSTOMER_ORDER_COOKIE = "customer-order-session";
const SESSION_AGE_SECONDS = 24 * 60 * 60;
export const MAX_TRACKED_ORDERS = 5;

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update(`customer-order:${payload}`).digest("hex");
}

// Token format: "<id>[-<id>...].<expiry>.<signature>". The first id is the most recent order.
// A single id keeps the original format, so older cookies stay valid.
export function createCustomerOrderSession(orderId: number | number[], secret: string, now = Date.now()) {
  const ids = (Array.isArray(orderId) ? orderId : [orderId]).slice(0, MAX_TRACKED_ORDERS);
  const payload = `${ids.join("-")}.${now + SESSION_AGE_SECONDS * 1000}`;
  return `${payload}.${signature(payload, secret)}`;
}

export function verifyCustomerOrderSessionIds(token: string | undefined, secret: string | undefined, now = Date.now()): number[] {
  if (!token || !secret) return [];
  const parts = token.split(".");
  if (parts.length !== 3) return [];
  const [idList, expiry, supplied] = parts;
  const ids = idList.split("-").map(Number);
  const expiresAt = Number(expiry);
  if (!ids.length || ids.length > MAX_TRACKED_ORDERS || !ids.every((id) => Number.isSafeInteger(id) && id >= 1) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= now ||
      expiresAt > now + SESSION_AGE_SECONDS * 1000 || !/^[a-f0-9]{64}$/.test(supplied)) return [];
  const expected = Buffer.from(signature(`${idList}.${expiry}`, secret), "hex");
  const actual = Buffer.from(supplied, "hex");
  return timingSafeEqual(actual, expected) ? ids : [];
}

// Returns the most recent order id in the session, or null.
export function verifyCustomerOrderSession(token: string | undefined, secret: string | undefined, now = Date.now()) {
  return verifyCustomerOrderSessionIds(token, secret, now)[0] ?? null;
}

// Adds an order to the customer's session (keeping their earlier orders) and sets the cookie.
export function attachCustomerOrderSession(response: NextResponse, orderId: number, existingToken?: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required for customer order sessions");
  const previous = verifyCustomerOrderSessionIds(existingToken, secret).filter((id) => id !== orderId);
  response.cookies.set(CUSTOMER_ORDER_COOKIE, createCustomerOrderSession([orderId, ...previous], secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/food-orders",
    maxAge: SESSION_AGE_SECONDS,
  });
  return response;
}
