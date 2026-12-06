"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import type { KotPrints, OrderStatusLog } from "@/lib/schema";
import { useRouter } from "next/navigation";
import { formatPrice } from "@/lib/foodMenu";
import KitchenOrderTicketModal, { kotTickets, type KotOrder } from "@/components/KitchenOrderTicket";
import { KotPrintArea } from "@/components/KotPaper";
import OrderingSwitch from "@/components/OrderingSwitch";
import AdminPasswordPrompt from "@/components/AdminPasswordPrompt";
import PrinterSetup from "@/components/PrinterSetup";
import { useKotPrinter } from "@/components/useKotPrinter";
import Icon from "@/components/Icon";
import type { OrderingStatus } from "@/lib/cafeOrdering";
import type { StationItem } from "@/lib/kitchenStations";

type Order = {
  id: number;
  customerName: string | null;
  seat: string;
  items: StationItem[];
  status: string;
  amountPaise: number | null;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  statusLogs?: OrderStatusLog[] | null;
  vistaStatus?: "sending" | "sent" | "failed" | "check" | null;
  vistaBookingId?: string | null;
  vistaBookingNumber?: string | null;
  vistaError?: string | null;
  kotPrints?: KotPrints | null;
  createdAt: string;
};

type Tab = "pending" | "preparing";

function formatOrderTime(isoString: string): string {
  try {
    return new Date(isoString).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
  } catch {
    return "";
  }
}

function minutesSince(isoString: string | null | undefined, now: number) {
  if (!isoString || !now) return 0;
  return Math.max(0, Math.floor((now - new Date(isoString).getTime()) / 60_000));
}

// Waiting-time colour: fine → getting late → late. Staff read the colour, not the number.
function waitTone(minutes: number) {
  if (minutes >= 10) return "border-red-300 bg-red-50 text-red-700";
  if (minutes >= 5) return "border-amber-300 bg-amber-50 text-amber-800";
  return "border-[#dde3ea] bg-[#f7f9fc] text-[#4a5568]";
}

const SOUND_PREF_KEY = "cafe_pos_sound";
const REMINDER_MS = 6_000;
const MAX_QUEUE_PAGES = 5;

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

export default function CafePOSPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>([]);
  const [noticeId, setNoticeId] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("pending");
  const [confirmDeliverId, setConfirmDeliverId] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [user, setUser] = useState<{ id: number; name: string; isAdmin?: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [hasMore, setHasMore] = useState(false);
  // The ticket dialog keeps a snapshot, so it stays open if the order leaves the board meanwhile.
  const [printSnapshot, setPrintSnapshot] = useState<Order | null>(null);
  const [printProblem, setPrintProblem] = useState("");
  const [autoPrintNotice, setAutoPrintNotice] = useState<{ orderId: number; message: string } | null>(null);
  const [showPrinterSetup, setShowPrinterSetup] = useState(false);
  // Printer settings are admin-only: unless an admin is signed in here, an admin's user name and
  // password are asked every time they are opened.
  const [askPrinterPassword, setAskPrinterPassword] = useState(false);
  const openPrinterSettings = () => (user?.isAdmin ? setShowPrinterSetup(true) : setAskPrinterPassword(true));
  const [ordering, setOrdering] = useState<OrderingStatus | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const [audioReady, setAudioReady] = useState(false);
  const [vistaRetryId, setVistaRetryId] = useState<number | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const prevPendingCount = useRef(0);

  const printer = useKotPrinter({ stationsUrl: "/api/cafe/stations" });
  const requestId = useRef(0);
  const hasLoaded = useRef(false);
  const knownIds = useRef(new Set<number>());
  const noticeQueue = useRef<number[]>([]);
  const activeNoticeId = useRef<number | null>(null);
  // ETag of the last single-page queue; the server answers 304 while nothing has changed.
  const queueEtag = useRef<string | null>(null);

  const showNextNotice = useCallback((active: Order[]) => {
    if (activeNoticeId.current !== null) return;
    const waiting = new Set(active.filter((order) => order.status === "pending").map((order) => order.id));
    noticeQueue.current = noticeQueue.current.filter((id) => waiting.has(id));
    const next = noticeQueue.current.shift();
    if (next === undefined) return;
    activeNoticeId.current = next;
    setNoticeId(next);
  }, []);

  const loadOrders = useCallback(async () => {
    const id = ++requestId.current;
    try {
      // The open queue is small, so fetch all of it (oldest first, a few pages at most).
      let incoming: Order[] = [];
      let cursor: number | null = null;
      let pages = 0;
      do {
        const url: string = `/api/cafe/food-orders?status=active&limit=100${cursor ? `&cursor=${cursor}` : ""}`;
        const headers: HeadersInit = pages === 0 && queueEtag.current ? { "If-None-Match": queueEtag.current } : {};
        const response = await fetch(url, { cache: "no-store", headers });
        if (response.status === 401) {
          router.replace("/cafe/login");
          return;
        }
        if (response.status === 304) {
          // Nothing changed since the last poll: keep the current cards and skip re-rendering.
          if (id === requestId.current) {
            setUpdatedAt(new Date());
            setError("");
          }
          return;
        }
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load orders.");
        incoming = incoming.concat(data.orders as Order[]);
        cursor = data.nextCursor;
        if (pages === 0) {
          queueEtag.current = cursor === null ? response.headers.get("ETag") : null;
          if (data.ordering) setOrdering(data.ordering as OrderingStatus);
        }
        pages += 1;
      } while (cursor !== null && pages < MAX_QUEUE_PAGES);
      if (id !== requestId.current) return;

      if (hasLoaded.current) {
        for (const order of incoming) {
          if (order.status === "pending" && !knownIds.current.has(order.id)) noticeQueue.current.push(order.id);
        }
      }
      for (const order of incoming) knownIds.current.add(order.id);
      hasLoaded.current = true;
      if (
        activeNoticeId.current !== null &&
        !incoming.some((order) => order.id === activeNoticeId.current && order.status === "pending")
      ) {
        activeNoticeId.current = null;
        setNoticeId(null);
      }
      showNextNotice(incoming);
      setOrders(incoming);
      setHasMore(cursor !== null);
      setUpdatedAt(new Date());
      setError("");
    } catch (cause) {
      if (id === requestId.current) {
        queueEtag.current = null;
        setError(cause instanceof Error ? cause.message : "Unable to load orders.");
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [router, showNextNotice]);

  useEffect(() => {
    async function checkSession() {
      try {
        const response = await fetch("/api/cafe/session", { cache: "no-store" });
        if (!response.ok) {
          router.replace("/cafe/login");
          return;
        }
        const data = await response.json();
        setUser(data.user);
      } catch {
        router.replace("/cafe/login");
      }
    }
    const initial = window.setTimeout(() => {
      void checkSession();
      void loadOrders();
    }, 0);
    // Keep polling even when the tab is hidden so the new-order alert still fires.
    const timer = window.setInterval(() => {
      void loadOrders();
    }, 3_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadOrders();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      requestId.current += 1;
    };
  }, [loadOrders, router]);

  const noticeOrder = orders.find((order) => order.id === noticeId) || null;
  const newOrders = useMemo(() => orders.filter((order) => order.status === "pending").sort((x, y) => x.id - y.id), [orders]);
  const preparingOrders = useMemo(() => orders.filter((order) => order.status === "preparing").sort((x, y) => x.id - y.id), [orders]);

  // Clock for the header and the "waiting N min" badges.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 15_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  // A "Delivered?" confirmation that is not answered goes back to normal after a few seconds.
  useEffect(() => {
    if (confirmDeliverId === null) return;
    const timer = window.setTimeout(() => setConfirmDeliverId(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [confirmDeliverId]);

  function dismissNotice() {
    activeNoticeId.current = null;
    setNoticeId(null);
    showNextNotice(orders);
  }

  // ── Kitchen tickets ──
  const printOrder = printSnapshot ? orders.find((order) => order.id === printSnapshot.id) ?? printSnapshot : null;

  const setKotPrints = useCallback((orderId: number, kotPrints: KotPrints | null) => {
    if (!kotPrints) return;
    setOrders((current) => current.map((order) => (order.id === orderId ? { ...order, kotPrints } : order)));
  }, []);

  // Tickets (`orderId:station`) this screen is printing or has printed, so it never prints one twice.
  const ticketsInHand = useRef(new Set<string>());
  const { print: printTicket, routeFor, printerById } = printer;
  const staffName = user?.name;

  /**
   * Prints the order's station tickets that this screen prints and no screen has printed yet. The
   * server hands each first print to exactly one screen; if printing then fails, the claim is given
   * back so the ticket can be printed again. With `onlyReady`, tickets whose printer is not
   * connected are left for later. Resolves to the problems, if any.
   */
  const printNewTickets = useCallback(async (order: Order, onlyReady = false): Promise<string[]> => {
    const problems: string[] = [];
    const tickets = kotTickets(order, staffName);
    for (const { key, label, ticket } of tickets) {
      const printerId = routeFor(key);
      const handle = `${order.id}:${key}`;
      if (!printerId || order.kotPrints?.[key] || ticketsInHand.current.has(handle)) continue;
      if (onlyReady && printerById(printerId)?.state !== "ready") continue;
      ticketsInHand.current.add(handle);
      let claimed = false;
      try {
        const response = await fetch(`/api/cafe/food-orders/${order.id}/kot`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ station: key, auto: true }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error || "Could not reach the server.");
        if (!data.claimed) continue;
        claimed = true;
        setKotPrints(order.id, data.kotPrints);
        await printTicket(ticket, printerId);
      } catch (cause) {
        ticketsInHand.current.delete(handle);
        if (claimed) {
          void fetch(`/api/cafe/food-orders/${order.id}/kot?station=${encodeURIComponent(key)}`, { method: "DELETE" })
            .then((response) => response.json())
            .then((data) => setKotPrints(order.id, data?.kotPrints ?? null))
            .catch(() => undefined);
        }
        const message = cause instanceof Error ? cause.message : "The ticket could not be printed.";
        problems.push(tickets.length > 1 ? `${label}: ${message}` : message);
      }
    }
    return problems;
  }, [printTicket, printerById, routeFor, setKotPrints, staffName]);

  /** Records a print made from the ticket dialog (the first one, or a reprint). */
  const recordPrint = useCallback(async (order: KotOrder, stationKey: string) => {
    ticketsInHand.current.add(`${order.id}:${stationKey}`);
    try {
      const response = await fetch(`/api/cafe/food-orders/${order.id}/kot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ station: stationKey, auto: false }),
      });
      const data = await response.json();
      if (response.ok && data.claimed) setKotPrints(order.id, data.kotPrints);
    } catch {
      /* the ticket printed; the record is only for the board */
    }
  }, [setKotPrints]);

  /** Station tickets of the order that this screen prints and nobody has printed yet. */
  const unprintedHere = useCallback((order: Order) =>
    kotTickets(order).filter(({ key }) => routeFor(key) && !order.kotPrints?.[key]), [routeFor]);

  // Automatic printing: one new order at a time, oldest first, each ticket tried once by this screen.
  const autoTried = useRef(new Set<string>());
  const autoBusy = useRef(false);
  const [autoRound, setAutoRound] = useState(0);
  const autoPrintOn = printer.settings.autoPrint && printer.loaded && !printer.searching;
  useEffect(() => {
    if (!autoPrintOn || autoBusy.current) return;
    const waiting = (order: Order) => unprintedHere(order).filter(({ key }) =>
      !autoTried.current.has(`${order.id}:${key}`) && printerById(routeFor(key))?.state === "ready");
    const next = newOrders.find((order) => waiting(order).length > 0);
    if (!next) return;
    autoBusy.current = true;
    for (const { key } of waiting(next)) autoTried.current.add(`${next.id}:${key}`);
    void printNewTickets(next, true)
      .then((problems) => {
        if (problems.length) {
          setAutoPrintNotice({ orderId: next.id, message: `Ticket for seat ${next.seat} (#${next.id}) did not print: ${problems.join(" ")}` });
        }
      })
      .finally(() => {
        autoBusy.current = false;
        setAutoRound((round) => round + 1);
      });
  }, [autoPrintOn, newOrders, printNewTickets, printerById, routeFor, unprintedHere, autoRound]);

  function openTicket(order: Order, problem = "") {
    setPrintProblem(problem);
    setPrintSnapshot(order);
  }

  async function updateStatus(order: Order, next: "preparing" | "completed") {
    setSavingId(order.id);
    setError("");
    try {
      const response = await fetch(`/api/cafe/food-orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update order.");
      const updated = data.order as Order;
      setOrders((current) => current.map((item) => (item.id === order.id ? updated : item)));
      // Accepting prints this screen's tickets, unless they were printed when the order arrived.
      if (next === "preparing" && unprintedHere(updated).length) {
        void printNewTickets(updated).then((problems) => {
          if (problems.length) openTicket(updated, `The ticket did not print: ${problems.join(" ")}`);
        });
      }
      setConfirmDeliverId(null);
      if (activeNoticeId.current === order.id) dismissNotice();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update order.");
    } finally {
      setSavingId(null);
    }
  }

  async function retryVista(order: Order) {
    setVistaRetryId(order.id);
    setError("");
    try {
      const response = await fetch(`/api/cafe/food-orders/${order.id}/vista`, { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not send to Vista.");
      await loadOrders();
    } catch (cause) {
      setError(`Order #${order.id}: ${cause instanceof Error ? cause.message : "Could not send to Vista."}`);
    } finally {
      setVistaRetryId(null);
    }
  }

  function vistaBlock(order: Order) {
    if (!order.vistaStatus && !order.vistaBookingId) return null;
    if (order.vistaBookingId) {
      return (
        <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-md border-2 border-[#1a2433] bg-[#1a2433] px-3 py-2 text-white">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-white/70">Vista booking ID</p>
            <p className="break-all font-mono text-2xl font-bold leading-tight tracking-wider">{order.vistaBookingId}</p>
            {order.vistaBookingNumber && order.vistaBookingNumber !== order.vistaBookingId && (
              <p className="text-xs text-white/70">Booking no. <span className="font-mono font-semibold text-white">{order.vistaBookingNumber}</span></p>
            )}
          </div>
          <p className="shrink-0 text-right text-xs text-white/70">Bill this in<br />Vista POS</p>
        </div>
      );
    }
    if (order.vistaStatus === "sending") {
      return <p className="mx-4 mt-3 rounded-md border border-[#dde3ea] bg-[#f7f9fc] px-3 py-2 text-sm font-semibold text-[#4a5568]">Sending to Vista…</p>;
    }
    if (order.vistaStatus === "check") {
      return (
        <p className="mx-4 mt-3 rounded-md border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
          Not sure if this reached Vista. Ask the manager to check Vista for &ldquo;Web #{order.id}&rdquo;.
        </p>
      );
    }
    return (
      <div className="mx-4 mt-3 rounded-md border-2 border-rose-300 bg-rose-50 px-3 py-2">
        <p className="text-sm font-bold text-rose-800">Not in Vista yet</p>
        {order.vistaError && <p className="mt-0.5 text-sm text-rose-700">{order.vistaError}</p>}
        <button
          type="button"
          onClick={() => void retryVista(order)}
          disabled={vistaRetryId === order.id}
          className="mt-2 inline-flex min-h-11 items-center rounded-md border-2 border-rose-300 bg-white px-4 text-base font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-60"
        >
          {vistaRetryId === order.id ? "Sending…" : "Send to Vista again"}
        </button>
      </div>
    );
  }

  // ── New-order alert: chime + repeating reminder + tab-title flash while orders are waiting ──
  const pendingCount = newOrders.length;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        if (localStorage.getItem(SOUND_PREF_KEY) === "off") setSoundOn(false);
      } catch {
        /* optional */
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Browsers only allow audio after a user gesture; unlock on the first tap/click/key press.
  useEffect(() => {
    function unlock() {
      try {
        const Ctor = window.AudioContext || (window as AudioWindow).webkitAudioContext;
        if (!Ctor) return;
        if (!audioCtx.current) audioCtx.current = new Ctor();
        void audioCtx.current.resume().then(() => setAudioReady(audioCtx.current?.state === "running"));
      } catch {
        /* audio unsupported */
      }
    }
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const playChime = useCallback(() => {
    const ctx = audioCtx.current;
    if (!ctx || ctx.state !== "running") return;
    const start = ctx.currentTime;
    // Two-tone "ding-dong" repeated twice so it is audible over cafe noise.
    [880, 659, 880, 659].forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = start + index * 0.28;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.5, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.28);
    });
  }, []);

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    try {
      localStorage.setItem(SOUND_PREF_KEY, next ? "on" : "off");
    } catch {
      /* optional */
    }
  }

  // Chime immediately when a new order arrives, then remind every few seconds until all are accepted.
  useEffect(() => {
    const increased = pendingCount > prevPendingCount.current;
    prevPendingCount.current = pendingCount;
    if (!soundOn || pendingCount === 0) return;
    if (increased) playChime();
    const timer = window.setInterval(playChime, REMINDER_MS);
    return () => window.clearInterval(timer);
  }, [pendingCount, soundOn, audioReady, playChime]);

  // Flash the tab title so staff notice a new order even when this tab is in the background.
  useEffect(() => {
    const original = "Cafe Terminal";
    if (pendingCount === 0) {
      document.title = original;
      return;
    }
    let flip = false;
    const timer = window.setInterval(() => {
      flip = !flip;
      document.title = flip ? `(${pendingCount}) NEW ORDER` : original;
    }, 1_000);
    return () => {
      window.clearInterval(timer);
      document.title = original;
    };
  }, [pendingCount]);

  async function logout() {
    await fetch("/api/cafe/auth", { method: "DELETE" });
    router.replace("/cafe/login");
  }

  const printerAttention = printer.offline.length > 0;

  const clock = now
    ? new Date(now).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })
    : "";

  function orderCard(order: Order) {
    const isNew = order.status === "pending";
    const saving = savingId === order.id;
    const waited = minutesSince(isNew ? order.createdAt : order.acceptedAt || order.createdAt, now);
    const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
    const confirming = confirmDeliverId === order.id;
    const tickets = kotTickets(order);
    const toPrintHere = unprintedHere(order).length > 0;

    return (
      <article
        key={order.id}
        className={`overflow-hidden rounded-lg border-2 bg-white shadow-sm ${
          isNew ? "border-amber-400" : "border-[#1f5fbf]/40"
        }`}
      >
        {/* Seat + order number + waiting time */}
        <div className="flex items-start justify-between gap-3 px-4 pt-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#4a5568]">Seat</p>
            <p className="break-words text-3xl font-bold leading-none text-[#1a2433] sm:text-4xl">{order.seat}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-lg font-bold text-[#1a2433]">#{order.id}</p>
            <span className={`mt-1 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-sm font-semibold ${waitTone(waited)}`}>
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              {waited < 1 ? "Just now" : `${waited} min`}
            </span>
          </div>
        </div>

        {/* Items — large and plain */}
        <ul className="mx-4 mt-4 divide-y divide-[#dde3ea] rounded-md border border-[#dde3ea]">
          {order.items.map((item, index) => (
            <li key={`${item.name}-${index}`} className="flex items-center gap-3 px-3 py-2.5">
              <span className="flex h-9 min-w-9 items-center justify-center rounded-md bg-[#1a2433] px-2 text-lg font-bold text-white">
                {item.quantity}
              </span>
              <span className="min-w-0 text-lg font-semibold leading-tight text-[#1a2433]">
                {item.name}
                {item.variantName && item.variantName !== "Regular" && (
                  <span className="ml-1.5 text-base font-medium text-[#4a5568]">({item.variantName})</span>
                )}
                {tickets.length > 1 && item.stationName && (
                  <span className="ml-2 whitespace-nowrap rounded bg-[#eef1f5] px-1.5 py-0.5 align-middle text-xs font-semibold text-[#4a5568]">{item.stationName}</span>
                )}
              </span>
            </li>
          ))}
        </ul>

        <p className="mx-4 mt-2 text-sm text-[#4a5568]">
          {itemCount} {itemCount === 1 ? "item" : "items"} · {order.customerName || "Guest"} · Paid {formatPrice(order.amountPaise)}
          {!isNew && order.acceptedBy ? ` · Accepted by ${order.acceptedBy} at ${formatOrderTime(order.acceptedAt || order.createdAt)}` : ""}
        </p>
        {/* Kitchen tickets: one per station */}
        {tickets.map(({ key, label }) => {
          const record = order.kotPrints?.[key];
          const name = tickets.length > 1 ? `${label} ticket` : "Ticket";
          if (!record && (tickets.length === 1 || isNew)) return null;
          return record ? (
            <p key={key} className="mx-4 mt-1 flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
              {name} printed {formatOrderTime(record.at)}{record.by ? ` by ${record.by}` : ""}
            </p>
          ) : (
            <p key={key} className="mx-4 mt-1 text-sm font-semibold text-amber-800">{name} not printed yet</p>
          );
        })}

        {vistaBlock(order)}

        {/* One big action */}
        <div className="mt-4 border-t border-[#dde3ea] bg-[#f7f9fc] p-3">
          {isNew ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void updateStatus(order, "preparing")}
              className="flex min-h-16 w-full items-center justify-center gap-3 rounded-lg bg-[#1f5fbf] px-4 text-xl font-bold text-white shadow-sm transition hover:bg-[#174a96] active:scale-[0.99] disabled:opacity-60"
            >
              <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              {saving ? "Accepting…" : toPrintHere ? "Accept & Print" : "Accept"}
            </button>
          ) : confirming ? (
            <div className="space-y-2" role="group" aria-label={`Confirm delivery for seat ${order.seat}`}>
              <p className="text-center text-base font-semibold text-[#1a2433]">Food given to seat {order.seat}?</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void updateStatus(order, "completed")}
                  className="flex min-h-16 flex-[2] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xl font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
                >
                  {saving ? "Saving…" : "Yes, delivered"}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmDeliverId(null)}
                  className="min-h-16 flex-1 rounded-lg border-2 border-[#c9d2de] bg-white px-4 text-xl font-bold text-[#4a5568] hover:bg-[#eef1f5]"
                >
                  No
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeliverId(order.id)}
                className="flex min-h-16 flex-1 items-center justify-center gap-3 rounded-lg bg-emerald-600 px-4 text-xl font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.99]"
              >
                <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </svg>
                Delivered
              </button>
              <button
                type="button"
                onClick={() => openTicket(order)}
                aria-label={`Print ticket again for order ${order.id}`}
                className="flex min-h-16 w-20 flex-col items-center justify-center rounded-lg border-2 border-[#c9d2de] bg-white text-sm font-semibold text-[#4a5568] hover:bg-[#eef1f5]"
              >
                <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <polyline points="6 9 6 2 18 2 18 9" />
                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                  <rect x="6" y="14" width="12" height="8" />
                </svg>
                Print
              </button>
            </div>
          )}
        </div>
      </article>
    );
  }

  function column(kind: Tab) {
    const isNew = kind === "pending";
    const list = isNew ? newOrders : preparingOrders;
    return (
      <section
        aria-label={isNew ? "New orders" : "Preparing orders"}
        className={`${tab === kind ? "flex" : "hidden"} min-h-0 flex-col lg:flex`}
      >
        <header className={`flex items-center gap-3 rounded-t-lg border-b-4 bg-white px-4 py-3 ${isNew ? "border-amber-400" : "border-[#1f5fbf]"}`}>
          <span className={`flex h-9 w-9 items-center justify-center rounded-full text-lg font-bold text-white ${isNew ? "bg-amber-500" : "bg-[#1f5fbf]"}`}>
            {isNew ? "1" : "2"}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold text-[#1a2433]">{isNew ? "New orders" : "Preparing"}</h2>
            <p className="text-sm text-[#4a5568]">{isNew ? "Tap Accept, then make the food" : "Tap Delivered after giving food to the seat"}</p>
          </div>
          <span className={`rounded-lg px-3 py-1 text-2xl font-bold tabular-nums ${isNew ? "bg-amber-100 text-amber-800" : "bg-[#1f5fbf]/10 text-[#1f5fbf]"}`}>
            {list.length}
          </span>
        </header>
        <div className="flex-1 space-y-4 rounded-b-lg bg-[#e4e9f0] p-3 sm:p-4">
          {loading && orders.length === 0 ? (
            <p className="py-16 text-center text-lg text-[#4a5568]">Loading orders…</p>
          ) : list.length ? (
            list.map(orderCard)
          ) : (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-[#8a96a8] shadow-sm">
                <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  {isNew ? (
                    <>
                      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                    </>
                  ) : (
                    <polyline points="20 6 9 17 4 12" />
                  )}
                </svg>
              </span>
              <p className="mt-3 text-lg font-semibold text-[#1a2433]">{isNew ? "No new orders" : "Nothing to deliver"}</p>
              <p className="mt-1 text-base text-[#4a5568]">{isNew ? "You will hear a sound when an order comes." : "Accepted orders will show here."}</p>
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <main className="flex min-h-screen flex-col bg-[#eef1f5] text-[#1a2433]">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#dde3ea] bg-white">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-[#1a2433] p-1.5">
            <Image src="/logo.png" alt="" width={36} height={36} className="h-full w-auto object-contain" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold leading-tight text-[#1a2433]">Cafe Orders</h1>
            <p className="flex items-center gap-1.5 whitespace-nowrap text-sm text-[#4a5568]">
              {error ? (
                <><span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Offline – retrying</>
              ) : (
                <><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" /> Live<span className="hidden sm:inline">{updatedAt ? ` · updated ${formatOrderTime(updatedAt.toISOString())}` : ""}</span></>
              )}
            </p>
          </div>
          {clock && <span className="hidden text-2xl font-bold tabular-nums text-[#1a2433] sm:block">{clock}</span>}
          <span className="hidden items-center gap-2 rounded-md border border-[#dde3ea] bg-[#f7f9fc] px-3 py-2 text-base font-semibold text-[#1a2433] md:inline-flex">
            <svg className="h-5 w-5 text-[#4a5568]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
            {user?.name || "Staff"}
          </span>
          <button
            type="button"
            onClick={openPrinterSettings}
            aria-label={`Printer settings${printerAttention ? `. Not connected: ${printer.offline.map((item) => item.name).join(", ")}` : ""}`}
            className={`inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-md border-2 px-3 text-base font-semibold ${
              printerAttention ? "border-amber-300 bg-amber-50 text-amber-900" : "border-[#c9d2de] bg-white text-[#1a2433] hover:bg-[#eef1f5]"
            }`}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <polyline points="6 9 6 2 18 2 18 9" />
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <rect x="6" y="14" width="12" height="8" />
            </svg>
            <span className="hidden sm:inline">{printerAttention ? "Printer offline" : printer.settings.autoPrint ? "Auto-print on" : "Printer"}</span>
          </button>
          <button
            type="button"
            onClick={toggleSound}
            aria-pressed={soundOn}
            aria-label={soundOn ? "Sound on" : "Sound off"}
            className={`inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-md border-2 px-3 text-base font-semibold ${
              soundOn ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-red-300 bg-red-50 text-red-700"
            }`}
          >
            <Icon name={soundOn ? "bell" : "bellOff"} className="h-5 w-5" />
            <span className="hidden sm:inline">{soundOn ? "Sound on" : "Sound off"}</span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex min-h-12 items-center rounded-md border-2 border-[#c9d2de] bg-white px-3 text-base font-semibold text-[#4a5568] hover:bg-[#eef1f5]"
          >
            Sign out
          </button>
          {ordering && <OrderingSwitch status={ordering} endpoint="/api/cafe/ordering" onChange={setOrdering} size="lg" />}
        </div>
      </header>

      {soundOn && !audioReady && (
        // Floats over the page so it can disappear on the first tap without moving the buttons under the finger.
        <button
          type="button"
          className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-xl items-center justify-center gap-2 rounded-lg border-2 border-amber-400 bg-amber-100 px-4 py-4 text-center text-lg font-bold text-amber-900 shadow-xl"
        >
          <Icon name="bell" className="h-6 w-6" />
          Tap here to turn on the new-order sound
        </button>
      )}

      {error && (
        <p role="alert" className="border-b border-red-200 bg-red-50 px-4 py-3 text-center text-base font-semibold text-red-700">
          {error}
        </p>
      )}

      {autoPrintNotice && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-3 text-base font-semibold text-amber-900">
          <span>{autoPrintNotice.message}</span>
          {orders.some((order) => order.id === autoPrintNotice.orderId) && (
            <button
              type="button"
              onClick={() => {
                const order = orders.find((item) => item.id === autoPrintNotice.orderId);
                if (order) openTicket(order);
                setAutoPrintNotice(null);
              }}
              className="min-h-11 rounded-md border-2 border-amber-400 bg-white px-3 font-bold hover:bg-amber-100"
            >
              Open ticket
            </button>
          )}
          <button type="button" onClick={() => setAutoPrintNotice(null)} className="min-h-11 rounded-md px-3 font-bold underline-offset-2 hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {hasMore && (
        <p className="border-b border-[#dde3ea] bg-white px-4 py-2 text-center text-base text-[#4a5568]">
          More than {MAX_QUEUE_PAGES * 100} orders are open. Showing the oldest first.
        </p>
      )}

      {/* Small screens: two big tabs */}
      <div className="grid grid-cols-2 gap-2 px-3 pt-3 lg:hidden" role="tablist">
        {(["pending", "preparing"] as Tab[]).map((kind) => {
          const active = tab === kind;
          const count = kind === "pending" ? newOrders.length : preparingOrders.length;
          return (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(kind)}
              className={`flex min-h-14 items-center justify-center gap-2 rounded-lg border-2 text-lg font-bold ${
                active
                  ? kind === "pending"
                    ? "border-amber-400 bg-amber-400 text-[#1a2433]"
                    : "border-[#1f5fbf] bg-[#1f5fbf] text-white"
                  : "border-[#c9d2de] bg-white text-[#4a5568]"
              }`}
            >
              {kind === "pending" ? "New" : "Preparing"}
              <span className={`rounded-md px-2 tabular-nums ${active ? "bg-white/30" : "bg-[#eef1f5]"}`}>{count}</span>
            </button>
          );
        })}
      </div>

      {/* Board: step 1 and step 2 side by side on big screens */}
      <div className="grid flex-1 gap-4 p-3 sm:p-4 lg:grid-cols-2 lg:p-6">
        {column("pending")}
        {column("preparing")}
      </div>

      {/* New order alert (useful when looking at the Preparing tab) */}
      {noticeOrder && tab !== "pending" && (
        <aside
          role="status"
          className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-lg border-2 border-amber-400 bg-white p-4 shadow-xl lg:hidden"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700"><Icon name="bell" className="h-6 w-6" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold text-amber-800">New order</p>
              <p className="truncate text-2xl font-bold text-[#1a2433]">Seat {noticeOrder.seat}</p>
            </div>
            <button
              type="button"
              onClick={dismissNotice}
              aria-label="Close"
              className="flex h-12 w-12 items-center justify-center rounded-md text-3xl text-[#4a5568] hover:bg-[#eef1f5]"
            >
              ×
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              dismissNotice();
              setTab("pending");
            }}
            className="mt-3 min-h-14 w-full rounded-lg bg-amber-400 text-xl font-bold text-[#1a2433]"
          >
            Show new orders
          </button>
        </aside>
      )}

      {printOrder && (
        <KitchenOrderTicketModal
          order={printOrder}
          printer={printer}
          currentStaffName={user?.name}
          notice={printProblem}
          onPrinted={recordPrint}
          onOpenSetup={openPrinterSettings}
          onClose={() => setPrintSnapshot(null)}
        />
      )}
      {askPrinterPassword && (
        <AdminPasswordPrompt
          purpose="printer settings"
          onCancel={() => setAskPrinterPassword(false)}
          onUnlocked={() => {
            setAskPrinterPassword(false);
            setShowPrinterSetup(true);
          }}
        />
      )}
      {showPrinterSetup && <PrinterSetup printer={printer} onClose={() => setShowPrinterSetup(false)} />}
      <KotPrintArea job={printer.job} />
    </main>
  );
}
