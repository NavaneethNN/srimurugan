"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AdminNav from "@/components/AdminNav";
import { formatPrice } from "@/lib/foodMenu";
import KitchenOrderTicketModal, { type KotOrder } from "@/components/KitchenOrderTicket";
import { KotPrintArea } from "@/components/KotPaper";
import PrinterSetup from "@/components/PrinterSetup";
import { useKotPrinter } from "@/components/useKotPrinter";
import OrderingSwitch from "@/components/OrderingSwitch";
import type { OrderingStatus } from "@/lib/cafeOrdering";
import type { StationItem } from "@/lib/kitchenStations";
import type { KotPrints } from "@/lib/schema";

type Filter = "active" | "pending" | "preparing" | "completed" | "cancelled" | "all";

export type OrderStatusLog = {
  action: "placed" | "accepted" | "completed" | "cancelled" | "seat_updated" | "refunded" | "note";
  status: string;
  actorType: "customer" | "staff" | "admin" | "system";
  actorName: string;
  actorId?: number;
  timestamp: string;
  note?: string;
};

type Order = {
  id: number;
  customerName: string | null;
  seat: string;
  items: StationItem[];
  status: string;
  amountPaise: number | null;
  razorpayPaymentId: string | null;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  statusLogs?: OrderStatusLog[] | null;
  vistaStatus?: "sending" | "sent" | "failed" | "check" | null;
  vistaBookingId?: string | null;
  kotPrints?: KotPrints | null;
  refundStatus?: "pending" | "refunded" | "failed" | null;
  razorpayRefundId?: string | null;
  refundedAt?: string | null;
  refundError?: string | null;
  createdAt: string;
};

const filterTabs: { value: Filter; label: string; dotColor: string }[] = [
  { value: "active", label: "Active Queue", dotColor: "bg-[#1f5fbf]" },
  { value: "pending", label: "New", dotColor: "bg-[#1f5fbf]" },
  { value: "preparing", label: "Preparing", dotColor: "bg-sky-500" },
  { value: "completed", label: "Completed", dotColor: "bg-emerald-600" },
  { value: "cancelled", label: "Cancelled", dotColor: "bg-rose-500" },
  { value: "all", label: "All Orders", dotColor: "bg-[#94a3b8]" },
];

function formatOrderTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    return date.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return "";
  }
}

function formatElapsed(isoString: string): string {
  try {
    const diffSec = Math.floor((Date.now() - new Date(isoString).getTime()) / 1000);
    if (diffSec < 60) return "Just now";
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    return `${hours}h ${mins % 60}m ago`;
  } catch {
    return "";
  }
}

function getOrderTimeline(order: Order): OrderStatusLog[] {
  if (Array.isArray(order.statusLogs) && order.statusLogs.length > 0) {
    return order.statusLogs;
  }
  const events: OrderStatusLog[] = [
    {
      action: "placed",
      status: "pending",
      actorType: "customer",
      actorName: order.customerName?.trim() || "Customer",
      timestamp: order.createdAt,
      note: `Order placed online · Delivering to ${order.seat}`,
    },
  ];

  if (order.acceptedBy && order.acceptedAt) {
    events.push({
      action: "accepted",
      status: "preparing",
      actorType: "staff",
      actorName: order.acceptedBy,
      timestamp: order.acceptedAt,
      note: `Accepted & prep started by ${order.acceptedBy}`,
    });
  }

  if (order.completedBy && order.completedAt) {
    events.push({
      action: "completed",
      status: "completed",
      actorType: "staff",
      actorName: order.completedBy,
      timestamp: order.completedAt,
      note: `Fulfilled & delivered by ${order.completedBy}`,
    });
  }

  if (order.cancelledBy && order.cancelledAt) {
    events.push({
      action: "cancelled",
      status: "cancelled",
      actorType: "staff",
      actorName: order.cancelledBy,
      timestamp: order.cancelledAt,
      note: `Cancelled by ${order.cancelledBy}`,
    });
  }

  return events;
}

export default function FoodOrdersPage() {
  const [filter, setFilter] = useState<Filter>("active");
  const [search, setSearch] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [printOrder, setPrintOrder] = useState<KotOrder | null>(null);
  const [showPrinterSetup, setShowPrinterSetup] = useState(false);
  const printer = useKotPrinter({ stationsUrl: "/api/admin/food-menu/stations" });
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [ordering, setOrdering] = useState<OrderingStatus | null>(null);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [browsingHistory, setBrowsingHistory] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [expandedLogs, setExpandedLogs] = useState<Record<number, boolean>>({});
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);

  const toggleLogs = (id: number) => {
    setExpandedLogs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const requestId = useRef(0);
  const loadingMoreRef = useRef(false);
  const browsingHistoryRef = useRef(false);
  const lastPage = useRef<{ url: string; etag: string } | null>(null);

  const loadOrders = useCallback(async (cursor: number | null = null) => {
    const id = ++requestId.current;
    if (cursor !== null) {
      loadingMoreRef.current = true;
      browsingHistoryRef.current = true;
      setBrowsingHistory(true);
      setLoadingMore(true);
    } else {
      setIsRefreshing(true);
    }

    try {
      const params = new URLSearchParams({ status: filter });
      if (cursor !== null) params.set("cursor", String(cursor));
      const url = `/api/admin/food-orders?${params}`;
      // A refresh of the first page sends the last ETag; 304 means nothing changed.
      const etag = cursor === null && lastPage.current?.url === url ? lastPage.current.etag : null;
      const response = await fetch(url, { cache: "no-store", headers: etag ? { "If-None-Match": etag } : {} });
      if (response.status === 304) {
        if (id === requestId.current) {
          setUpdatedAt(new Date());
          setError("");
        }
        return;
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load orders.");
      if (id !== requestId.current) return;
      if (cursor === null) {
        const nextEtag = response.headers.get("ETag");
        lastPage.current = nextEtag ? { url, etag: nextEtag } : null;
      }

      setOrders((current) => {
        if (cursor === null) return data.orders;
        const seen = new Set(current.map((saved) => saved.id));
        return [...current, ...(data.orders as Order[]).filter((order) => !seen.has(order.id))];
      });
      setCounts(data.counts || {});
      if (data.ordering) setOrdering(data.ordering);
      setNextCursor(data.nextCursor);
      setUpdatedAt(new Date());
      setError("");
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : "Unable to load orders.");
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
        setIsRefreshing(false);
        loadingMoreRef.current = false;
      }
    }
  }, [filter]);

  useEffect(() => {
    const initial = window.setTimeout(() => void loadOrders(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !loadingMoreRef.current && !browsingHistoryRef.current) {
        void loadOrders();
      }
    }, 10_000);
    const onVisible = () => {
      if (document.visibilityState === "visible" && !browsingHistoryRef.current) void loadOrders();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      requestId.current += 1;
    };
  }, [loadOrders]);

  const visibleOrders = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term
      ? orders.filter(
          (order) =>
            String(order.id).includes(term) ||
            order.seat.toLowerCase().includes(term) ||
            order.customerName?.toLowerCase().includes(term) ||
            order.items?.some((i) => i.name.toLowerCase().includes(term))
        )
      : orders;
  }, [orders, search]);

  async function updateStatus(order: Order, status: "preparing" | "completed" | "cancelled", refund?: boolean) {
    if (status === "cancelled" && order.status === "completed") {
      setError(`Order #${order.id} has already been delivered and cannot be cancelled.`);
      return;
    }
    setCancelTarget(null);
    setSavingId(order.id);
    setError("");
    try {
      const response = await fetch(`/api/admin/food-orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(refund === undefined ? { status } : { status, refund }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update order.");
      if (data.refundError) setError(`Order #${order.id}: ${data.refundError}`);
      setOrders((current) => current.map((item) => (item.id === order.id ? data.order : item)));
      browsingHistoryRef.current = false;
      setBrowsingHistory(false);
      await loadOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update order.");
    } finally {
      setSavingId(null);
    }
  }

  async function refundOrder(order: Order) {
    setSavingId(order.id);
    setError("");
    try {
      const response = await fetch(`/api/admin/food-orders/${order.id}/refund`, { method: "POST" });
      const data = await response.json();
      if (data.order) setOrders((current) => current.map((item) => (item.id === order.id ? data.order : item)));
      if (!response.ok) throw new Error(data.error || "The refund failed.");
    } catch (cause) {
      setError(`Order #${order.id}: ${cause instanceof Error ? cause.message : "The refund failed."}`);
    } finally {
      setSavingId(null);
    }
  }

  function chooseFilter(next: Filter) {
    if (next === filter) return;
    loadingMoreRef.current = false;
    browsingHistoryRef.current = false;
    setBrowsingHistory(false);
    setLoadingMore(false);
    setFilter(next);
    setSearch("");
    setOrders([]);
    setNextCursor(null);
    setLoading(true);
  }

  const activeCount = (counts.pending || 0) + (counts.preparing || 0);

  function getCountForFilter(val: Filter): number {
    if (val === "active") return activeCount;
    if (val === "all") return Object.values(counts).reduce((s, c) => s + c, 0);
    return counts[val] || 0;
  }

  return (
    <main className="min-h-screen bg-[#eef1f5] text-[#1a2433] lg:pl-60">
      <AdminNav title="Food Orders" />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Page Top Header */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-semibold text-[#1a2433] sm:text-2xl">
                Food &amp; Beverage Delivery
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1f5fbf]/40 bg-[#1f5fbf]/10 px-3 py-1 text-xs font-bold text-[#1f5fbf]">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#1f5fbf] opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#1f5fbf]" />
                </span>
                {activeCount} Active in Queue
              </span>
            </div>
            <p className="mt-0.5 text-sm text-[#64748b]">
              Direct-to-seat hot food &amp; snack delivery monitoring
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <OrderingSwitch status={ordering} endpoint="/api/admin/cafe-ordering" onChange={setOrdering} />
            {updatedAt && (
              <span className="text-xs font-medium text-[#4a5568]">
                Updated {updatedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                browsingHistoryRef.current = false;
                setBrowsingHistory(false);
                void loadOrders();
              }}
              disabled={isRefreshing}
              className="inline-flex items-center gap-2 rounded-md border border-[#c9d2de] bg-white px-3.5 py-2 text-xs font-semibold text-[#1a2433] shadow-sm transition hover:border-[#1f5fbf]/60 hover:bg-[#f7f9fc] disabled:opacity-50"
            >
              <svg
                className={`h-3.5 w-3.5 text-[#1f5fbf] ${isRefreshing ? "animate-spin" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
                <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                <path d="M16 21h5v-5" />
              </svg>
              <span>{isRefreshing ? "Syncing..." : "Refresh Queue"}</span>
            </button>
          </div>
        </div>

        {/* Informational banner if browsing older history */}
        {browsingHistory && (
          <div className="mb-5 flex items-center justify-between rounded-md border border-sky-500/40 bg-sky-50 px-4 py-3 text-xs text-sky-700">
            <div className="flex items-center gap-2">
              <svg className="h-4 w-4 shrink-0 text-sky-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span>Auto-refresh is paused while you inspect past orders.</span>
            </div>
            <button
              type="button"
              onClick={() => {
                browsingHistoryRef.current = false;
                setBrowsingHistory(false);
                void loadOrders();
              }}
              className="font-semibold underline hover:text-[#1a2433]"
            >
              Resume Live Mode
            </button>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div role="alert" className="mb-6 flex items-start gap-3 rounded-lg border border-rose-500/40 bg-rose-50 p-4 text-sm text-rose-700">
            <svg className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <div className="flex-1">{error}</div>
          </div>
        )}

        {/* Filter Tabs & Search Bar */}
        <div className="mb-6 flex flex-col gap-4 rounded-lg border border-[#dde3ea] bg-white p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
          {/* Scrollable Filters */}
          <div className="no-scrollbar touch-scroll-x flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0" aria-label="Order status filter">
            {filterTabs.map((item) => {
              const count = getCountForFilter(item.value);
              const isSelected = filter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => chooseFilter(item.value)}
                  aria-pressed={isSelected}
                  className={`group relative flex shrink-0 items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold transition ${
                    isSelected
                      ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white font-bold shadow-sm"
                      : "border border-[#c9d2de] bg-[#f7f9fc] text-[#4a5568] hover:border-[#1f5fbf]/40 hover:text-[#1a2433]"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-[#eef1f5]" : item.dotColor}`} />
                  <span>{item.label}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${
                      isSelected
                        ? "bg-white/20 text-white"
                        : "bg-white text-[#4a5568] group-hover:text-[#1a2433]"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search Box */}
          <div className="relative shrink-0 sm:w-72">
            <svg
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#1f5fbf]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <label className="sr-only" htmlFor="order-search">Search orders</label>
            <input
              id="order-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search seat, #id, or guest..."
              className="h-10 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] pl-10 pr-9 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#4a5568] hover:text-[#1a2433]"
                aria-label="Clear search"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Content Section */}
        {loading && orders.length === 0 ? (
          <div className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-[#dde3ea] bg-white p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#1f5fbf]/30 bg-[#1f5fbf]/10 text-[#1f5fbf]">
              <svg className="h-6 w-6 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              </svg>
            </div>
            <p className="mt-4 text-sm font-semibold text-[#1a2433]">Loading orders queue...</p>
            <p className="mt-1 text-xs text-[#4a5568]">Connecting to Sri Murugan Cinema order stream</p>
          </div>
        ) : visibleOrders.length ? (
          <div className="grid gap-4">
            {visibleOrders.map((order) => {
              const isPending = order.status === "pending";
              const isPreparing = order.status === "preparing";
              const isCompleted = order.status === "completed";
              const timeline = getOrderTimeline(order);

              return (
                <article
                  key={order.id}
                  className={`group relative overflow-hidden rounded-lg border bg-white p-5 shadow-sm transition duration-200 hover:border-[#1f5fbf]/50 ${
                    isPending
                      ? "border-[#1f5fbf]/60 ring-1 ring-[#1f5fbf]/30"
                      : isPreparing
                      ? "border-sky-500/50"
                      : isCompleted
                      ? "border-emerald-500/30"
                      : "border-[#dde3ea] opacity-75"
                  }`}
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    {/* Left: Seat info & Metadata */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        {/* Order ID */}
                        <span className="font-mono text-sm font-bold text-[#1f5fbf]">
                          #{order.id}
                        </span>

                        {/* Status Badge */}
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold ${
                            isPending
                              ? "bg-[#1f5fbf]/15 text-[#1f5fbf] border border-[#1f5fbf]/40"
                              : isPreparing
                              ? "bg-sky-500/15 text-sky-700 border border-sky-500/40"
                              : isCompleted
                              ? "bg-emerald-500/15 text-emerald-700 border border-emerald-500/40"
                              : "bg-rose-500/15 text-rose-700 border border-rose-500/40"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isPending
                                ? "bg-[#1f5fbf] animate-pulse"
                                : isPreparing
                                ? "bg-sky-500 animate-pulse"
                                : isCompleted
                                ? "bg-emerald-600"
                                : "bg-rose-500"
                            }`}
                          />
                          {isPending ? "New Order" : order.status}
                        </span>

                        {/* Relative Elapsed Timer */}
                        <span className="text-xs text-[#4a5568] font-medium">
                          • {formatElapsed(order.createdAt)} ({formatOrderTime(order.createdAt)})
                        </span>
                      </div>

                      {/* Primary Destination: Seat Highlight */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-2 rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 px-3 py-1.5 shadow-sm">
                          <svg
                            className="h-4 w-4 shrink-0 text-[#1f5fbf]"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3" />
                            <path d="M3 11v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v2H7v-2a2 2 0 0 0-4 0Z" />
                            <path d="M5 18v2" />
                            <path d="M19 18v2" />
                          </svg>
                          <span className="text-sm font-bold text-[#1f5fbf]">
                            {order.seat}
                          </span>
                        </div>

                        <span className="text-xs text-[#4a5568]">
                          Guest:{" "}
                          <strong className="text-[#1a2433]">
                            {order.customerName?.trim() || "Guest Customer"}
                          </strong>
                        </span>
                      </div>

                      {/* Staff Handling Status Badge */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {order.acceptedBy ? (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs text-sky-700">
                            <svg className="h-3.5 w-3.5 text-sky-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                              <circle cx="12" cy="7" r="4" />
                            </svg>
                            <span>
                              Accepted by: <strong className="font-bold text-[#1a2433]">{order.acceptedBy}</strong>
                            </span>
                            {order.acceptedAt && (
                              <span className="text-sky-700">• {formatOrderTime(order.acceptedAt)}</span>
                            )}
                          </span>
                        ) : isPending ? (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#1f5fbf]/30 bg-[#1f5fbf]/10 px-2.5 py-1 text-xs text-[#1f5fbf]">
                            <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="12" cy="12" r="10" />
                              <polyline points="12 6 12 12 16 14" />
                            </svg>
                            <span>Awaiting staff acceptance</span>
                          </span>
                        ) : null}

                        {order.completedBy && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-700">
                            <svg className="h-3.5 w-3.5 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                              <polyline points="22 4 12 14.01 9 11.01" />
                            </svg>
                            <span>
                              Delivered by: <strong className="font-bold text-[#1a2433]">{order.completedBy}</strong>
                            </span>
                            {order.completedAt && (
                              <span className="text-emerald-700">• {formatOrderTime(order.completedAt)}</span>
                            )}
                          </span>
                        )}

                        {order.cancelledBy && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-700">
                            <svg className="h-3.5 w-3.5 text-rose-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="12" cy="12" r="10" />
                              <line x1="15" y1="9" x2="9" y2="15" />
                              <line x1="9" y1="9" x2="15" y2="15" />
                            </svg>
                            <span>
                              Cancelled by: <strong className="font-bold text-[#1a2433]">{order.cancelledBy}</strong>
                            </span>
                            {order.cancelledAt && (
                              <span className="text-rose-700">• {formatOrderTime(order.cancelledAt)}</span>
                            )}
                          </span>
                        )}

                        {order.status === "cancelled" && (
                          order.refundStatus === "refunded" ? (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-700">
                              <span>Refunded {formatPrice(order.amountPaise)}</span>
                              {order.razorpayRefundId && <code className="font-mono">{order.razorpayRefundId}</code>}
                            </span>
                          ) : order.refundStatus === "pending" ? (
                            <span className="inline-flex items-center rounded-lg border border-[#c9d2de] bg-[#f7f9fc] px-2.5 py-1 text-xs text-[#4a5568]">
                              Refund in progress…
                            </span>
                          ) : (
                            <span className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/60 bg-amber-50 px-2.5 py-1 text-xs text-amber-900">
                              <span>{order.refundStatus === "failed" ? `Refund failed: ${order.refundError || "unknown error"}` : "Not refunded"}</span>
                              <button
                                type="button"
                                disabled={savingId === order.id}
                                onClick={() => void refundOrder(order)}
                                className="rounded border border-amber-400 bg-white px-2 py-0.5 font-bold hover:bg-amber-100 disabled:opacity-50"
                              >
                                {savingId === order.id ? "Refunding…" : order.refundStatus === "failed" ? "Retry refund" : `Refund ${formatPrice(order.amountPaise)}`}
                              </button>
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    {/* Right: Payment & Action Buttons */}
                    <div className="flex flex-col sm:flex-row sm:items-center lg:items-end justify-between sm:justify-start gap-3 w-full lg:w-auto">
                      {/* Price Pill */}
                      <div className="flex sm:block items-center justify-between w-full sm:w-auto rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-1.5 sm:text-right">
                        <p className="text-sm font-medium text-[#1a2433]">Total Paid</p>
                        <p className="text-base font-extrabold text-[#1f5fbf]">
                          {formatPrice(order.amountPaise)}
                        </p>
                      </div>

                      {/* Interactive Actions */}
                      <div className="flex flex-wrap items-center gap-2">
                        {isPending && (
                          <button
                            type="button"
                            disabled={savingId === order.id}
                            onClick={() => void updateStatus(order, "preparing")}
                            className="inline-flex items-center gap-2 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition active:scale-95 disabled:opacity-50"
                          >
                            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <circle cx="12" cy="12" r="10" />
                              <polyline points="12 6 12 12 16 14" />
                            </svg>
                            <span>{savingId === order.id ? "Saving..." : "Start Prep"}</span>
                          </button>
                        )}

                        {isPreparing && (
                          <button
                            type="button"
                            disabled={savingId === order.id}
                            onClick={() => void updateStatus(order, "completed")}
                            className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-500 active:scale-95 disabled:opacity-50"
                          >
                            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            <span>{savingId === order.id ? "Saving..." : "Mark Delivered"}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setPrintOrder(order)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-2 text-xs font-semibold text-[#1a2433] hover:border-[#1f5fbf] hover:text-[#1f5fbf] transition"
                        >
                          <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <polyline points="6 9 6 2 18 2 18 9" />
                            <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                            <rect x="6" y="14" width="12" height="8" />
                          </svg>
                          <span>Print KOT</span>
                        </button>

                        {(isPending || order.status === "preparing") && (
                          <button
                            type="button"
                            disabled={savingId === order.id}
                            onClick={() => setCancelTarget(order)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <line x1="18" y1="6" x2="6" y2="18" />
                              <line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                            <span>Cancel</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Items Ordered List */}
                  <div className="mt-4 border-t border-[#dde3ea] pt-3">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#4a5568]">
                      Food &amp; Beverage Items ({order.items?.reduce((s, i) => s + i.quantity, 0) || 0})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {Array.isArray(order.items) &&
                        order.items.map((item, index) => (
                          <div
                            key={`${item.name}-${index}`}
                            className="inline-flex items-center gap-2 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-1.5 text-xs"
                          >
                            <span className="flex h-5 w-5 items-center justify-center rounded-lg bg-[#1f5fbf]/20 font-bold text-[#1f5fbf]">
                              {item.quantity}×
                            </span>
                            <span className="font-semibold text-[#1a2433]">
                              {item.name}
                            </span>
                            {item.variantName && (
                              <span className="rounded-md border border-[#c9d2de] bg-white px-1.5 py-0.5 text-xs text-[#4a5568]">
                                {item.variantName}
                              </span>
                            )}
                          </div>
                        ))}
                    </div>
                  </div>

                  {/* Footer metadata & Action Logs toggle */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#dde3ea] pt-3 text-xs text-[#4a5568]">
                    <div className="flex flex-wrap items-center gap-3">
                      {order.razorpayPaymentId && (
                        <div className="flex items-center gap-1.5">
                          <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <rect x="1" y="4" width="22" height="16" rx="2" ry="2" />
                            <line x1="1" y1="10" x2="23" y2="10" />
                          </svg>
                          <span>Payment ID:</span>
                          <code className="rounded bg-[#eef1f5] px-1.5 py-0.5 font-mono text-xs text-[#1f5fbf]">
                            {order.razorpayPaymentId}
                          </code>
                        </div>
                      )}
                      {order.vistaBookingId ? (
                        <div className="flex items-center gap-1.5">
                          <span>Vista booking:</span>
                          <code className="rounded bg-[#1a2433] px-1.5 py-0.5 font-mono text-xs font-semibold text-white">{order.vistaBookingId}</code>
                        </div>
                      ) : order.vistaStatus === "failed" || order.vistaStatus === "check" ? (
                        <a href="/admin/vista" className="font-semibold text-rose-700 underline">Not in Vista – fix</a>
                      ) : order.vistaStatus === "sending" ? (
                        <span>Sending to Vista…</span>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleLogs(order.id)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1a2433] transition hover:border-[#1f5fbf]/60 hover:bg-[#e8edf3]"
                    >
                      <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="10" />
                        <polyline points="12 6 12 12 16 14" />
                      </svg>
                      <span>
                        {expandedLogs[order.id]
                          ? "Hide Order Activity Logs"
                          : `Order Logs & Staff Timeline (${timeline.length})`}
                      </span>
                      <svg
                        className={`h-3 w-3 text-[#4a5568] transition-transform ${
                          expandedLogs[order.id] ? "rotate-180" : ""
                        }`}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                  </div>

                  {/* Expandable Order Logs Timeline */}
                  {expandedLogs[order.id] && (
                    <div className="mt-3 rounded-lg border border-[#c9d2de] bg-[#f7f9fc] p-4 sm:p-5">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#dde3ea] pb-3">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-[#1f5fbf]">
                            Order Audit Log &amp; Staff Handling History
                          </span>
                          <span className="rounded-full bg-[#f7f9fc] px-2 py-0.5 text-xs font-mono text-[#4a5568] border border-[#c9d2de]">
                            #{order.id}
                          </span>
                        </div>
                        <span className="text-xs text-[#4a5568]">
                          {timeline.length} {timeline.length === 1 ? "event recorded" : "events recorded"}
                        </span>
                      </div>

                      <div className="relative space-y-4 pl-6 before:absolute before:bottom-2 before:left-2 before:top-2 before:w-0.5 before:bg-[#dde3ea]">
                        {timeline.map((event, idx) => {
                          const isPlaced = event.action === "placed";
                          const isAccepted = event.action === "accepted";
                          const isCompletedEvent = event.action === "completed";
                          const isCancelledEvent = event.action === "cancelled";
                          const isSeatUpdated = event.action === "seat_updated";
                          const isRefund = event.action === "refunded";
                          const isNote = event.action === "note";

                          return (
                            <div key={idx} className="relative text-xs">
                              {/* Timeline indicator node */}
                              <div
                                className={`absolute -left-6 top-0.5 flex h-4 w-4 -translate-x-1/2 items-center justify-center rounded-full border ${
                                  isAccepted
                                    ? "border-sky-500 bg-sky-50 text-sky-700"
                                    : isCompletedEvent
                                    ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                                    : isCancelledEvent
                                    ? "border-rose-500 bg-rose-50 text-rose-700"
                                    : isSeatUpdated
                                    ? "border-amber-500 bg-amber-50 text-amber-700"
                                    : "border-[#1f5fbf] bg-[#f7f9fc] text-[#1f5fbf]"
                                }`}
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                              </div>

                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`font-bold ${
                                      isAccepted
                                        ? "text-sky-700"
                                        : isCompletedEvent
                                        ? "text-emerald-700"
                                        : isCancelledEvent
                                        ? "text-rose-700"
                                        : isSeatUpdated
                                        ? "text-amber-700"
                                        : "text-[#1f5fbf]"
                                    }`}
                                  >
                                    {isPlaced
                                      ? "Order Placed & Confirmed"
                                      : isAccepted
                                      ? "Accepted & Prep Started"
                                      : isCompletedEvent
                                      ? "Delivered & Fulfilled"
                                      : isCancelledEvent
                                      ? "Order Cancelled"
                                      : isRefund
                                      ? "Refund Issued"
                                      : isNote
                                      ? "Note"
                                      : "Seat Location Updated"}
                                  </span>

                                  {/* Prominent Staff Attribution Pill */}
                                  {(isAccepted || isCompletedEvent || isCancelledEvent) && (
                                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 text-xs text-sky-700">
                                      <svg className="h-3 w-3 text-sky-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                        <circle cx="12" cy="7" r="4" />
                                      </svg>
                                      <span>
                                        Staff Member: <strong className="font-bold text-[#1a2433] text-xs">{event.actorName || (isAccepted ? order.acceptedBy : isCompletedEvent ? order.completedBy : order.cancelledBy) || "Staff"}</strong>
                                      </span>
                                      <span className="text-xs text-sky-700 uppercase">({event.actorType})</span>
                                    </span>
                                  )}

                                  {isPlaced && (
                                    <span className="rounded bg-[#f7f9fc] px-2 py-0.5 text-xs font-semibold text-[#4a5568] border border-[#c9d2de]">
                                      Customer: <strong className="text-[#1a2433]">{event.actorName || order.customerName || "Customer"}</strong>
                                    </span>
                                  )}
                                </div>

                                <div className="text-xs font-mono text-[#4a5568]">
                                  {formatOrderTime(event.timestamp)} ({formatElapsed(event.timestamp)})
                                </div>
                              </div>

                              {event.note && (
                                <p className="mt-1.5 rounded-md border border-[#dde3ea] bg-[#f7f9fc] p-2.5 text-xs text-[#1a2433]">
                                  {event.note}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-dashed border-[#dde3ea] bg-white p-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-[#c9d2de] bg-[#f7f9fc] text-[#1f5fbf]">
              <svg className="h-8 w-8 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
                <path d="M3 6h18" />
                <path d="M16 10a4 4 0 0 1-8 0" />
              </svg>
            </div>
            <h3 className="mt-4 text-base font-bold text-[#1a2433]">
              {search ? "No matching orders found" : "No orders in this view"}
            </h3>
            <p className="mt-1 max-w-sm text-xs text-[#4a5568]">
              {search
                ? `No orders matched "${search}". Try searching by order number, guest name, or screen.`
                : "When customers order from their seats via the QR menu, confirmed orders will display here automatically."}
            </p>
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1a2433] hover:border-[#1f5fbf]/50"
              >
                Clear Search
              </button>
            )}
          </div>
        )}

        {/* Next Cursor / Load More Button */}
        {nextCursor && (
          <div className="mt-8 text-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadOrders(nextCursor)}
              className="inline-flex items-center gap-2 rounded-md border border-[#c9d2de] bg-white px-6 py-2.5 text-xs font-semibold text-[#1a2433] shadow-sm transition hover:border-[#1f5fbf]/50 hover:bg-[#f7f9fc] disabled:opacity-50"
            >
              {loadingMore ? (
                <>
                  <svg className="h-3.5 w-3.5 animate-spin text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  </svg>
                  <span>Loading older orders...</span>
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                  <span>Load More Orders</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Kitchen Order Ticket (KOT) Modal */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-order-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) setCancelTarget(null);
          }}
        >
          <div className="w-full max-w-md rounded-lg border border-[#c9d2de] bg-white p-5 shadow-sm">
            <h2 id="cancel-order-title" className="text-lg font-bold text-[#1a2433]">
              Cancel order #{cancelTarget.id} · Seat {cancelTarget.seat}?
            </h2>
            <p className="mt-2 text-sm text-[#4a5568]">
              The customer will see that the order is cancelled. They paid {formatPrice(cancelTarget.amountPaise)} online.
              {cancelTarget.vistaBookingId && ` It is in Vista as booking ${cancelTarget.vistaBookingId}: cancel it in Vista too.`}
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void updateStatus(cancelTarget, "cancelled", true)}
                className="min-h-11 rounded-md bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700"
              >
                Cancel and refund {formatPrice(cancelTarget.amountPaise)}
              </button>
              <button
                type="button"
                onClick={() => void updateStatus(cancelTarget, "cancelled", false)}
                className="min-h-11 rounded-md border border-rose-300 bg-white px-4 text-sm font-semibold text-rose-700 hover:bg-rose-50"
              >
                Cancel without refund
              </button>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-11 rounded-md border border-[#c9d2de] bg-white px-4 text-sm font-semibold text-[#4a5568] hover:bg-[#eef1f5]"
              >
                Keep the order
              </button>
            </div>
          </div>
        </div>
      )}

      {printOrder && (
        <KitchenOrderTicketModal
          order={printOrder}
          printer={printer}
          onOpenSetup={() => setShowPrinterSetup(true)}
          onClose={() => setPrintOrder(null)}
        />
      )}
      {showPrinterSetup && <PrinterSetup printer={printer} onClose={() => setShowPrinterSetup(false)} />}
      <KotPrintArea job={printer.job} />
    </main>
  );
}
