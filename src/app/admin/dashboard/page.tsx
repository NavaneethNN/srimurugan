"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import AdminNav from "@/components/AdminNav";
import { formatPrice } from "@/lib/foodMenu";
import Icon from "@/components/Icon";

type QueueOrder = {
  id: number;
  seat: string;
  customerName: string | null;
  status: string;
  amountPaise: number | null;
  createdAt: string;
  items: { name: string; variantName?: string; quantity: number }[];
  acceptedBy?: string | null;
  acceptedAt?: string | null;
};

type Overview = {
  orders: Record<string, number>;
  queue: QueueOrder[];
  movies: { showing: number; upcoming: number };
  activeStaff: number;
  availableProducts: number;
};

type QueueView = "active" | "pending" | "preparing";

export default function AdminDashboard() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [queueView, setQueueView] = useState<QueueView>("active");
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [savingId, setSavingId] = useState<number | null>(null);
  const requestId = useRef(0);
  const savingRef = useRef(false);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const response = await fetch("/api/admin/overview", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load the dashboard.");
      if (id !== requestId.current) return;
      setOverview(data);
      setUpdatedAt(new Date());
      setError("");
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : "Could not load the dashboard.");
    } finally {
      if (id === requestId.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !savingRef.current) void refresh();
    }, 10_000);
    const onVisible = () => {
      if (document.visibilityState === "visible" && !savingRef.current) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      requestId.current += 1;
    };
  }, [refresh]);

  async function updateStatus(order: QueueOrder, next: "preparing" | "completed" | "cancelled") {
    if (next === "cancelled" && order.status === "completed") {
      setError(`Order #${order.id} has already been delivered and cannot be cancelled.`);
      return;
    }
    if (next === "cancelled" && !window.confirm(`Cancel order #${order.id}? The customer will see this status.`)) return;
    requestId.current += 1;
    savingRef.current = true;
    setRefreshing(false);
    setSavingId(order.id);
    setError("");
    try {
      const response = await fetch(`/api/admin/food-orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the order.");
      setOverview((current) => {
        if (!current) return current;
        const counts = { ...current.orders };
        counts[order.status] = Math.max(0, (counts[order.status] || 0) - 1);
        counts[next] = (counts[next] || 0) + 1;
        return {
          ...current,
          orders: counts,
          queue:
            next === "preparing"
              ? current.queue.map((item) => (item.id === order.id ? { ...item, status: next } : item))
              : current.queue.filter((item) => item.id !== order.id),
        };
      });
      await refresh();
    } catch (cause) {
      await refresh();
      setError(cause instanceof Error ? cause.message : "Could not update the order.");
    } finally {
      savingRef.current = false;
      setSavingId(null);
    }
  }

  const newCount = overview?.orders.pending || 0;
  const preparingCount = overview?.orders.preparing || 0;
  const queue = overview?.queue.filter((order) => queueView === "active" || order.status === queueView) || [];

  return (
    <main className="min-h-screen bg-[#eef1f5] text-[#1a2433] lg:pl-60">
      <AdminNav title="Overview" />

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Operations Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-600 animate-pulse" />
              <span className="text-xs font-bold uppercase tracking-wide text-[#1f5fbf]">
                Live Cinema Stream
              </span>
            </div>
            <h2 className="mt-1 text-xl font-semibold text-[#1a2433] sm:text-2xl">
              Operations &amp; Food Delivery
            </h2>
            <p className="mt-0.5 text-sm text-[#64748b]">
              Auditorium seat deliveries, menu catalog, and screening schedules
            </p>
          </div>

          <div className="flex items-center gap-3">
            {updatedAt && (
              <span className="text-xs font-medium text-[#4a5568]">
                Synced at{" "}
                <span className="font-bold text-[#1a2433]">
                  {updatedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </span>
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setRefreshing(true);
                void refresh();
              }}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-md border border-[#c9d2de] bg-white px-3.5 py-2 text-xs font-bold text-[#1a2433] shadow-sm transition hover:border-[#1f5fbf]/60 hover:bg-[#f7f9fc] disabled:opacity-50"
            >
              <svg
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-[#1f5fbf]" : "text-[#1f5fbf]"}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
                <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                <path d="M16 21h5v-5" />
              </svg>
              <span>{refreshing ? "Syncing…" : "Refresh"}</span>
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="flex items-center gap-3 rounded-lg border border-rose-500/40 bg-rose-50 p-4 text-sm text-rose-700 shadow-sm">
            <svg className="h-5 w-5 shrink-0 text-rose-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{error}</span>
          </div>
        )}

        {!overview && !error && (
          <div className="flex min-h-[300px] flex-col items-center justify-center rounded-lg border border-[#dde3ea] bg-white p-12 text-center">
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-[#c9d2de] border-t-[#1f5fbf]" />
            <p className="mt-4 text-sm font-semibold text-[#4a5568]">Loading theater operations stream…</p>
          </div>
        )}

        {overview && (
          <>
            {/* KPI Cards Grid with Cinema Gold Styling */}
            <section aria-label="Theater Order Summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* New Orders */}
              <button
                type="button"
                onClick={() => setQueueView("pending")}
                aria-pressed={queueView === "pending"}
                className={`group relative overflow-hidden rounded-lg border p-5 text-left transition-all ${
                  queueView === "pending"
                    ? "border-[#1f5fbf] bg-[#1f5fbf]/5 shadow-sm ring-1 ring-[#1f5fbf]/50"
                    : "border-[#dde3ea] bg-white hover:border-[#1f5fbf]/50 hover:bg-[#f7f9fc]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#4a5568]">New Orders</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#1f5fbf]/15 text-[#1f5fbf]">
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                    </svg>
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-4xl font-bold tracking-tight text-[#1a2433] tabular-nums">{newCount}</span>
                  {newCount > 0 && <span className="rounded-full bg-[#1f5fbf]/20 px-2 py-0.5 text-xs font-bold text-[#1f5fbf]">Needs Prep</span>}
                </div>
                <p className="mt-2 text-xs font-medium text-[#4a5568]">Paid orders awaiting preparation</p>
              </button>

              {/* Preparing */}
              <button
                type="button"
                onClick={() => setQueueView("preparing")}
                aria-pressed={queueView === "preparing"}
                className={`group relative overflow-hidden rounded-lg border p-5 text-left transition-all ${
                  queueView === "preparing"
                    ? "border-sky-500/80 bg-sky-50 shadow-sm ring-1 ring-sky-500/50"
                    : "border-[#dde3ea] bg-white hover:border-sky-500/40 hover:bg-[#f7f9fc]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#4a5568]">Preparing</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-sky-500/15 text-sky-700">
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-4xl font-bold tracking-tight text-[#1a2433] tabular-nums">{preparingCount}</span>
                  {preparingCount > 0 && <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-xs font-bold text-sky-700">In Kitchen</span>}
                </div>
                <p className="mt-2 text-xs font-medium text-[#4a5568]">Currently being assembled</p>
              </button>

              {/* Delivered */}
              <Link
                href="/admin/orders"
                className="group relative overflow-hidden rounded-lg border border-[#dde3ea] bg-white p-5 transition-all hover:border-emerald-500/50 hover:bg-[#f7f9fc]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#4a5568]">Delivered</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-700">
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-4xl font-bold tracking-tight text-[#1a2433] tabular-nums">{overview.orders.completed || 0}</span>
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs font-bold text-emerald-700">Fulfilled</span>
                </div>
                <p className="mt-2 text-xs font-medium text-[#4a5568]">Total fulfilled seat deliveries</p>
              </Link>

              {/* Cafe Menu */}
              <Link
                href="/admin/cafe"
                className="group relative overflow-hidden rounded-lg border border-[#dde3ea] bg-white p-5 transition-all hover:border-[#1f5fbf]/50 hover:bg-[#f7f9fc]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#4a5568]">Cafe Menu</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#1f5fbf]/15 text-[#1f5fbf]">
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
                      <path d="M15 2v19" />
                      <path d="M6 2v7a3 3 0 0 0 6 0V2" />
                      <path d="M9 2v19" />
                    </svg>
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-4xl font-bold tracking-tight text-[#1a2433] tabular-nums">{overview.availableProducts}</span>
                  <span className="rounded-full bg-[#1f5fbf]/20 px-2 py-0.5 text-xs font-bold text-[#1f5fbf]">Active</span>
                </div>
                <p className="mt-2 text-xs font-medium text-[#4a5568]">Items available for cinema order</p>
              </Link>
            </section>

            {/* Main Operations Grid */}
            <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
              {/* Order Queue Column */}
              <section className="overflow-hidden rounded-lg border border-[#dde3ea] bg-white shadow-sm">
                {/* Queue Header & Filters */}
                <div className="border-b border-[#dde3ea] p-5 sm:flex sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-lg font-bold text-[#1a2433]">Live Kitchen &amp; Delivery Queue</h3>
                    <p className="mt-0.5 text-xs text-[#4a5568]">Real-time auditorium seat orders ready for service.</p>
                  </div>
                  <div className="mt-3 sm:mt-0">
                    <Link
                      href="/admin/orders"
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#1f5fbf] transition hover:text-[#1f5fbf]"
                    >
                      <span>Full Order History</span>
                      <Icon name="arrowRight" className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                {/* Queue Filter Bar */}
                <div className="no-scrollbar touch-scroll-x flex gap-2 overflow-x-auto border-b border-[#dde3ea] bg-[#f7f9fc] px-4 py-3 sm:px-5" aria-label="Dashboard order filter">
                  {(["active", "pending", "preparing"] as QueueView[]).map((view) => (
                    <button
                      key={view}
                      type="button"
                      onClick={() => setQueueView(view)}
                      aria-pressed={queueView === view}
                      className={`min-h-8 shrink-0 rounded-md px-3.5 text-xs font-bold transition-all ${
                        queueView === view
                          ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white shadow-sm"
                          : "border border-[#c9d2de] bg-white text-[#4a5568] hover:border-[#1f5fbf]/40 hover:text-[#1a2433]"
                      }`}
                    >
                      {view === "active" ? "All Active Queue" : view === "pending" ? `New (${newCount})` : `Preparing (${preparingCount})`}
                    </button>
                  ))}
                </div>

                {/* Order List */}
                {queue.length ? (
                  <div className="divide-y divide-[#dde3ea]">
                    {queue.map((order) => {
                      const isPending = order.status === "pending";
                      return (
                        <article key={order.id} className="p-5 transition hover:bg-[#f7f9fc]">
                          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                            {/* Order Details */}
                            <div className="min-w-0 flex-1 space-y-2">
                              {/* Top Bar: Seat Badge + Order # + Status */}
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="inline-flex items-center gap-1.5 rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#1f5fbf]">
                                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3" />
                                    <path d="M3 11v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v2H7v-2a2 2 0 0 0-4 0Z" />
                                    <path d="M5 18v2M19 18v2" />
                                  </svg>
                                  <span>{order.seat}</span>
                                </span>

                                <span className="text-xs font-bold text-[#4a5568]">Order #{order.id}</span>

                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${
                                    isPending
                                      ? "border border-[#1f5fbf]/40 bg-[#1f5fbf]/10 text-[#1f5fbf]"
                                      : order.status === "completed"
                                      ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-700"
                                      : "border border-sky-500/40 bg-sky-500/10 text-sky-700"
                                  }`}
                                >
                                  {isPending ? "New" : order.status === "completed" ? "Delivered" : "Preparing"}
                                </span>
                              </div>

                              {/* Customer name & Time */}
                              <div className="flex flex-wrap items-center gap-2 text-xs text-[#4a5568]">
                                <span className="font-semibold text-[#1a2433]">{order.customerName || "Guest Customer"}</span>
                                <span>•</span>
                                <span>{new Date(order.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
                                <span>•</span>
                                <span className="font-bold text-[#1f5fbf]">{formatPrice(order.amountPaise)}</span>
                                {order.acceptedBy && (
                                  <>
                                    <span>•</span>
                                    <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-700">
                                      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                        <circle cx="12" cy="7" r="4" />
                                      </svg>
                                      <span>Staff: <strong className="text-[#1a2433]">{order.acceptedBy}</strong></span>
                                    </span>
                                  </>
                                )}
                              </div>

                              {/* Items Breakdown */}
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {Array.isArray(order.items) &&
                                  order.items.map((item, idx) => (
                                    <span
                                      key={idx}
                                      className="inline-flex items-center gap-1.5 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-2.5 py-1 text-xs text-[#1a2433]"
                                    >
                                      <span className="font-bold text-[#1f5fbf]">{item.quantity}×</span>
                                      <span className="font-medium">{item.name}</span>
                                      {item.variantName && <span className="text-[#4a5568]">({item.variantName})</span>}
                                    </span>
                                  ))}
                              </div>
                            </div>

                            {/* Action Buttons */}
                            <div className="flex w-full sm:w-auto flex-wrap shrink-0 items-center gap-2 self-stretch sm:self-center">
                              {isPending ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={savingId !== null}
                                    onClick={() => void updateStatus(order, "preparing")}
                                    className="inline-flex min-h-10 flex-1 sm:flex-none justify-center items-center gap-1.5 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-4 text-sm font-semibold text-white shadow-sm transition active:scale-95 disabled:opacity-50"
                                  >
                                    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <circle cx="12" cy="12" r="10" />
                                      <polyline points="12 6 12 12 16 14" />
                                    </svg>
                                    <span>{savingId === order.id ? "Saving…" : "Start Prep"}</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={savingId !== null}
                                    onClick={() => void updateStatus(order, "cancelled")}
                                    className="inline-flex min-h-10 px-3.5 text-xs font-medium text-[#4a5568] items-center justify-center rounded-md border border-[#c9d2de] bg-[#f7f9fc] transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : order.status === "preparing" ? (
                                <button
                                  type="button"
                                  disabled={savingId !== null}
                                  onClick={() => void updateStatus(order, "completed")}
                                  className="inline-flex min-h-10 flex-1 sm:flex-none justify-center items-center gap-1.5 rounded-md bg-emerald-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 active:scale-95 disabled:opacity-50"
                                >
                                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                  <span>{savingId === order.id ? "Saving…" : "Delivered"}</span>
                                </button>
                              ) : order.status === "completed" ? (
                                <span className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 text-xs font-bold text-emerald-700">
                                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                  Delivered
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center p-12 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-[#c9d2de] bg-[#f7f9fc] text-[#1f5fbf]">
                      <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </div>
                    <p className="mt-3 text-base font-bold text-[#1a2433]">All caught up!</p>
                    <p className="mt-1 text-xs text-[#4a5568]">
                      {queueView === "active" ? "No active orders waiting in the kitchen queue." : `No ${queueView} orders at the moment.`}
                    </p>
                  </div>
                )}

                {overview.queue.length >= 12 && (
                  <div className="border-t border-[#dde3ea] bg-[#f7f9fc] p-3 text-center">
                    <Link href="/admin/orders" className="inline-flex items-center gap-1 text-xs font-bold text-[#1f5fbf] hover:underline">
                      Showing first 12 orders · Open full orders page to see complete queue <Icon name="arrowRight" className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
              </section>

              {/* Management & Quick Links Sidebar */}
              <aside className="space-y-6">
                {/* Management Quick Navigation */}
                <div className="rounded-lg border border-[#dde3ea] bg-white p-5 shadow-sm">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#4a5568]">Admin Portals</h3>
                  <div className="mt-4 space-y-2">
                    <Link
                      href="/admin/cafe"
                      className="group flex items-center justify-between rounded-md border border-[#c9d2de] bg-[#f7f9fc] p-3.5 transition hover:border-[#1f5fbf]/50 hover:bg-white"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-[#1f5fbf]/15 text-[#1f5fbf]">
                          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
                            <path d="M15 2v19" />
                            <path d="M6 2v7a3 3 0 0 0 6 0V2" />
                            <path d="M9 2v19" />
                          </svg>
                        </span>
                        <div>
                          <p className="text-sm font-bold text-[#1a2433] group-hover:text-[#1f5fbf]">Cafe Menu Catalog</p>
                          <p className="text-xs text-[#4a5568]">{overview.availableProducts} items configured</p>
                        </div>
                      </div>
                      <Icon name="arrowRight" className="h-4 w-4 text-[#4a5568] transition group-hover:translate-x-0.5 group-hover:text-[#1f5fbf]" />
                    </Link>

                    <Link
                      href="/admin/cafe-users"
                      className="group flex items-center justify-between rounded-md border border-[#c9d2de] bg-[#f7f9fc] p-3.5 transition hover:border-[#1f5fbf]/50 hover:bg-white"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-sky-500/15 text-sky-700">
                          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                            <circle cx="9" cy="7" r="4" />
                            <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                          </svg>
                        </span>
                        <div>
                          <p className="text-sm font-bold text-[#1a2433] group-hover:text-[#1f5fbf]">Staff &amp; POS Users</p>
                          <p className="text-xs text-[#4a5568]">{overview.activeStaff} active staff accounts</p>
                        </div>
                      </div>
                      <Icon name="arrowRight" className="h-4 w-4 text-[#4a5568] transition group-hover:translate-x-0.5 group-hover:text-[#1f5fbf]" />
                    </Link>

                    <Link
                      href="/admin/movies"
                      className="group flex items-center justify-between rounded-md border border-[#c9d2de] bg-[#f7f9fc] p-3.5 transition hover:border-[#1f5fbf]/50 hover:bg-white"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-700">
                          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect width="20" height="15" x="2" y="7" rx="2" />
                            <path d="m4 7 3-4h3l-3 4" />
                            <path d="m11 7 3-4h3l-3 4" />
                          </svg>
                        </span>
                        <div>
                          <p className="text-sm font-bold text-[#1a2433] group-hover:text-[#1f5fbf]">Movies &amp; Showtimes</p>
                          <p className="text-xs text-[#4a5568]">{overview.movies.showing} showing · {overview.movies.upcoming} upcoming</p>
                        </div>
                      </div>
                      <Icon name="arrowRight" className="h-4 w-4 text-[#4a5568] transition group-hover:translate-x-0.5 group-hover:text-[#1f5fbf]" />
                    </Link>
                  </div>

                  <Link
                    href="/cafe/pos"
                    className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/10 text-xs font-bold text-[#1f5fbf] transition hover:bg-[#1f5fbf]/20"
                  >
                    <svg className="h-4 w-4 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect width="18" height="12" x="3" y="4" rx="2" />
                      <line x1="2" x2="22" y1="20" y2="20" />
                    </svg>
                    <span>Launch Cafe POS Terminal</span>
                  </Link>
                </div>

                {/* Theater Info Card */}
                <div className="rounded-lg border border-[#dde3ea] bg-white p-5">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-[#4a5568]">Theatre Infrastructure</h4>
                  <ul className="mt-3 space-y-2.5 text-xs text-[#4a5568]">
                    <li className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-b border-[#dde3ea] pb-2">
                      <span className="text-[#4a5568] font-medium">Screen</span>
                      <span className="font-semibold text-[#1a2433]">4K Barco Laser · Dolby Atmos (64 Ch)</span>
                    </li>
                    <li className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 pt-0.5">
                      <span className="text-[#4a5568] font-medium">Payments</span>
                      <span className="font-semibold text-emerald-700">Razorpay Direct Active</span>
                    </li>
                  </ul>
                </div>
              </aside>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
