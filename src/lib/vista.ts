import { randomUUID } from "node:crypto";

// Vista Connect (WSVistaWebClient) V1 client for concession-only, unpaid bookings.
//
// Based on Vista's Connect API documentation (published by cinemas on their Connect servers at
// /WSVistaWebClient/api-docs), sections:
//   General › Getting started                – connectApiToken / tenantId headers
//   Creating orders › Ordering concessions   – AddConcessions, GetConcessionItems
//   Creating orders › Concession availability
//   Unpaid bookings › Making unpaid bookings – CompleteOrder with PerformPayment=false, BookingMode=1
//
// Flow for each paid website order:
//   1. AddConcessions  POST /RESTTicketing.svc/order/concessions  (client-generated UserSessionId)
//   2. CompleteOrder   POST /RESTTicketing.svc/order/payment      (unpaid: PerformPayment false)
// Vista returns VistaBookingId (e.g. "WKM5579") and VistaBookingNumber (e.g. "3735"). Staff find
// that booking at Vista POS and take payment there, which is what reduces Vista stock. (The
// customer has already paid the website via Razorpay; at POS it is settled with the cinema's
// own "online / prepaid" tender.)
//
// Every Vista-specific path and field name lives in this file.

export const VISTA_PATHS = {
  concessionItems: (cinemaId: string) => `/RESTData.svc/concession-items?cinemaId=${encodeURIComponent(cinemaId)}`,
  addConcessions: "/RESTTicketing.svc/order/concessions",
  completeOrder: "/RESTTicketing.svc/order/payment",
};

/** Docs: BookingMode 1 = "Unpaid" (customer pays later at the cinema). */
export const VISTA_BOOKING_MODE_UNPAID = 1;

const TIMEOUT_MS = 15_000;

export type VistaConnection = { baseUrl: string; token: string; cinemaId: string; tenantId?: string };

export class VistaError extends Error {
  /** True when we can't know whether Vista acted (timeout / dropped connection mid-order). */
  readonly uncertain: boolean;
  constructor(message: string, uncertain = false) {
    super(message);
    this.name = "VistaError";
    this.uncertain = uncertain;
  }
}

export function normalizeVistaBaseUrl(raw: string) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new VistaError("Enter the full Vista Connect address, for example https://vista.example.com/WSVistaWebClient");
  }
  // The API token travels with every request, so it must never cross the internet unencrypted.
  if (url.protocol !== "https:") throw new VistaError("The Vista address must start with https:// (the API token is sent with every request).");
  if (url.username || url.password) throw new VistaError("Do not put a username or password in the Vista address.");
  return trimmed;
}

type Json = Record<string, unknown>;

async function vistaFetch(conn: VistaConnection, path: string, init: { method: "GET" | "POST"; body?: Json; uncertainOnNetworkError?: boolean }) {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    connectApiToken: conn.token,
  };
  if (conn.tenantId) headers.tenantId = conn.tenantId;

  let response: Response;
  try {
    response = await fetch(`${conn.baseUrl}${path}`, {
      method: init.method,
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (cause) {
    const timedOut = cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError");
    throw new VistaError(
      timedOut ? "Vista did not reply in time." : "Could not reach the Vista server. Check the address and that this website's server can reach it.",
      !!init.uncertainOnNetworkError,
    );
  }
  const text = await response.text();
  let data: Json = {};
  try {
    data = text ? (JSON.parse(text) as Json) : {};
  } catch {
    if (response.ok) throw new VistaError("Vista replied with something that is not JSON. Check the Vista address.");
  }
  if (response.status === 401 || response.status === 403) throw new VistaError("Vista rejected the API token (not authorised).");
  if (response.status === 404) throw new VistaError("Vista address not found (404). Check that it ends in /WSVistaWebClient.");
  if (response.status === 405) throw new VistaError("Vista refused the request method (405).");
  if (!response.ok) {
    const detail = typeof data.ErrorDescription === "string" && data.ErrorDescription ? `: ${data.ErrorDescription}` : "";
    throw new VistaError(`Vista returned HTTP ${response.status}${detail}`);
  }
  return data;
}

function str(value: unknown) {
  return value === null || value === undefined ? "" : String(value);
}

/** Docs: Result / ResponseCode 0 = success. Non-zero carries ErrorDescription and, for
 *  AddConcessions, FailedConcessions[{ ItemId, ErrorDescription, ErrorCode }]. */
function assertResultOk(data: Json, step: string) {
  const result = data.Result ?? data.ResponseCode ?? data.ResultCode;
  if (result === undefined || result === 0 || result === "0") return;
  const parts: string[] = [];
  if (typeof data.ErrorDescription === "string" && data.ErrorDescription) parts.push(data.ErrorDescription);
  if (Array.isArray(data.FailedConcessions)) {
    for (const failed of data.FailedConcessions as Json[]) {
      const code = Number(failed.ErrorCode);
      const reason = code === 164 ? "sales limit reached" : code === 207 ? "outside its selling hours" : str(failed.ErrorDescription) || `error ${str(failed.ErrorCode)}`;
      parts.push(`item ${str(failed.ItemId)}: ${reason}`);
    }
  }
  const extended = data.ExtendedResultCode !== undefined && data.ExtendedResultCode !== 0 ? `/${str(data.ExtendedResultCode)}` : "";
  throw new VistaError(`Vista refused ${step} (code ${str(result)}${extended})${parts.length ? `: ${parts.join("; ")}` : ""}`);
}

export type VistaItem = { id: string; name: string; pricePaise: number | null };

/** Docs: GetConcessionItems – GET (some pages show POST) /RESTData.svc/concession-items?cinemaId=… */
export async function listVistaItems(conn: VistaConnection): Promise<VistaItem[]> {
  let data: Json;
  try {
    data = await vistaFetch(conn, VISTA_PATHS.concessionItems(conn.cinemaId), { method: "GET" });
  } catch (error) {
    if (!(error instanceof VistaError) || !/405/.test(error.message)) throw error;
    data = await vistaFetch(conn, VISTA_PATHS.concessionItems(conn.cinemaId), { method: "POST", body: {} });
  }
  assertResultOk(data, "the item list");
  const rows = Array.isArray(data.ConcessionItems) ? (data.ConcessionItems as Json[]) : [];
  const items: VistaItem[] = [];
  const seen = new Set<string>();
  const add = (row: Json, prefix = "") => {
    const id = str(row.Id ?? row.ItemId ?? row.ID);
    if (!id || seen.has(id)) return;
    seen.add(id);
    items.push({ id, name: `${prefix}${str(row.Description ?? row.DescriptionAlt)}`, pricePaise: typeof row.PriceInCents === "number" ? row.PriceInCents : null });
  };
  for (const row of rows) {
    add(row);
    // Upsell / size alternatives (e.g. Medium, Large) are separate sellable items.
    if (Array.isArray(row.AlternateItems)) for (const alt of row.AlternateItems as Json[]) add(alt);
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

/** No cinema-list call is documented, so loading the cinema's items proves the address,
 *  token, tenant and Cinema ID together. */
export async function testVistaConnection(conn: VistaConnection) {
  const items = await listVistaItems(conn);
  if (!items.length) {
    throw new VistaError(`Connected, but Vista returned no food & drink items for cinema ID "${conn.cinemaId}". Check the Cinema ID.`);
  }
  return { cinemaName: `Cinema ${conn.cinemaId}`, itemCount: items.length };
}

export type VistaBookingInput = {
  orderId: number;
  customerName: string;
  seat: string;
  email: string;
  amountPaise: number | null;
  lines: { itemId: string; quantity: number }[];
};

export type VistaBooking = { bookingId: string; bookingNumber: string };

export async function createVistaConcessionBooking(conn: VistaConnection, input: VistaBookingInput): Promise<VistaBooking> {
  // Docs: the session ID may be created by the client; a GUID is recommended. Fresh per attempt.
  const userSessionId = randomUUID().replace(/-/g, "");

  // 1. AddConcessions. Nothing is committed in Vista yet, so a network error here is safe to retry.
  const added = await vistaFetch(conn, VISTA_PATHS.addConcessions, {
    method: "POST",
    body: {
      UserSessionId: userSessionId,
      CinemaId: conn.cinemaId,
      Concessions: input.lines.map((line) => ({ ItemId: line.itemId, Quantity: line.quantity })),
      BookingMode: VISTA_BOOKING_MODE_UNPAID,
      ReturnOrder: true,
    },
  });
  assertResultOk(added, "the items");
  const vistaTotal = (added.Order as Json | undefined)?.TotalValueCents;
  const totalCents = typeof vistaTotal === "number" ? vistaTotal : input.amountPaise ?? 0;

  // 2. CompleteOrder as an unpaid booking. Docs: PaymentInfo must still be provided with
  //    PerformPayment=false; it "is recorded solely to aid in finding and collecting the
  //    booking at POS". From here on a lost reply is uncertain (Vista may have booked it).
  const completed = await vistaFetch(conn, VISTA_PATHS.completeOrder, {
    method: "POST",
    uncertainOnNetworkError: true,
    body: {
      UserSessionId: userSessionId,
      CustomerName: `${input.customerName} · Seat ${input.seat} · Web #${input.orderId}`.slice(0, 100),
      CustomerEmail: input.email || undefined,
      PerformPayment: false,
      BookingMode: VISTA_BOOKING_MODE_UNPAID,
      PaymentInfo: {
        // Masked reference only – never real card data. Last 4 = website order number.
        CardNumber: `XXXXXXXXXXXX${String(input.orderId).padStart(4, "0").slice(-4)}`,
        PaymentValueCents: totalCents,
      },
    },
  });
  assertResultOk(completed, "the booking");

  const bookingId = str(completed.VistaBookingId);
  const bookingNumber = str(completed.VistaBookingNumber);
  if (!bookingId && !bookingNumber) {
    throw new VistaError("Vista accepted the order but did not return a booking ID. Check Vista before retrying.", true);
  }
  return { bookingId: bookingId || bookingNumber, bookingNumber };
}
