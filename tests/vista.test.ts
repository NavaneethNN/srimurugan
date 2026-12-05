import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  createVistaConcessionBooking, listVistaItems, normalizeVistaBaseUrl, testVistaConnection, VISTA_PATHS, VistaError,
} from "../src/lib/vista";
import { decryptSecret, encryptSecret, tokenHint, vistaItemKey } from "../src/lib/vistaSettings";

process.env.SESSION_SECRET ||= "test-session-secret-for-vista";
const conn = { baseUrl: "https://vista.test/WSVistaWebClient", token: "tok-123", cinemaId: "0001" };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Call = { url: string; init: RequestInit };
function mockFetch(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init || {} };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return calls;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("token encryption round-trips and hides the secret", () => {
  const enc = encryptSecret("super-secret-token");
  assert.ok(!enc.includes("super-secret-token"));
  assert.equal(decryptSecret(enc), "super-secret-token");
  assert.equal(decryptSecret(enc.slice(0, -4) + "AAAA"), null, "tampered payload is rejected");
  assert.equal(decryptSecret(null), null);
  assert.equal(tokenHint("abcdefgh"), "••••efgh");
  assert.equal(vistaItemKey(4, "large"), "4:large");
});

test("Vista address is normalised and validated", () => {
  assert.equal(normalizeVistaBaseUrl(" https://v.example.com/WSVistaWebClient/ "), "https://v.example.com/WSVistaWebClient");
  assert.throws(() => normalizeVistaBaseUrl("vista.example.com"), VistaError);
  assert.throws(() => normalizeVistaBaseUrl("ftp://v.example.com"), VistaError);
  assert.throws(() => normalizeVistaBaseUrl("https://u:p@v.example.com"), VistaError);
});

const order = { orderId: 47, customerName: "Navaneeth", seat: "H12", email: "", amountPaise: 26000, lines: [{ itemId: "100", quantity: 2 }] };

test("connection test loads the cinema's items and sends the documented headers", async () => {
  const calls = mockFetch(() => json({ ResponseCode: 0, ConcessionItems: [{ Id: "100", Description: "Popcorn", PriceInCents: 13000 }] }));
  assert.deepEqual(await testVistaConnection({ ...conn, tenantId: "tenant-x" }), { cinemaName: "Cinema 0001", itemCount: 1 });
  assert.equal(calls[0].url, conn.baseUrl + "/RESTData.svc/concession-items?cinemaId=0001");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.connectApiToken, "tok-123");
  assert.equal(headers.tenantId, "tenant-x");
});

test("connection test explains an empty cinema and a rejected token", async () => {
  mockFetch(() => json({ ResponseCode: 0, ConcessionItems: [] }));
  await assert.rejects(testVistaConnection(conn), /no food & drink items for cinema ID "0001"/);
  mockFetch(() => json({}, 401));
  await assert.rejects(testVistaConnection(conn), /rejected the API token/);
});

test("item list falls back to POST when GET is not allowed, and includes size alternatives", async () => {
  const calls = mockFetch(({ init }) => init.method === "GET"
    ? json({}, 405)
    : json({ ResponseCode: 0, ConcessionItems: [{ Id: "200", Description: "Pepsi Small", PriceInCents: 9000, AlternateItems: [{ Id: "201", Description: "Pepsi Large", PriceInCents: 12000 }] }] }));
  assert.deepEqual(await listVistaItems(conn), [
    { id: "201", name: "Pepsi Large", pricePaise: 12000 },
    { id: "200", name: "Pepsi Small", pricePaise: 9000 },
  ]);
  assert.deepEqual(calls.map((c) => c.init.method), ["GET", "POST"]);
});

test("creates an unpaid booking exactly as documented and returns the booking ID", async () => {
  const calls = mockFetch(({ url }) =>
    url.endsWith(VISTA_PATHS.addConcessions)
      ? json({ Result: 0, Order: { TotalValueCents: 26000 } })
      : json({ Result: 0, ExtendedResultCode: 0, VistaBookingId: "WKM5579", VistaBookingNumber: "3735", VistaTransNumber: "0" }),
  );
  assert.deepEqual(await createVistaConcessionBooking(conn, order), { bookingId: "WKM5579", bookingNumber: "3735" });
  const add = JSON.parse(String(calls[0].init.body));
  const complete = JSON.parse(String(calls[1].init.body));
  assert.equal(add.CinemaId, "0001");
  assert.deepEqual(add.Concessions, [{ ItemId: "100", Quantity: 2 }]);
  assert.equal(add.ReturnOrder, true);
  assert.equal(complete.UserSessionId, add.UserSessionId, "same Vista session for both steps");
  assert.equal(complete.PerformPayment, false);
  assert.equal(complete.BookingMode, 1);
  assert.equal(complete.PaymentInfo.PaymentValueCents, 26000);
  assert.match(complete.PaymentInfo.CardNumber, /^X{12}0047$/);
  assert.match(complete.CustomerName, /Seat H12 · Web #47/);
});

test("Vista refusals name the failed items and are safe to retry", async () => {
  mockFetch(() => json({ Result: 4, ExtendedResultCode: 4, ErrorDescription: null, FailedConcessions: [{ ItemId: "100", ErrorCode: 164 }, { ItemId: "101", ErrorCode: 207 }] }));
  await assert.rejects(
    createVistaConcessionBooking(conn, order),
    (error: unknown) => error instanceof VistaError && !error.uncertain
      && /code 4\/4/.test(error.message) && /item 100: sales limit reached/.test(error.message) && /item 101: outside its selling hours/.test(error.message),
  );
});

test("a timeout while adding items is retryable; a timeout while completing is uncertain", async () => {
  const timeout = () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); };
  mockFetch(timeout);
  await assert.rejects(createVistaConcessionBooking(conn, order), (error: unknown) => error instanceof VistaError && !error.uncertain);
  mockFetch(({ url }) => (url.endsWith(VISTA_PATHS.addConcessions) ? json({ Result: 0 }) : timeout()));
  await assert.rejects(createVistaConcessionBooking(conn, order), (error: unknown) => error instanceof VistaError && error.uncertain);
});

test("a reply with no booking ID is treated as uncertain (never silently retried)", async () => {
  mockFetch(() => json({ Result: 0 }));
  await assert.rejects(createVistaConcessionBooking(conn, order), (error: unknown) => error instanceof VistaError && error.uncertain);
});
