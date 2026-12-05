"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import AdminNav from "@/components/AdminNav";
import { formatPrice } from "@/lib/foodMenu";

// Back-office order history: every paid order with who accepted, delivered or cancelled it,
// how long each step took, the full activity timeline, staff totals and a CSV export.

type LogEntry = {
  action: "placed" | "accepted" | "completed" | "cancelled" | "seat_updated";
  status: string;
  actorType: "customer" | "staff" | "admin" | "system";
  actorName: string;
  timestamp: string;
  note?: string;
};

type HistoryOrder = {
  id: number;
  customerName: string | null;
  seat: string;
  items: { name: string; variantName?: string; quantity: number; unitPricePaise?: number | null }[];
  status: string;
  amountPaise: number | null;
  razorpayPaymentId: string | null;
  paidAt: string | null;
  createdAt: string;
  acceptedBy: string | null;
  acceptedAt: string | null;
  completedBy: string | null;
  completedAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  statusLogs: LogEntry[] | null;
  vistaStatus: "sending" | "sent" | "failed" | "check" | null;
  vistaBookingId: string | null;
  vistaError: string | null;
};

function VistaTag({ order }: { order: HistoryOrder }) {
  if (order.vistaBookingId) return <p className="whitespace-nowrap font-mono text-xs text-[#4a5568]" title="Vista booking ID">V: {order.vistaBookingId}</p>;
  if (order.vistaStatus === "failed" || order.vistaStatus === "check") return <p className="whitespace-nowrap text-xs font-semibold text-rose-700">Not in Vista</p>;
  if (order.vistaStatus === "sending") return <p className="whitespace-nowrap text-xs text-[#8a96a8]">Sending to Vista…</p>;
  return null;
}

type StaffRow = { name: string; accepted: number; delivered: number; cancelled: number };

type HistoryResponse = {
  orders: HistoryOrder[];
  total: number;
  page: number;
  pageSize: number;
  summary: {
    orders: number;
    salesPaise: number;
    cancelledCount: number;
    cancelledPaise: number;
    activeCount: number;
    avgAcceptMinutes: number | null;
    avgDeliverMinutes: number | null;
  };
  staff: StaffRow[];
  staffNames: string[];
};

type Preset = "today" | "yesterday" | "7d" | "30d" | "all" | "custom";

const presets: { value: Preset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "all", label: "All time" },
  { value: "custom", label: "Custom" },
];

const statusOptions = [
  { value: "all", label: "All statuses" },
  { value: "pending", label: "New (not accepted)" },
  { value: "preparing", label: "Preparing" },
  { value: "completed", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
];

const statusStyle: Record<string, { label: string; className: string }> = {
  pending: { label: "New", className: "bg-[#1f5fbf]/10 text-[#1f5fbf] ring-[#1f5fbf]/30" },
  preparing: { label: "Preparing", className: "bg-sky-50 text-sky-700 ring-sky-200" },
  completed: { label: "Delivered", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  cancelled: { label: "Cancelled", className: "bg-rose-50 text-rose-700 ring-rose-200" },
};

const IST = "Asia/Kolkata";

function istDay(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function rangeFor(preset: Preset, customFrom: string, customTo: string) {
  switch (preset) {
    case "today": return { from: istDay(), to: istDay() };
    case "yesterday": return { from: istDay(-1), to: istDay(-1) };
    case "7d": return { from: istDay(-6), to: istDay() };
    case "30d": return { from: istDay(-29), to: istDay() };
    case "custom": return { from: customFrom, to: customTo };
    default: return { from: "", to: "" };
  }
}

function fmtDate(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-IN", { timeZone: IST, day: "2-digit", month: "short", year: "numeric" });
}

function fmtTime(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: true });
}

function fmtDateTime(iso: string | null) {
  if (!iso) return "";
  return `${fmtDate(iso)}, ${fmtTime(iso)}`;
}

function fmtMinutes(minutes: number | null) {
  if (minutes === null || !Number.isFinite(minutes)) return "–";
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${Math.round(minutes % 60)} min`;
}

function minutesBetween(start: string | null, end: string | null) {
  if (!start || !end) return null;
  return Math.max(0, (new Date(end).getTime() - new Date(start).getTime()) / 60_000);
}

function itemCount(order: HistoryOrder) {
  return Array.isArray(order.items) ? order.items.reduce((sum, item) => sum + (item.quantity || 0), 0) : 0;
}

function itemSummary(order: HistoryOrder) {
  if (!Array.isArray(order.items)) return "";
  return order.items.map((item) => `${item.quantity} × ${item.name}${item.variantName && item.variantName !== "Regular" ? ` (${item.variantName})` : ""}`).join(", ");
}

function timelineFor(order: HistoryOrder): LogEntry[] {
  if (Array.isArray(order.statusLogs) && order.statusLogs.length) return order.statusLogs;
  const events: LogEntry[] = [{
    action: "placed", status: "pending", actorType: "customer",
    actorName: order.customerName?.trim() || "Customer",
    timestamp: order.paidAt || order.createdAt, note: `Paid online · Seat ${order.seat}`,
  }];
  if (order.acceptedBy && order.acceptedAt) events.push({ action: "accepted", status: "preparing", actorType: "staff", actorName: order.acceptedBy, timestamp: order.acceptedAt });
  if (order.completedBy && order.completedAt) events.push({ action: "completed", status: "completed", actorType: "staff", actorName: order.completedBy, timestamp: order.completedAt });
  if (order.cancelledBy && order.cancelledAt) events.push({ action: "cancelled", status: "cancelled", actorType: "admin", actorName: order.cancelledBy, timestamp: order.cancelledAt });
  return events;
}

const actionLabel: Record<LogEntry["action"], string> = {
  placed: "Order placed & paid",
  accepted: "Accepted",
  completed: "Delivered",
  cancelled: "Cancelled",
  seat_updated: "Seat changed",
};

const actionDot: Record<LogEntry["action"], string> = {
  placed: "bg-[#64748b]",
  accepted: "bg-sky-600",
  completed: "bg-emerald-600",
  cancelled: "bg-rose-600",
  seat_updated: "bg-amber-500",
};

function StatusPill({ status }: { status: string }) {
  const style = statusStyle[status] || { label: status, className: "bg-[#eef1f5] text-[#4a5568] ring-[#dde3ea]" };
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${style.className}`}>{style.label}</span>;
}

function Person({ name, at, start, empty = "–" }: { name: string | null; at: string | null; start: string | null; empty?: string }) {
  if (!name) return <span className="text-[#8a96a8]">{empty}</span>;
  const minutes = minutesBetween(start, at);
  return (
    <div className="min-w-0">
      <p className="truncate font-semibold text-[#1a2433]">{name}</p>
      <p className="whitespace-nowrap text-xs text-[#64748b]">
        {fmtTime(at)}
        {minutes !== null && <span className="text-[#8a96a8]"> · {fmtMinutes(minutes)}</span>}
      </p>
    </div>
  );
}

function OrderDetail({ order }: { order: HistoryOrder }) {
  const timeline = timelineFor(order);
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#64748b]">Items</h3>
        <ul className="mt-2 divide-y divide-[#dde3ea] rounded-md border border-[#dde3ea] bg-white">
          {(order.items || []).map((item, index) => (
            <li key={index} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="font-semibold">{item.quantity} ×</span> {item.name}
                {item.variantName && <span className="text-[#64748b]"> · {item.variantName}</span>}
              </span>
              {typeof item.unitPricePaise === "number" && (
                <span className="shrink-0 tabular-nums text-[#4a5568]">{formatPrice(item.unitPricePaise * item.quantity)}</span>
              )}
            </li>
          ))}
          <li className="flex items-center justify-between px-3 py-2 text-sm font-semibold">
            <span>Total paid</span>
            <span className="tabular-nums">{formatPrice(order.amountPaise)}</span>
          </li>
        </ul>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-[#64748b]">Customer</dt><dd className="font-medium">{order.customerName || "–"}</dd>
          <dt className="text-[#64748b]">Seat</dt><dd className="font-medium">{order.seat}</dd>
          <dt className="text-[#64748b]">Payment ID</dt><dd className="break-all font-mono text-xs leading-5">{order.razorpayPaymentId || "–"}</dd>
          {(order.vistaStatus || order.vistaBookingId) && (
            <>
              <dt className="text-[#64748b]">Vista</dt>
              <dd className={order.vistaBookingId ? "font-mono text-xs leading-5" : "text-rose-700"}>
                {order.vistaBookingId ? `Booking ${order.vistaBookingId}` : order.vistaStatus === "sending" ? "Sending…" : order.vistaError || "Not sent"}
              </dd>
            </>
          )}
        </dl>
      </div>
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#64748b]">Activity</h3>
        <ol className="mt-2 space-y-0">
          {timeline.map((event, index) => (
            <li key={index} className="relative flex gap-3 pb-4 last:pb-0">
              {index < timeline.length - 1 && <span className="absolute left-[5px] top-4 h-full w-px bg-[#dde3ea]" aria-hidden="true" />}
              <span className={`relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full ring-2 ring-white ${actionDot[event.action] || "bg-[#64748b]"}`} />
              <div className="min-w-0 text-sm">
                <p>
                  <span className="font-semibold">{actionLabel[event.action] || event.action}</span>
                  <span className="text-[#64748b]"> by </span>
                  <span className="font-semibold">{event.actorName || "Unknown"}</span>
                  <span className="ml-1.5 rounded bg-[#eef1f5] px-1.5 py-px text-[0.6875rem] font-semibold uppercase text-[#64748b]">{event.actorType}</span>
                </p>
                <p className="text-xs text-[#64748b]">{fmtDateTime(event.timestamp)}</p>
                {event.note && event.action !== "accepted" && event.action !== "completed" && (
                  <p className="mt-0.5 text-xs text-[#4a5568]">{event.note}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export default function OrderHistoryPage() {
  const [preset, setPreset] = useState<Preset>("all");
  const [customFrom, setCustomFrom] = useState(() => istDay(-6));
  const [customTo, setCustomTo] = useState(() => istDay());
  const [status, setStatus] = useState("all");
  const [staff, setStaff] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const requestId = useRef(0);

  // Debounce typing so the list doesn't reload on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const query = useMemo(() => {
    const { from, to } = rangeFor(preset, customFrom, customTo);
    const params = new URLSearchParams({ status, page: String(page), pageSize: String(pageSize) });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (staff) params.set("staff", staff);
    if (search) params.set("q", search);
    return params;
  }, [preset, customFrom, customTo, status, staff, search, page, pageSize]);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/order-history?${query}`, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Unable to load order history.");
      if (id !== requestId.current) return;
      setData(json as HistoryResponse);
      setError("");
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : "Unable to load order history.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function exportHref() {
    const params = new URLSearchParams(query);
    params.delete("page");
    params.delete("pageSize");
    params.set("pageSize", "50");
    params.set("format", "csv");
    return `/api/admin/order-history?${params}`;
  }

  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setPage(1);
    setExpanded(null);
  };

  const summary = data?.summary;
  const total = data?.total ?? 0;
  const firstRow = total ? (page - 1) * pageSize + 1 : 0;
  const lastRow = Math.min(page * pageSize, total);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const orders = data?.orders ?? [];
  const filtersActive = preset !== "all" || status !== "all" || !!staff || !!search;

  const inputClass = "h-10 rounded-md border border-[#c9d2de] bg-white px-3 text-sm text-[#1a2433] outline-none focus:border-[#1f5fbf] focus:ring-2 focus:ring-[#1f5fbf]/20";

  return (
    <main className="min-h-screen bg-[#eef1f5] text-[#1a2433] lg:pl-60">
      <AdminNav title="Order History" />

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold sm:text-2xl">Order History</h1>
            <p className="mt-0.5 text-sm text-[#64748b]">Every paid order, who accepted and delivered it, and how long it took.</p>
          </div>
          <a
            href={exportHref()}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-[#c9d2de] bg-white px-4 text-sm font-semibold text-[#1a2433] shadow-sm hover:border-[#1f5fbf] hover:text-[#1f5fbf]"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" x2="12" y1="15" y2="3" />
            </svg>
            Export to Excel (CSV)
          </a>
        </div>

        {/* Filters */}
        <section aria-label="Filters" className="mb-5 rounded-lg border border-[#dde3ea] bg-white p-3 sm:p-4">
          <div className="no-scrollbar touch-scroll-x -mx-1 flex gap-1 overflow-x-auto px-1 pb-1" role="group" aria-label="Date range">
            {presets.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={preset === item.value}
                onClick={() => change(setPreset)(item.value)}
                className={`h-9 shrink-0 rounded-md px-3 text-sm font-semibold transition ${
                  preset === item.value ? "bg-[#1f5fbf] text-white" : "text-[#4a5568] hover:bg-[#eef1f5] hover:text-[#1a2433]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))]">
            {preset === "custom" && (
              <div className="flex gap-2 sm:col-span-2 lg:col-span-1">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-xs font-semibold text-[#64748b]">From</span>
                  <input type="date" value={customFrom} max={customTo || undefined} onChange={(e) => change(setCustomFrom)(e.target.value)} className={`${inputClass} w-full`} />
                </label>
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-xs font-semibold text-[#64748b]">To</span>
                  <input type="date" value={customTo} min={customFrom || undefined} onChange={(e) => change(setCustomTo)(e.target.value)} className={`${inputClass} w-full`} />
                </label>
              </div>
            )}
            <label>
              <span className="mb-1 block text-xs font-semibold text-[#64748b]">Status</span>
              <select value={status} onChange={(e) => change(setStatus)(e.target.value)} className={`${inputClass} w-full`}>
                {statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label>
              <span className="mb-1 block text-xs font-semibold text-[#64748b]">Handled by</span>
              <select value={staff} onChange={(e) => change(setStaff)(e.target.value)} className={`${inputClass} w-full`}>
                <option value="">All staff</option>
                {(data?.staffNames || []).map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <label className={preset === "custom" ? "" : "lg:col-span-2"}>
              <span className="mb-1 block text-xs font-semibold text-[#64748b]">Search</span>
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Order #, seat, customer, payment or Vista ID"
                className={`${inputClass} w-full placeholder:text-[#8a96a8]`}
              />
            </label>
          </div>
          {filtersActive && (
            <button
              type="button"
              onClick={() => {
                setPreset("all"); setStatus("all"); setStaff(""); setSearchInput(""); setSearch(""); setPage(1); setExpanded(null);
              }}
              className="mt-3 text-sm font-semibold text-[#1f5fbf] hover:underline"
            >
              Clear all filters
            </button>
          )}
        </section>

        {error && (
          <div role="alert" className="mb-5 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
        )}

        {/* Summary */}
        <section aria-label="Summary" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            { label: "Orders", value: summary ? String(summary.orders) : "–", sub: summary?.activeCount ? `${summary.activeCount} still open` : "In this period" },
            { label: "Sales", value: summary ? formatPrice(summary.salesPaise) : "–", sub: "Excludes cancelled" },
            { label: "Cancelled", value: summary ? String(summary.cancelledCount) : "–", sub: summary?.cancelledPaise ? `${formatPrice(summary.cancelledPaise)} to refund` : "No refunds due", tone: summary?.cancelledCount ? "text-rose-700" : "" },
            { label: "Avg. time to accept", value: summary ? fmtMinutes(summary.avgAcceptMinutes) : "–", sub: "From payment" },
            { label: "Avg. time to deliver", value: summary ? fmtMinutes(summary.avgDeliverMinutes) : "–", sub: "From payment" },
          ].map((tile, index) => (
            <div key={tile.label} className={`rounded-lg border border-[#dde3ea] bg-white px-4 py-3 ${index === 4 ? "col-span-2 lg:col-span-1" : ""}`}>
              <p className="text-xs font-semibold text-[#64748b]">{tile.label}</p>
              <p className={`mt-1 text-xl font-semibold tabular-nums ${tile.tone || "text-[#1a2433]"}`}>{tile.value}</p>
              <p className="mt-0.5 text-xs text-[#8a96a8]">{tile.sub}</p>
            </div>
          ))}
        </section>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
          {/* Orders */}
          <section aria-label="Orders" className="min-w-0 overflow-hidden rounded-lg border border-[#dde3ea] bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-[#dde3ea] px-4 py-3">
              <p className="text-sm text-[#4a5568]">
                {loading && !data ? "Loading…" : total ? <>Showing <strong className="text-[#1a2433]">{firstRow}–{lastRow}</strong> of <strong className="text-[#1a2433]">{total}</strong></> : "No orders"}
              </p>
              {loading && data && <span className="text-xs text-[#8a96a8]">Updating…</span>}
            </div>

            {orders.length === 0 && !loading ? (
              <div className="px-4 py-16 text-center">
                <p className="font-semibold">No orders match these filters</p>
                <p className="mt-1 text-sm text-[#64748b]">Try a wider date range or clear the filters.</p>
              </div>
            ) : (
              <>
                {/* Desktop / tablet table */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[#f7f9fc] text-xs font-semibold text-[#64748b]">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">Order</th>
                        <th scope="col" className="px-3 py-2.5">Customer · Seat</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Amount</th>
                        <th scope="col" className="px-3 py-2.5">Status</th>
                        <th scope="col" className="px-3 py-2.5">Accepted by</th>
                        <th scope="col" className="px-3 py-2.5">Delivered / cancelled by</th>
                        <th scope="col" className="w-10 px-3 py-2.5"><span className="sr-only">Details</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#dde3ea]">
                      {orders.map((order) => {
                        const open = expanded === order.id;
                        const start = order.paidAt || order.createdAt;
                        return (
                          <Fragment key={order.id}>
                            <tr
                              onClick={() => setExpanded(open ? null : order.id)}
                              className={`cursor-pointer align-top transition ${open ? "bg-[#f7f9fc]" : "hover:bg-[#f7f9fc]"}`}
                            >
                              <td className="px-4 py-3">
                                <p className="font-semibold text-[#1f5fbf]">#{order.id}</p>
                                <p className="whitespace-nowrap text-xs text-[#64748b]">{fmtDate(start)}</p>
                                <p className="whitespace-nowrap text-xs text-[#64748b]">{fmtTime(start)}</p>
                                <VistaTag order={order} />
                              </td>
                              <td className="max-w-[16rem] px-3 py-3">
                                <p className="truncate font-semibold">{order.customerName || "Guest"} <span className="font-normal text-[#64748b]">· {order.seat}</span></p>
                                <p className="truncate text-xs text-[#64748b]" title={itemSummary(order)}>{itemSummary(order)}</p>
                              </td>
                              <td className="px-3 py-3 text-right">
                                <p className="font-semibold tabular-nums">{formatPrice(order.amountPaise)}</p>
                                <p className="text-xs text-[#64748b]">{itemCount(order)} {itemCount(order) === 1 ? "item" : "items"}</p>
                              </td>
                              <td className="px-3 py-3"><StatusPill status={order.status} /></td>
                              <td className="max-w-[11rem] px-3 py-3">
                                <Person name={order.acceptedBy} at={order.acceptedAt} start={start} empty={order.status === "pending" ? "Waiting" : order.status === "cancelled" ? "–" : "Not recorded"} />
                              </td>
                              <td className="max-w-[11rem] px-3 py-3">
                                {order.cancelledBy ? (
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold text-rose-700">{order.cancelledBy}</p>
                                    <p className="text-xs text-[#64748b]">Cancelled {fmtTime(order.cancelledAt)}</p>
                                  </div>
                                ) : (
                                  <Person name={order.completedBy} at={order.completedAt} start={start} empty={order.status === "preparing" ? "Being prepared" : order.status === "completed" ? "Not recorded" : "–"} />
                                )}
                              </td>
                              <td className="px-3 py-3 text-[#8a96a8]">
                                <button
                                  type="button"
                                  aria-expanded={open}
                                  aria-label={`${open ? "Hide" : "Show"} details for order ${order.id}`}
                                  onClick={(event) => { event.stopPropagation(); setExpanded(open ? null : order.id); }}
                                  className="rounded p-1 hover:bg-[#eef1f5] hover:text-[#1a2433]"
                                >
                                  <svg className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                                </button>
                              </td>
                            </tr>
                            {open && (
                              <tr className="bg-[#f7f9fc]">
                                <td colSpan={7} className="border-t border-[#dde3ea] px-4 py-4"><OrderDetail order={order} /></td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Phone list */}
                <ul className="divide-y divide-[#dde3ea] md:hidden">
                  {orders.map((order) => {
                    const open = expanded === order.id;
                    const start = order.paidAt || order.createdAt;
                    return (
                      <li key={order.id}>
                        <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : order.id)} className="w-full px-4 py-3 text-left">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-[#1f5fbf]">#{order.id} <span className="font-normal text-[#64748b]">· {fmtDateTime(start)}</span></p>
                              <VistaTag order={order} />
                            </div>
                            <StatusPill status={order.status} />
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-sm">
                            <p className="min-w-0 truncate">{order.customerName || "Guest"} <span className="text-[#64748b]">· Seat {order.seat}</span></p>
                            <p className="shrink-0 font-semibold tabular-nums">{formatPrice(order.amountPaise)}</p>
                          </div>
                          <p className="mt-1 text-xs text-[#4a5568]">
                            Accepted: <strong className="text-[#1a2433]">{order.acceptedBy || (order.status === "pending" ? "Waiting" : "Not recorded")}</strong>
                            {order.cancelledBy
                              ? <> · Cancelled: <strong className="text-rose-700">{order.cancelledBy}</strong></>
                              : <> · Delivered: <strong className="text-[#1a2433]">{order.completedBy || "–"}</strong></>}
                          </p>
                        </button>
                        {open && <div className="border-t border-[#dde3ea] bg-[#f7f9fc] px-4 py-4"><OrderDetail order={order} /></div>}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            {total > 0 && (
              <div className="flex flex-col gap-3 border-t border-[#dde3ea] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <label className="flex items-center gap-2 text-sm text-[#4a5568]">
                  Rows per page
                  <select value={pageSize} onChange={(e) => change(setPageSize)(Number(e.target.value))} className="h-9 rounded-md border border-[#c9d2de] bg-white px-2 text-sm">
                    {[25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                  </select>
                </label>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={page <= 1 || loading} onClick={() => { setPage(page - 1); setExpanded(null); }} className="h-9 rounded-md border border-[#c9d2de] bg-white px-3 text-sm font-semibold hover:bg-[#eef1f5] disabled:opacity-40">Previous</button>
                  <span className="text-sm text-[#4a5568]">Page {page} of {pageCount}</span>
                  <button type="button" disabled={page >= pageCount || loading} onClick={() => { setPage(page + 1); setExpanded(null); }} className="h-9 rounded-md border border-[#c9d2de] bg-white px-3 text-sm font-semibold hover:bg-[#eef1f5] disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
          </section>

          {/* Staff activity */}
          <aside aria-label="Staff activity" className="h-fit rounded-lg border border-[#dde3ea] bg-white">
            <div className="border-b border-[#dde3ea] px-4 py-3">
              <h2 className="text-sm font-semibold">Staff activity</h2>
              <p className="text-xs text-[#64748b]">For the filters above. Click a name to see only their orders.</p>
            </div>
            {data?.staff.length ? (
              <table className="w-full table-fixed text-sm">
                <thead className="text-xs text-[#64748b]">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-left font-semibold">Staff</th>
                    <th scope="col" className="w-[4.5rem] px-2 py-2 text-right font-semibold">Accepted</th>
                    <th scope="col" className="w-[5.25rem] px-4 py-2 text-right font-semibold">Delivered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#dde3ea]">
                  {data.staff.map((row) => (
                    <tr key={row.name} className={staff === row.name ? "bg-[#1f5fbf]/5" : ""}>
                      <td className="px-4 py-2">
                        <button type="button" onClick={() => change(setStaff)(staff === row.name ? "" : row.name)} className="block w-full truncate text-left font-semibold text-[#1f5fbf] hover:underline">
                          {row.name}
                        </button>
                        {row.cancelled > 0 && <span className="text-xs text-rose-700">{row.cancelled} cancelled</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{row.accepted}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.delivered}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-4 py-6 text-sm text-[#64748b]">No staff activity in this period.</p>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}
