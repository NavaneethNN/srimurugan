import { createHmac, timingSafeEqual } from "node:crypto";

const apiBase = "https://api.razorpay.com/v1";

export class RazorpayBusyError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("Payment checkout is busy. Please retry in a moment.");
  }
}

// Razorpay rejected our API key pair (wrong/mixed test-live keys, regenerated secret, ...).
// This is a server configuration problem, not something the customer can fix.
export class RazorpayAuthError extends Error {
  constructor() {
    super("Online payments are temporarily unavailable. Please try again shortly or ask the cafe staff.");
  }
}

// Payments cannot be taken because the server is not set up correctly (missing keys, or test
// keys on the live site). The customer sees a generic "unavailable" message; the log says why.
export class RazorpayConfigError extends Error {
  constructor(readonly reason: string) {
    super("Online payments are temporarily unavailable. Please try again shortly or ask the cafe staff.");
  }
}

// Razorpay refused a request (HTTP 4xx/5xx). `description` is Razorpay's own explanation, e.g.
// "Your account does not have enough balance to carry out the refund operation." It is safe to
// show to admins, never to customers.
export class RazorpayRequestError extends Error {
  override name = "RazorpayRequestError";
  constructor(readonly httpStatus: number, readonly description: string | null) {
    super("Payment service is temporarily unavailable. Please try again.");
  }
}

type RazorpayEnv = Partial<Record<
  "RAZORPAY_KEY_ID" | "RAZORPAY_KEY_SECRET" | "RAZORPAY_TEST_API_KEY" | "RAZORPAY_TEST_API_SECRET" |
  "RAZORPAY_ALLOW_TEST_MODE" | "VERCEL_ENV" | "NODE_ENV", string>>;

/** The public production site: Vercel's production deployment, or a self-hosted `next start`. */
function isLiveDeployment(env: RazorpayEnv) {
  return env.VERCEL_ENV ? env.VERCEL_ENV === "production" : env.NODE_ENV === "production";
}

/**
 * Picks the Razorpay key pair. On the live site a test key is refused: a test-mode "payment" moves
 * no money, so accepting one would give food away. RAZORPAY_ALLOW_TEST_MODE=true lifts this for a
 * deliberate test-mode launch.
 */
export function resolveRazorpayCredentials(env: RazorpayEnv = process.env as RazorpayEnv) {
  // Hosting dashboards keep any quotes or spaces pasted around a value, which Razorpay rejects.
  const clean = (value?: string) => value?.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  const keyId = clean(env.RAZORPAY_KEY_ID) || clean(env.RAZORPAY_TEST_API_KEY);
  const keySecret = clean(env.RAZORPAY_KEY_SECRET) || clean(env.RAZORPAY_TEST_API_SECRET);
  if (!keyId || !keySecret) throw new RazorpayConfigError("Razorpay API keys are not set (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).");
  const mode = keyId.startsWith("rzp_live_") ? "live" : keyId.startsWith("rzp_test_") ? "test" : "unknown";
  if (isLiveDeployment(env) && mode !== "live" && env.RAZORPAY_ALLOW_TEST_MODE !== "true") {
    throw new RazorpayConfigError(
      `The live site has a ${mode} Razorpay key, so checkout is switched off. Set live keys in RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET, ` +
      "or set RAZORPAY_ALLOW_TEST_MODE=true if test payments on the live site are intended.",
    );
  }
  return { keyId, keySecret, mode };
}

let loggedConfigProblem = false;

function credentials() {
  try {
    return resolveRazorpayCredentials();
  } catch (error) {
    if (error instanceof RazorpayConfigError && !loggedConfigProblem) {
      loggedConfigProblem = true;
      console.error(`Razorpay is misconfigured: ${error.reason}`);
    }
    throw error;
  }
}

/** Throws RazorpayConfigError when checkout cannot run with the current server settings. */
export function assertRazorpayConfigured() {
  credentials();
}

export function razorpayKeyId() {
  return credentials().keyId;
}

async function requestRazorpay<T>(path: string, method = "GET", body?: object): Promise<T> {
  const { keyId, keySecret } = credentials();
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    throw new RazorpayBusyError(Number.isFinite(seconds) && seconds > 0 ? Math.min(30, Math.ceil(seconds)) : 3);
  }
  if (response.status === 401 || response.status === 403) {
    console.error(`Razorpay rejected the API credentials (HTTP ${response.status}) on ${method} ${path}. Check RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET: both must be from the same mode (test or live), unquoted, and the server restarted after changes.`);
    throw new RazorpayAuthError();
  }
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { error?: { description?: unknown } } | null;
    const description = typeof failure?.error?.description === "string" ? failure.error.description.slice(0, 300) : null;
    console.error("Razorpay API request failed", method, path, response.status, description ?? "");
    throw new RazorpayRequestError(response.status, description);
  }
  return response.json() as Promise<T>;
}

export type RazorpayPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
};

export function isCapturedFoodPayment(payment: RazorpayPayment, razorpayOrderId: string, paymentId: string, amountPaise: number) {
  return payment.id === paymentId && payment.status === "captured" && payment.captured === true &&
    payment.order_id === razorpayOrderId && payment.amount === amountPaise && payment.currency === "INR";
}

export async function createRazorpayOrder(amount: number, receipt: string) {
  return requestRazorpay<{ id: string; amount: number; currency: string }>("/orders", "POST", {
    amount,
    currency: "INR",
    receipt,
  });
}

export function verifyRazorpaySignature(orderId: string, paymentId: string, supplied: string) {
  if (!/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const expected = createHmac("sha256", credentials().keySecret).update(`${orderId}|${paymentId}`).digest();
  const actual = Buffer.from(supplied, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function verifyRazorpayWebhook(body: string, supplied: string | null) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !supplied || !/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(supplied, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function fetchRazorpayPayment(paymentId: string) {
  return requestRazorpay<RazorpayPayment>(`/payments/${encodeURIComponent(paymentId)}`);
}

export async function fetchRazorpayOrderPayments(orderId: string) {
  return requestRazorpay<{ items: RazorpayPayment[] }>(`/orders/${encodeURIComponent(orderId)}/payments`);
}

export async function captureRazorpayPayment(paymentId: string, amount: number) {
  return requestRazorpay<RazorpayPayment>(`/payments/${encodeURIComponent(paymentId)}/capture`, "POST", {
    amount,
    currency: "INR",
  });
}

export type RazorpayRefund = {
  id: string;
  payment_id: string;
  amount: number;
  status: "pending" | "processed" | "failed";
};

/** Refunds already made on a payment, so a retry can tell a refund that went through. */
export async function fetchPaymentRefunds(paymentId: string) {
  return requestRazorpay<{ items: RazorpayRefund[] }>(`/payments/${encodeURIComponent(paymentId)}/refunds?count=100`);
}

export async function createRazorpayRefund(paymentId: string, amountPaise: number, receipt: string, notes: Record<string, string>) {
  return requestRazorpay<RazorpayRefund>(`/payments/${encodeURIComponent(paymentId)}/refund`, "POST", {
    amount: amountPaise,
    speed: "normal",
    receipt,
    notes,
  });
}

/**
 * What an admin needs to know when checkout says "payments are unavailable": which kind of key the
 * server has, whether the live-site guard allows it, and whether Razorpay accepts it (a read-only
 * request, no money moves). Never returns a key or secret.
 */
export async function checkRazorpay() {
  const env = process.env as RazorpayEnv;
  const site = isLiveDeployment(env) ? "live site" : "development";
  const usingTestNames = !env.RAZORPAY_KEY_ID && !!env.RAZORPAY_TEST_API_KEY;
  try {
    const { mode } = resolveRazorpayCredentials();
    await requestRazorpay("/orders?count=1");
    return { ok: true, site, mode, usingTestNames, problem: null as string | null };
  } catch (error) {
    let mode: string | null = null;
    try { mode = resolveRazorpayCredentials(env).mode; } catch { /* keys missing or refused */ }
    const problem = error instanceof RazorpayConfigError ? error.reason
      : error instanceof RazorpayAuthError ? "Razorpay rejected the keys. The key id and secret must be a matching pair from the same mode (both test or both live), copied without quotes or spaces, and the site must be redeployed after changing them."
      : error instanceof RazorpayRequestError ? `Razorpay answered with an error (HTTP ${error.httpStatus}${error.description ? `: ${error.description}` : ""}).`
      : "Could not reach Razorpay.";
    return { ok: false, site, mode, usingTestNames, problem };
  }
}
