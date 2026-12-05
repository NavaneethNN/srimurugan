"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AdminNav from "@/components/AdminNav";
import { formatPrice } from "@/lib/foodMenu";

// Admin › Vista POS: connect the website to Vista, link menu items to Vista items, switch the
// integration on/off, and fix orders that could not be sent.

type Settings = {
  enabled: boolean;
  baseUrl: string;
  cinemaId: string;
  cinemaName: string;
  tenantId: string;
  tokenHint: string;
  hasToken: boolean;
  bookingEmail: string;
  itemMap: Record<string, string>;
  connectedAt: string | null;
  lastTest: { ok: boolean; message: string; at: string } | null;
};

type Product = {
  id: number;
  name: string;
  category: string;
  isAvailable: boolean;
  variants: { id: string; name: string; pricePaise: number | null }[];
};

type Problem = {
  id: number;
  seat: string;
  customerName: string | null;
  status: string;
  vistaStatus: "failed" | "check";
  vistaError: string | null;
  vistaAttempts: number;
  vistaLastAttemptAt: string | null;
};

type VistaItem = { id: string; name: string; pricePaise: number | null };

type LoadResponse = {
  settings: Settings;
  ready: boolean;
  products: Product[];
  problems: Problem[];
  last24h: Record<string, number>;
};

const card = "rounded-lg border border-[#dde3ea] bg-white";
const input = "h-10 w-full rounded-md border border-[#c9d2de] bg-white px-3 text-sm text-[#1a2433] outline-none placeholder:text-[#8a96a8] focus:border-[#1f5fbf] focus:ring-2 focus:ring-[#1f5fbf]/20";
const primaryBtn = "inline-flex h-10 items-center justify-center rounded-md bg-[#1f5fbf] px-4 text-sm font-semibold text-white hover:bg-[#174a96] disabled:opacity-50";
const secondaryBtn = "inline-flex h-10 items-center justify-center rounded-md border border-[#c9d2de] bg-white px-4 text-sm font-semibold text-[#1a2433] hover:bg-[#eef1f5] disabled:opacity-50";

function when(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
}

function ConnectDialog({
  settings,
  onClose,
  onSaved,
}: {
  settings: Settings;
  onClose: () => void;
  onSaved: (data: { settings: Settings; ready: boolean; message: string }) => void;
}) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [cinemaId, setCinemaId] = useState(settings.cinemaId);
  const [tenantId, setTenantId] = useState(settings.tenantId || "");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [bookingEmail, setBookingEmail] = useState(settings.bookingEmail);
  const [busy, setBusy] = useState<"" | "test" | "save">("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function submit(testOnly: boolean) {
    setBusy(testOnly ? "test" : "save");
    setResult(null);
    try {
      const response = await fetch("/api/admin/vista/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl, cinemaId, tenantId, token, bookingEmail, testOnly }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not connect to Vista.");
      if (testOnly) setResult({ ok: true, message: `${data.message} Press Connect to save.` });
      else onSaved({ settings: data.settings, ready: data.ready, message: data.message });
    } catch (error) {
      setResult({ ok: false, message: error instanceof Error ? error.message : "Could not connect to Vista." });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="connect-title">
      <form
        onSubmit={(event) => { event.preventDefault(); void submit(false); }}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-xl bg-white shadow-xl sm:rounded-xl"
      >
        <div className="border-b border-[#dde3ea] px-5 py-4">
          <h2 id="connect-title" className="text-lg font-semibold">Connect to Vista</h2>
          <p className="mt-0.5 text-sm text-[#64748b]">Enter the Vista Connect details from your Vista administrator.</p>
        </div>
        <div className="space-y-4 px-5 py-4">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Vista Connect address</span>
            <input className={input} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://vista.yourcinema.com/WSVistaWebClient" inputMode="url" autoComplete="off" required />
            <span className="mt-1 block text-xs text-[#64748b]">Usually ends in <code>/WSVistaWebClient</code>. It must be reachable from the server this website runs on.</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Cinema ID</span>
            <input className={input} value={cinemaId} onChange={(e) => setCinemaId(e.target.value)} placeholder="e.g. 0001" autoComplete="off" required />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Connect API token</span>
            <div className="relative">
              <input
                className={`${input} pr-16 font-mono`}
                type={showToken ? "text" : "password"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={settings.hasToken ? `Saved (${settings.tokenHint}) – leave blank to keep` : "Paste the API token"}
                autoComplete="new-password"
                required={!settings.hasToken}
              />
              <button type="button" onClick={() => setShowToken(!showToken)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs font-semibold text-[#1f5fbf] hover:bg-[#eef1f5]">
                {showToken ? "Hide" : "Show"}
              </button>
            </div>
            <span className="mt-1 block text-xs text-[#64748b]">Stored encrypted. It is never shown again after saving.</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Tenant ID <span className="font-normal text-[#64748b]">(only if Vista gave you one)</span></span>
            <input className={input} value={tenantId} onChange={(e) => setTenantId(e.target.value)} placeholder="Leave blank for most cinemas" autoComplete="off" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Booking email <span className="font-normal text-[#64748b]">(optional)</span></span>
            <input className={input} type="email" value={bookingEmail} onChange={(e) => setBookingEmail(e.target.value)} placeholder="cafe@yourcinema.com" />
            <span className="mt-1 block text-xs text-[#64748b]">Used on Vista bookings if your Vista setup requires an email. Use the cinema&apos;s own address.</span>
          </label>
          {result && (
            <p role="alert" className={`rounded-md border px-3 py-2 text-sm ${result.ok ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-rose-300 bg-rose-50 text-rose-700"}`}>
              {result.message}
            </p>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 border-t border-[#dde3ea] px-5 py-4 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={!!busy} className={secondaryBtn}>Cancel</button>
          <button type="button" onClick={() => void submit(true)} disabled={!!busy} className={secondaryBtn}>
            {busy === "test" ? "Testing…" : "Test connection"}
          </button>
          <button type="submit" disabled={!!busy} className={primaryBtn}>{busy === "save" ? "Connecting…" : "Connect"}</button>
        </div>
      </form>
    </div>
  );
}

export default function VistaPage() {
  const [data, setData] = useState<LoadResponse | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [map, setMap] = useState<Record<string, string>>({});
  const [mapDirty, setMapDirty] = useState(false);
  const [vistaItems, setVistaItems] = useState<VistaItem[] | null>(null);
  const [itemsError, setItemsError] = useState("");
  const [filter, setFilter] = useState("");
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);
  // Keep unsaved item links when the page reloads its data.
  const mapDirtyRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/vista", { cache: "no-store" });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Unable to load Vista settings.");
      setData(json as LoadResponse);
      setMap((current) => (mapDirtyRef.current ? current : { ...(json as LoadResponse).settings.itemMap }));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load Vista settings.");
    }
  }, []);

  useEffect(() => { mapDirtyRef.current = mapDirty; }, [mapDirty]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const settings = data?.settings;
  const products = useMemo(() => data?.products ?? [], [data]);
  const rows = useMemo(
    () => products.flatMap((product) => product.variants.map((variant) => ({ product, variant, key: `${product.id}:${variant.id}` }))),
    [products],
  );
  const linkedCount = rows.filter((row) => map[row.key]?.trim()).length;
  const unlinkedAvailable = rows.filter((row) => row.product.isAvailable && !map[row.key]?.trim()).length;
  const vistaItemName = useMemo(() => new Map((vistaItems || []).map((item) => [item.id, item])), [vistaItems]);

  const visibleRows = rows.filter((row) => {
    if (onlyUnlinked && map[row.key]?.trim()) return false;
    const term = filter.trim().toLowerCase();
    return !term || `${row.product.name} ${row.variant.name} ${row.product.category} ${map[row.key] || ""}`.toLowerCase().includes(term);
  });

  async function patch(body: Record<string, unknown>, success: string) {
    setError("");
    setNotice("");
    const response = await fetch("/api/admin/vista", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await response.json();
    if (!response.ok) throw new Error(json.error || "Could not save.");
    setData((current) => (current ? { ...current, settings: json.settings, ready: json.ready } : current));
    setNotice(success);
    return json;
  }

  async function toggleEnabled(next: boolean) {
    if (next && unlinkedAvailable > 0 && !window.confirm(
      `${unlinkedAvailable} menu item size(s) are not linked to a Vista item yet. Orders containing them will not reach Vista until linked. Turn on anyway?`,
    )) return;
    setBusy("toggle");
    try {
      await patch({ enabled: next }, next ? "Vista integration is on. New paid orders will be sent to Vista." : "Vista integration is off. New orders will not be sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    } finally {
      setBusy("");
    }
  }

  async function saveMap() {
    setBusy("map");
    try {
      await patch({ itemMap: map }, "Item links saved.");
      setMapDirty(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    } finally {
      setBusy("");
    }
  }

  async function testSaved() {
    setBusy("test");
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/vista/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ testOnly: true }) });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Connection test failed.");
      setNotice(json.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Connection test failed.");
    } finally {
      setBusy("");
      void load();
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect from Vista? New orders will stop going to Vista and the saved API token will be deleted. Item links are kept.")) return;
    setBusy("disconnect");
    try {
      const response = await fetch("/api/admin/vista", { method: "DELETE" });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Could not disconnect.");
      setData((current) => (current ? { ...current, settings: json.settings, ready: false } : current));
      setNotice("Disconnected from Vista.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not disconnect.");
    } finally {
      setBusy("");
    }
  }

  async function loadVistaItems() {
    setBusy("items");
    setItemsError("");
    try {
      const response = await fetch("/api/admin/vista/items", { cache: "no-store" });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Could not load Vista items.");
      setVistaItems(json.items);
      if (!json.items.length) setItemsError("Vista returned no items for this cinema. You can type item IDs by hand.");
    } catch (cause) {
      setItemsError(cause instanceof Error ? cause.message : "Could not load Vista items.");
    } finally {
      setBusy("");
    }
  }

  async function resend(problem: Problem) {
    const confirmNotInVista = problem.vistaStatus === "check";
    if (confirmNotInVista && !window.confirm(
      `Order #${problem.id} may already be in Vista.\n\nSearch Vista for a booking named "Web #${problem.id}". Only continue if it is NOT there, otherwise the order will be booked twice.\n\nSend it again now?`,
    )) return;
    setBusy(`sync-${problem.id}`);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/vista/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: problem.id, confirmNotInVista }) });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Could not send to Vista.");
      setNotice(`Order #${problem.id} sent to Vista${json.bookingId ? ` · Booking ${json.bookingId}` : ""}.`);
    } catch (cause) {
      setError(`Order #${problem.id}: ${cause instanceof Error ? cause.message : "Could not send to Vista."}`);
    } finally {
      setBusy("");
      void load();
    }
  }

  async function retryAllFailed() {
    setBusy("retry-all");
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/vista/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ retryFailed: true }) });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Retry failed.");
      setNotice(`Retried ${json.attempted} order(s): ${json.sent} sent.`);
      if (json.errors?.length) setError(json.errors.join("\n"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Retry failed.");
    } finally {
      setBusy("");
      void load();
    }
  }

  const connected = !!data?.ready;
  const problems = data?.problems ?? [];
  const failedCount = problems.filter((problem) => problem.vistaStatus === "failed").length;
  const stats = data?.last24h || {};

  return (
    <main className="min-h-screen bg-[#eef1f5] text-[#1a2433] lg:pl-60">
      <AdminNav title="Vista POS" />

      <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        <div>
          <h1 className="text-xl font-semibold sm:text-2xl">Vista POS integration</h1>
          <p className="mt-0.5 text-sm text-[#64748b]">Send every paid website order to Vista as a booking. Staff recall the booking ID at Vista POS to bill it, which reduces Vista stock.</p>
        </div>

        {error && <div role="alert" className="whitespace-pre-line rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
        {notice && <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

        {/* Connection */}
        <section className={card} aria-labelledby="connection-title">
          {!data ? (
            <p className="px-5 py-10 text-center text-sm text-[#64748b]">Loading…</p>
          ) : !connected ? (
            <div className="flex flex-col items-start gap-4 px-5 py-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#1f5fbf]/10 text-[#1f5fbf]">
                  <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9 17H7A5 5 0 0 1 7 7h2" /><path d="M15 7h2a5 5 0 1 1 0 10h-2" /><line x1="8" x2="16" y1="12" y2="12" />
                  </svg>
                </span>
                <div>
                  <h2 id="connection-title" className="text-base font-semibold">Not connected</h2>
                  <p className="mt-0.5 max-w-xl text-sm text-[#64748b]">You will need your Vista Connect address, Connect API token and Cinema ID. Ask your Vista administrator or Vista support for these.</p>
                </div>
              </div>
              <button type="button" onClick={() => setDialogOpen(true)} className={`${primaryBtn} h-11 px-5`}>Connect to Vista</button>
            </div>
          ) : (
            <div>
              <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 id="connection-title" className="text-base font-semibold">Connected to Vista</h2>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />Connected
                    </span>
                  </div>
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                    <dt className="text-[#64748b]">Address</dt><dd className="min-w-0 break-all">{settings?.baseUrl}</dd>
                    <dt className="text-[#64748b]">Cinema ID</dt><dd>{settings?.cinemaId}</dd>
                    {settings?.tenantId && (<><dt className="text-[#64748b]">Tenant ID</dt><dd>{settings.tenantId}</dd></>)}
                    <dt className="text-[#64748b]">API token</dt><dd className="font-mono">{settings?.tokenHint}</dd>
                    {settings?.lastTest && (
                      <>
                        <dt className="text-[#64748b]">Last test</dt>
                        <dd className={settings.lastTest.ok ? "text-emerald-700" : "text-rose-700"}>{settings.lastTest.ok ? "Passed" : "Failed"} · {when(settings.lastTest.at)}{!settings.lastTest.ok && ` · ${settings.lastTest.message}`}</dd>
                      </>
                    )}
                  </dl>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button type="button" onClick={() => void testSaved()} disabled={!!busy} className={secondaryBtn}>{busy === "test" ? "Testing…" : "Test connection"}</button>
                  <button type="button" onClick={() => setDialogOpen(true)} disabled={!!busy} className={secondaryBtn}>Edit</button>
                  <button type="button" onClick={() => void disconnect()} disabled={!!busy} className={`${secondaryBtn} text-rose-700 hover:bg-rose-50`}>Disconnect</button>
                </div>
              </div>

              <div className="flex flex-col gap-3 border-t border-[#dde3ea] bg-[#f7f9fc] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold">Send paid orders to Vista</p>
                  <p className="text-sm text-[#64748b]">{settings?.enabled ? "On. Each new paid order is created in Vista automatically." : "Off. Orders stay on this website only."}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!settings?.enabled}
                  aria-label="Send paid orders to Vista"
                  disabled={busy === "toggle"}
                  onClick={() => void toggleEnabled(!settings?.enabled)}
                  className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition disabled:opacity-50 ${settings?.enabled ? "bg-emerald-600" : "bg-[#c9d2de]"}`}
                >
                  <span className={`inline-block h-6 w-6 rounded-full bg-white shadow transition ${settings?.enabled ? "translate-x-7" : "translate-x-1"}`} />
                </button>
              </div>

              {settings?.enabled && (
                <div className="grid grid-cols-3 divide-x divide-[#dde3ea] border-t border-[#dde3ea] text-center">
                  {[
                    { label: "Sent (24 h)", value: stats.sent || 0, tone: "text-emerald-700" },
                    { label: "Need attention", value: (stats.failed || 0) + (stats.check || 0), tone: (stats.failed || 0) + (stats.check || 0) ? "text-rose-700" : "text-[#1a2433]" },
                    { label: "Sending now", value: stats.sending || 0, tone: "text-[#1a2433]" },
                  ].map((stat) => (
                    <div key={stat.label} className="px-2 py-3">
                      <p className={`text-xl font-semibold tabular-nums ${stat.tone}`}>{stat.value}</p>
                      <p className="text-xs text-[#64748b]">{stat.label}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* How it works */}
        <section className={`${card} px-5 py-4`} aria-label="How it works">
          <ol className="grid gap-4 text-sm sm:grid-cols-3">
            {[
              ["Customer pays online", "The order and payment are confirmed on this website as usual."],
              ["Order is created in Vista", "It is sent to Vista as a booking. The Vista booking ID appears on the POS screen and kitchen ticket."],
              ["Staff bill it in Vista POS", "Enter the booking ID in Vista POS and complete it. Vista then reduces stock."],
            ].map(([title, text], index) => (
              <li key={title} className="flex gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1f5fbf] text-sm font-semibold text-white">{index + 1}</span>
                <div><p className="font-semibold">{title}</p><p className="text-[#64748b]">{text}</p></div>
              </li>
            ))}
          </ol>
        </section>

        {/* Problems */}
        {problems.length > 0 && (
          <section className={`${card} border-rose-200`} aria-labelledby="problems-title">
            <div className="flex flex-col gap-2 border-b border-[#dde3ea] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 id="problems-title" className="text-base font-semibold text-rose-700">{problems.length} order{problems.length === 1 ? "" : "s"} not in Vista</h2>
                <p className="text-sm text-[#64748b]">Staff cannot bill these in Vista POS until they are sent.</p>
              </div>
              {failedCount > 0 && (
                <button type="button" onClick={() => void retryAllFailed()} disabled={!!busy} className={secondaryBtn}>{busy === "retry-all" ? "Retrying…" : `Retry all failed (${failedCount})`}</button>
              )}
            </div>
            <ul className="divide-y divide-[#dde3ea]">
              {problems.map((problem) => (
                <li key={problem.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm">
                      <strong>#{problem.id}</strong> · {problem.customerName || "Guest"} · Seat {problem.seat}
                      <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${problem.vistaStatus === "check" ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200" : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"}`}>
                        {problem.vistaStatus === "check" ? "Check Vista first" : "Failed"}
                      </span>
                    </p>
                    <p className="mt-0.5 text-sm text-[#4a5568]">{problem.vistaError}</p>
                    <p className="text-xs text-[#8a96a8]">{problem.vistaAttempts} attempt{problem.vistaAttempts === 1 ? "" : "s"} · last {when(problem.vistaLastAttemptAt)}</p>
                  </div>
                  <button type="button" onClick={() => void resend(problem)} disabled={!!busy || !connected} className={`${secondaryBtn} shrink-0`}>
                    {busy === `sync-${problem.id}` ? "Sending…" : problem.vistaStatus === "check" ? "Not in Vista – send again" : "Retry"}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Item links */}
        {data && (
          <section className={card} aria-labelledby="items-title">
            <div className="flex flex-col gap-3 border-b border-[#dde3ea] px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 id="items-title" className="text-base font-semibold">Link menu items to Vista items</h2>
                <p className="text-sm text-[#64748b]">
                  Each size must match a Vista concession item so the right stock is reduced.{" "}
                  <strong className={linkedCount === rows.length ? "text-emerald-700" : "text-[#1a2433]"}>{linkedCount} of {rows.length} linked.</strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void loadVistaItems()} disabled={!connected || !!busy} className={secondaryBtn}>
                  {busy === "items" ? "Loading…" : vistaItems ? `Vista items loaded (${vistaItems.length})` : "Load items from Vista"}
                </button>
                <button type="button" onClick={() => void saveMap()} disabled={!mapDirty || !!busy} className={primaryBtn}>{busy === "map" ? "Saving…" : "Save links"}</button>
              </div>
            </div>
            {itemsError && <p className="border-b border-[#dde3ea] bg-amber-50 px-5 py-2 text-sm text-amber-800">{itemsError}</p>}
            <div className="flex flex-col gap-2 border-b border-[#dde3ea] px-5 py-3 sm:flex-row sm:items-center">
              <input className={`${input} sm:max-w-xs`} type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a menu item" aria-label="Find a menu item" />
              <label className="flex items-center gap-2 text-sm text-[#4a5568]">
                <input type="checkbox" checked={onlyUnlinked} onChange={(e) => setOnlyUnlinked(e.target.checked)} className="h-4 w-4 accent-[#1f5fbf]" />
                Show only unlinked
              </label>
            </div>
            <datalist id="vista-items">
              {(vistaItems || []).map((item) => <option key={item.id} value={item.id}>{item.name}{item.pricePaise !== null ? ` · ${formatPrice(item.pricePaise)}` : ""}</option>)}
            </datalist>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead className="bg-[#f7f9fc] text-xs font-semibold text-[#64748b]">
                  <tr>
                    <th scope="col" className="px-5 py-2.5">Menu item</th>
                    <th scope="col" className="px-3 py-2.5">Size</th>
                    <th scope="col" className="px-3 py-2.5 text-right">Our price</th>
                    <th scope="col" className="w-[17rem] px-5 py-2.5">Vista item ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#dde3ea]">
                  {visibleRows.map(({ product, variant, key }) => {
                    const value = map[key] || "";
                    const match = value ? vistaItemName.get(value.trim()) : undefined;
                    return (
                      <tr key={key} className={product.isAvailable ? "" : "text-[#8a96a8]"}>
                        <td className="px-5 py-2">
                          <p className="font-semibold">{product.name}</p>
                          <p className="text-xs text-[#64748b]">{product.category}{product.isAvailable ? "" : " · hidden from menu"}</p>
                        </td>
                        <td className="px-3 py-2">{variant.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatPrice(variant.pricePaise)}</td>
                        <td className="px-5 py-2">
                          <input
                            className={`${input} h-9 font-mono ${value ? "" : "border-amber-300 bg-amber-50/40"}`}
                            list="vista-items"
                            value={value}
                            onChange={(e) => { setMap({ ...map, [key]: e.target.value }); setMapDirty(true); }}
                            placeholder="Not linked"
                            aria-label={`Vista item ID for ${product.name} ${variant.name}`}
                          />
                          {match && (
                            <p className="mt-0.5 truncate text-xs text-emerald-700">
                              {match.name}{match.pricePaise !== null ? ` · ${formatPrice(match.pricePaise)}` : ""}
                              {match.pricePaise !== null && variant.pricePaise !== null && match.pricePaise !== variant.pricePaise && <span className="text-amber-700"> · price differs</span>}
                            </p>
                          )}
                          {vistaItems && value && !match && <p className="mt-0.5 text-xs text-amber-700">Not found in Vista&apos;s item list</p>}
                        </td>
                      </tr>
                    );
                  })}
                  {!visibleRows.length && (
                    <tr><td colSpan={4} className="px-5 py-8 text-center text-[#64748b]">No items match.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {mapDirty && (
              <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-[#dde3ea] bg-white px-5 py-3">
                <p className="text-sm text-[#4a5568]">You have unsaved item links.</p>
                <button type="button" onClick={() => void saveMap()} disabled={!!busy} className={primaryBtn}>{busy === "map" ? "Saving…" : "Save links"}</button>
              </div>
            )}
          </section>
        )}
      </div>

      {dialogOpen && settings && (
        <ConnectDialog
          settings={settings}
          onClose={() => setDialogOpen(false)}
          onSaved={({ settings: next, ready, message }) => {
            setData((current) => (current ? { ...current, settings: next, ready } : current));
            setDialogOpen(false);
            setError("");
            setNotice(`${message} Link your menu items below, then switch on "Send paid orders to Vista".`);
          }}
        />
      )}
    </main>
  );
}
