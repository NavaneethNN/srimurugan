"use client";

import { FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { formatPrice, vegSymbol, type FoodCategory, type FoodOrderItem, type FoodProduct } from "@/lib/foodMenu";
import { recommendAddOns, recommendVariantUpgrade } from "@/lib/foodRecommendations";
import { normalizeSeat, seatError as validateSeat } from "@/lib/seat";
import { normalizeIndianMobile } from "@/lib/phone";
import { canOptimizeImage } from "@/lib/imageHosts";
import { matchSeat, type SeatLayout } from "@/lib/seatLayout";
import SeatPicker from "@/components/SeatPicker";
import { lockBodyScroll, unlockBodyScroll, forceUnlockBodyScroll } from "@/lib/scrollLock";
import Icon from "@/components/Icon";

type Status = "idle" | "submitting" | "paying" | "verifying" | "error";
type CartLine = { product: FoodProduct; variant: FoodProduct["variants"][number]; quantity: number; key: string };
type Confirmation = {
  id: number;
  status: string;
  customerName: string;
  seat: string;
  items: FoodOrderItem[];
  amountPaise?: number | null;
  editToken: string;
  editDeadline: number;
  editWindowMs: number;
  canEditSeat?: boolean;
};
type ConfirmationPayload = {
  otherOrders?: OtherOrder[];
  order: {
    id: number;
    status: string;
    customerName: string;
    seat: string;
    items: FoodOrderItem[];
    amountPaise?: number | null;
  };
  editToken: string;
  editRemainingMs: number;
  editWindowMs: number;
  canEditSeat?: boolean;
};

const orderStatusText: Record<string, string> = {
  pending: "Order received · Waiting for cafe staff to accept",
  preparing: "Accepted · Being prepared for your seat",
  completed: "Delivered to your seat",
  cancelled: "Order cancelled",
};

const orderStatusHint: Record<string, string> = {
  pending: "Your payment is confirmed. This page updates by itself as soon as staff accept your order.",
  preparing: "Staff are preparing your order and will bring it to your seat. You can keep watching the film.",
  completed: "Enjoy! If anything is missing, please ask the cafe staff.",
  cancelled: "Your order could not be fulfilled. Please ask theatre staff for a refund and show them your order number.",
};

type OtherOrder = { id: number; status: string; seat: string; amountPaise: number | null; itemCount: number };

function formatCountdown(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

const orderStatusSteps = ["pending", "preparing", "completed"];
const isFinalStatus = (status: string) => status === "completed" || status === "cancelled";
const ORDER_POLL_MS = 5_000;

function confirmationFrom(result: ConfirmationPayload, receivedAt: number): Confirmation {
  const isPending = result.order.status === "pending";
  const canEditSeat = typeof result.canEditSeat === "boolean"
    ? result.canEditSeat
    : isPending && result.editRemainingMs > 0;
  return {
    id: result.order.id,
    status: result.order.status,
    customerName: result.order.customerName,
    seat: result.order.seat,
    items: result.order.items,
    amountPaise: result.order.amountPaise,
    editToken: result.editToken,
    editDeadline: canEditSeat ? receivedAt + result.editRemainingMs : receivedAt,
    editWindowMs: result.editWindowMs,
    canEditSeat,
  };
}

const storageKey = "srimurugan-food-cart-v2";
const lineKey = (productId: number, variantId: string) => `${productId}:${variantId}`;
const currentTime = () => Date.now();

type RazorpayResponse = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
// checkoutKey lets us fall back to a server-side Razorpay lookup if the signed callback can't be verified.
type PendingPayment = { orderId: number; payment: RazorpayResponse; checkoutKey?: string };
// Retry schedule (seconds) for confirming a payment Razorpay already took: ~3 minutes in total.
const CONFIRM_RETRY_DELAYS = [0, 1, 2, 3, 5, 5, 8, 10, 15, 15, 20, 20, 30, 30];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pendingPaymentKey = "srimurugan-pending-payment-v1";
type CheckoutDetails = { orderId: number; razorpayOrderId: string; keyId: string; amountPaise: number; currency: string };
type PendingCheckout = {
  checkoutKey: string;
  payload: { customerName: string; customerPhone?: string; seat: string; items: { productId: number; variantId: string; quantity: number }[] };
  checkout?: CheckoutDetails;
  createdAt?: number;
};
const pendingCheckoutKey = "srimurugan-pending-checkout-v1";
const customerProfileKey = "srimurugan-customer-profile-v1";

type OrderingState = { open: boolean; message: string };

type RazorpayCheckout = { open: () => void; on: (event: string, callback: (response: unknown) => void) => void };
type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayCheckout;
let checkoutScriptPromise: Promise<RazorpayConstructor> | null = null;

function loadRazorpayCheckout() {
  if (checkoutScriptPromise) return checkoutScriptPromise;
  checkoutScriptPromise = new Promise<RazorpayConstructor>((resolve, reject) => {
    const existing = (window as Window & { Razorpay?: RazorpayConstructor }).Razorpay;
    if (existing) {
      resolve(existing);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => {
      const constructor = (window as Window & { Razorpay?: RazorpayConstructor }).Razorpay;
      if (constructor) resolve(constructor);
      else reject(new Error("Payment checkout could not load. Please try again."));
    };
    script.onerror = () => reject(new Error("Payment checkout could not load. Please try again."));
    document.head.appendChild(script);
  }).catch((error) => {
    checkoutScriptPromise = null;
    throw error;
  });
  return checkoutScriptPromise;
}

function keepFocusInside(event: KeyboardEvent, dialogLabel: string) {
  if (event.key !== "Tab") return;
  const dialog = document.querySelector<HTMLElement>(`[aria-labelledby="${dialogLabel}"]`);
  const focusable = dialog?.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
  );
  if (!focusable?.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/** true veg, false non-veg, null no symbol (a dessert or beverage not marked either way). */
const vegSymbolOf = (product: FoodProduct) => vegSymbol(product.itemType, product.isVeg);
const isPricedVariant = (variant: FoodProduct["variants"][number]) => variant.pricePaise !== null && variant.pricePaise > 0;

function ProductImage({ product, sizes }: { product: FoodProduct; sizes: string }) {
  return product.imageUrl ? (
    <Image
      src={product.imageUrl}
      alt={product.name}
      fill
      sizes={sizes}
      unoptimized={!canOptimizeImage(product.imageUrl)}
      className="object-cover transition-transform duration-300 group-hover:scale-105"
    />
  ) : (
    <div className="flex h-full w-full items-center justify-center bg-surface text-gold" aria-label={product.name}>
      <svg className="h-8 w-8 text-gold/70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
        <path d="M15 2v19" />
        <path d="M6 2v7a3 3 0 0 0 6 0V2" />
        <path d="M9 2v19" />
      </svg>
    </div>
  );
}

let cachedMenuData: { categories: FoodCategory[]; products: FoodProduct[] } | null = null;
function rememberMenu(menu: { categories: FoodCategory[]; products: FoodProduct[] }) {
  cachedMenuData = menu;
}

export default function OrderFood() {
  const [categories, setCategories] = useState<FoodCategory[]>(() => cachedMenuData?.categories || []);
  const [products, setProducts] = useState<FoodProduct[]>(() => cachedMenuData?.products || []);
  // activeCategory null means "All"
  const [activeCategory, setActiveCategory] = useState<number | null>(null);
  const [dietaryFilter, setDietaryFilter] = useState<"all" | "veg" | "non-veg">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [menuLoading, setMenuLoading] = useState(() => !cachedMenuData || cachedMenuData.products.length === 0);
  const [menuError, setMenuError] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [cartReady, setCartReady] = useState(false);

  // Customer & Seating details
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  // Whether the cafe is taking online orders (staff can pause it; it also closes when no staff
  // screen is open). The server re-checks at checkout, so this only drives the UI.
  const [ordering, setOrdering] = useState<OrderingState>({ open: true, message: "" });
  const [seat, setSeat] = useState("");
  const [seatConfirmed, setSeatConfirmed] = useState(false);

  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [pendingPayment, setPendingPayment] = useState<PendingPayment | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<PendingCheckout | null>(null);
  const [editingSeat, setEditingSeat] = useState(false);
  const [seatDraft, setSeatDraft] = useState("");
  const [seatError, setSeatError] = useState("");
  const [seatLayout, setSeatLayout] = useState<SeatLayout | null>(null);
  const [seatLayoutFailed, setSeatLayoutFailed] = useState(false);

  // The cinema's real seats (Admin › Seat Layout). Customers pick from these.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/seat-layout")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("seat layout"))))
      .then((data: { layout: SeatLayout }) => { if (!cancelled) setSeatLayout(data.layout); })
      .catch(() => { if (!cancelled) setSeatLayoutFailed(true); });
    return () => { cancelled = true; };
  }, []);

  /** Client-side mirror of the server check, for an instant message. */
  function seatProblem(value: string) {
    const basic = validateSeat(value);
    if (basic) return value.trim() ? basic : "Please choose your row and seat.";
    if (seatLayout) {
      const match = matchSeat(seatLayout, value);
      if (!match.ok) return match.error;
    }
    return null;
  }
  const [savingSeat, setSavingSeat] = useState(false);
  const [now, setNow] = useState(0);
  const [otherOrders, setOtherOrders] = useState<OtherOrder[]>([]);
  const [notice, setNotice] = useState("");
  const lastStatusRef = useRef<{ id: number; status: string } | null>(null);

  const cartButtonRef = useRef<HTMLButtonElement>(null);
  const cartCloseRef = useRef<HTMLButtonElement>(null);
  const confirmationCloseRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const confirmingRef = useRef(false);
  const autoResumedRef = useRef(false);

  const searchInputId = useId();

  // Ensure body scroll is never stuck when visiting or leaving food ordering
  useEffect(() => {
    forceUnlockBodyScroll();
    return () => {
      forceUnlockBodyScroll();
    };
  }, []);

  // Restore saved profile & pending states (browser-only storage, so it can only be read after mount)
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      const savedProfile = JSON.parse(localStorage.getItem(customerProfileKey) || "{}");
      if (savedProfile.name && typeof savedProfile.name === "string") setName(savedProfile.name);
      if (savedProfile.phone && typeof savedProfile.phone === "string") setPhone(savedProfile.phone);
      // Seats change with every show, so never pre-fill a previous seat.
      localStorage.setItem(customerProfileKey, JSON.stringify({
        name: typeof savedProfile.name === "string" ? savedProfile.name : "",
        phone: typeof savedProfile.phone === "string" ? savedProfile.phone : "",
      }));
    } catch {
      // Profile storage optional
    }

    try {
      const saved = JSON.parse(localStorage.getItem(pendingPaymentKey) || "null") as PendingPayment | null;
      if (
        saved &&
        Number.isSafeInteger(saved.orderId) &&
        saved.orderId >= 1 &&
        typeof saved.payment?.razorpay_payment_id === "string" &&
        /^pay_[A-Za-z0-9]+$/.test(saved.payment.razorpay_payment_id)
      ) {
        setPendingPayment(saved);
        setStatus("verifying");
      } else if (saved) {
        try {
          localStorage.removeItem(pendingPaymentKey);
        } catch {
          /* Storage optional */
        }
      }
    } catch {
      /* Payment recovery optional */
    }

    try {
      const savedCheckout = JSON.parse(localStorage.getItem(pendingCheckoutKey) || "null") as PendingCheckout | null;
      // Stale or legacy checkouts without createdAt or checkouts older than 45 minutes should not block user
      const isExpired = !savedCheckout?.createdAt || (Date.now() - savedCheckout.createdAt > 45 * 60 * 1000);
      if (
        savedCheckout &&
        !isExpired &&
        typeof savedCheckout.checkoutKey === "string" &&
        savedCheckout.payload?.customerName &&
        savedCheckout.payload?.seat
      ) {
        setPendingCheckout(savedCheckout);
        setName(savedCheckout.payload.customerName);
      } else if (savedCheckout) {
        // Clean up stale or expired checkout from localStorage so it never blocks the user
        try {
          localStorage.removeItem(pendingCheckoutKey);
        } catch {
          /* optional */
        }
      }
    } catch {
      /* Checkout recovery optional */
    }
  }, []);

  /* eslint-enable react-hooks/set-state-in-effect */

  // A payment saved from an earlier visit (e.g. the page reloaded or the connection dropped right
  // after paying) is confirmed automatically, so the customer lands straight on the confirmation.
  useEffect(() => {
    if (!pendingPayment || autoResumedRef.current) return;
    autoResumedRef.current = true;
    const timer = window.setTimeout(() => void confirmPayment(pendingPayment), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPayment]);

  // Poll the customer's orders while any is still open. Polling pauses while the tab is hidden
  // (it refreshes at once on return) and stops when every order is delivered or cancelled.
  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    let settled = false;
    const originalTitle = document.title;
    async function refreshOrderStatus() {
      try {
        const response = await fetch("/api/food-orders/current", { cache: "no-store" });
        if (!response.ok) {
          // No order session (401) or no paid order (404): nothing to watch.
          if (response.status === 401 || response.status === 404) settled = true;
          return;
        }
        const result = (await response.json()) as ConfirmationPayload;
        if (cancelled) return;
        const others = result.otherOrders || [];
        settled = isFinalStatus(result.order.status) && others.every((order) => isFinalStatus(order.status));
        const receivedAt = currentTime();
        setNow(receivedAt);
        setOtherOrders(others);
        const last = lastStatusRef.current;
        if (last && last.id === result.order.id && last.status !== result.order.status) {
          // Tell the customer their order moved on, even if the screen is dimmed or they are on another tab.
          try { navigator.vibrate?.([200, 100, 200]); } catch { /* optional */ }
          const text = orderStatusText[result.order.status] || "Order updated";
          setNotice(`Order #${result.order.id}: ${text}`);
          document.title = `Update: ${text}`;
          window.setTimeout(() => { document.title = originalTitle; setNotice(""); }, 8_000);
        }
        lastStatusRef.current = { id: result.order.id, status: result.order.status };
        setConfirmation((current) => {
          if (current && current.id > result.order.id) return current;
          if (!current || current.id !== result.order.id) return confirmationFrom(result, receivedAt);
          if (current.status === result.order.status && current.seat === result.order.seat) return current;

          // If order transitioned away from pending (staff accepted and KOT printed), close seat editing
          if (current.status === "pending" && result.order.status !== "pending") {
            setEditingSeat(false);
            setSeatError("");
          }

          const isPending = result.order.status === "pending";
          const canEditSeat = typeof result.canEditSeat === "boolean"
            ? result.canEditSeat
            : isPending && current.editDeadline > receivedAt;

          return {
            ...current,
            status: result.order.status,
            seat: result.order.seat,
            items: result.order.items,
            amountPaise: result.order.amountPaise ?? current.amountPaise,
            canEditSeat,
          };
        });
      } catch {
        /* Keep last known */
      }
    }
    let running = false;
    // One poll chain at a time: a check runs, then the next is scheduled only if still needed.
    async function tick() {
      if (running) return;
      running = true;
      await refreshOrderStatus();
      running = false;
      if (cancelled || settled || !confirmation?.id || document.visibilityState === "hidden" || timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void tick();
      }, ORDER_POLL_MS);
    }
    function onVisibility() {
      if (document.visibilityState === "visible" && timer === null && !settled) void tick();
    }
    void tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [confirmation?.id]);

  // Load food menu
  useEffect(() => {
    let cancelled = false;
    async function loadMenu() {
      try {
        const response = await fetch("/api/food-menu");
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load the menu.");
        if (cancelled) return;
        if (data.ordering && typeof data.ordering.open === "boolean") setOrdering(data.ordering);
        if (data.categories && data.products) {
          cachedMenuData = { categories: data.categories, products: data.products };
        }
        setCategories(data.categories || []);
        setProducts(data.products || []);
        // By default show "All" (null), or first category if preferred
        setActiveCategory(null);
        let saved: Record<string, number> = {};
        try {
          saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
        } catch {
          /* Cart storage optional */
        }
        const valid = new Set<string>();
        for (const prod of data.products as FoodProduct[]) {
          for (const variant of prod.variants) {
            if (variant.pricePaise !== null && variant.pricePaise > 0) {
              valid.add(lineKey(prod.id, variant.id));
            }
          }
        }
        const restored: Record<string, number> = {};
        for (const [key, quantity] of Object.entries(saved)) {
          if (valid.has(key) && Number.isInteger(quantity) && quantity > 0 && quantity <= 20) {
            restored[key] = quantity;
          }
        }
        setQuantities(restored);
        setCartReady(true);
      } catch (cause) {
        if (!cancelled) setMenuError(cause instanceof Error ? cause.message : "Unable to load the menu.");
      } finally {
        if (!cancelled) setMenuLoading(false);
      }
    }
    void loadMenu();
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync cart to localStorage and broadcast event
  useEffect(() => {
    if (!cartReady) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(quantities));
      window.dispatchEvent(new Event("storage"));
      const totalCount = Object.values(quantities).reduce((acc, q) => acc + q, 0);
      window.dispatchEvent(new CustomEvent("srimurugan-cart-updated", { detail: totalCount }));
    } catch {
      /* Storage optional */
    }
  }, [quantities, cartReady]);

  // Remember the customer's name and mobile on this device (never the seat).
  useEffect(() => {
    if (!name && !phone) return;
    try {
      localStorage.setItem(customerProfileKey, JSON.stringify({ name: name.trim(), phone: phone.trim() }));
    } catch {
      /* Storage optional */
    }
  }, [name, phone]);

  // Accessibility: Cart modal escape & focus trap
  useEffect(() => {
    if (!cartOpen) return;
    lockBodyScroll();
    const returnFocus = cartButtonRef.current;

    cartCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCartOpen(false);
      keepFocusInside(event, "mobile-cart-title");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unlockBodyScroll();
      window.removeEventListener("keydown", onKeyDown);
      returnFocus?.focus();
    };
  }, [cartOpen]);

  // Seat edit countdown: ticks only while the seat can still be changed.
  const editDeadline = confirmation?.status === "pending" && confirmation.canEditSeat !== false ? confirmation.editDeadline : 0;
  useEffect(() => {
    if (!editDeadline || currentTime() >= editDeadline) return;
    const timer = window.setInterval(() => {
      const time = currentTime();
      setNow(time);
      if (time >= editDeadline) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [editDeadline]);

  // Confirmation dialog escape & focus trap
  useEffect(() => {
    if (!confirmationOpen) return;
    lockBodyScroll();

    confirmationCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmationOpen(false);
      keepFocusInside(event, "order-confirmation-title");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unlockBodyScroll();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [confirmationOpen]);

  // Filtered products list
  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return products.filter((product) => {
      // Category match
      if (activeCategory !== null && product.categoryId !== activeCategory) {
        return false;
      }
      // Dietary match
      // Unmarked items appear in neither filter: someone choosing "Veg" must not get a guess.
      if (dietaryFilter === "veg" && vegSymbolOf(product) !== true) return false;
      if (dietaryFilter === "non-veg" && vegSymbolOf(product) !== false) return false;
      // Search match
      if (query) {
        const matchName = product.name.toLowerCase().includes(query);
        const matchDesc = product.description.toLowerCase().includes(query);
        const matchTag = (product.tag || "").toLowerCase().includes(query);
        const matchVariant = product.variants.some((v) => v.name.toLowerCase().includes(query));
        if (!matchName && !matchDesc && !matchTag && !matchVariant) {
          return false;
        }
      }
      return true;
    });
  }, [products, activeCategory, dietaryFilter, searchQuery]);

  const favourites = useMemo(
    () => products.filter((product) => product.tag && product.variants.some(isPricedVariant)),
    [products]
  );

  // Products grouped by category in one pass (instead of one filter per category).
  const productCountByCategory = useMemo(() => {
    const totals = new Map<number, number>();
    for (const product of products) totals.set(product.categoryId, (totals.get(product.categoryId) || 0) + 1);
    return totals;
  }, [products]);

  const menuSections = useMemo(() => {
    const query = searchQuery.trim();
    if (activeCategory !== null || query) {
      return [{ key: "results", title: query ? `Results for “${query}”` : "", items: filteredProducts }];
    }
    const byCategory = new Map<number, FoodProduct[]>();
    for (const product of filteredProducts) {
      const items = byCategory.get(product.categoryId);
      if (items) items.push(product);
      else byCategory.set(product.categoryId, [product]);
    }
    return categories.flatMap((category) => {
      const items = byCategory.get(category.id);
      return items ? [{ key: String(category.id), title: category.name, items }] : [];
    });
  }, [categories, filteredProducts, activeCategory, searchQuery]);

  // Cart lines in menu order. Derived data is memoised: the page re-renders every second while
  // the seat-change countdown runs, and none of this depends on the clock.
  const cart = useMemo(() => {
    const lines: CartLine[] = [];
    if (Object.keys(quantities).length) {
      for (const product of products) {
        for (const variant of product.variants) {
          const key = lineKey(product.id, variant.id);
          const quantity = quantities[key] || 0;
          if (quantity > 0) lines.push({ product, variant, quantity, key });
        }
      }
    }
    let itemCount = 0;
    let knownTotalPaise = 0;
    let hasUnpricedItems = false;
    for (const line of lines) {
      itemCount += line.quantity;
      knownTotalPaise += (line.variant.pricePaise || 0) * line.quantity;
      if (line.variant.pricePaise === null || line.variant.pricePaise <= 0) hasUnpricedItems = true;
    }
    const selected = lines.map((line) => ({ productId: line.product.id, variantId: line.variant.id, quantity: line.quantity }));
    return {
      lines, itemCount, knownTotalPaise, hasUnpricedItems,
      suggestions: recommendAddOns(categories, products, selected, knownTotalPaise),
      upgrade: recommendVariantUpgrade(products, selected, knownTotalPaise),
    };
  }, [categories, products, quantities]);
  const { lines, itemCount, knownTotalPaise, hasUnpricedItems, suggestions, upgrade } = cart;
  const secondsLeft = confirmation ? Math.max(0, Math.ceil((confirmation.editDeadline - now) / 1000)) : 0;
  const confirmationTotalPaise =
    confirmation?.amountPaise ??
    confirmation?.items?.reduce((sum, item) => sum + (item.unitPricePaise || 0) * item.quantity, 0) ??
    0;

  function clearPendingCheckout() {
    setPendingCheckout(null);
    try {
      localStorage.removeItem(pendingCheckoutKey);
    } catch {
      /* optional */
    }
  }

  // After the server says the menu changed, reload it and drop anything no longer orderable
  // so the customer does not have to hunt for what changed.
  async function refreshMenuAfterChange(): Promise<string> {
    try {
      const response = await fetch(`/api/food-menu?fresh=${currentTime()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.products) return "";
      const fresh = data.products as FoodProduct[];
      const priced = new Map<string, { name: string; pricePaise: number }>();
      for (const prod of fresh) {
        for (const variant of prod.variants) {
          if (variant.pricePaise !== null && variant.pricePaise > 0) priced.set(lineKey(prod.id, variant.id), { name: prod.name, pricePaise: variant.pricePaise });
        }
      }
      const removed: string[] = [];
      const priceChanged: string[] = [];
      for (const line of lines) {
        const match = priced.get(line.key);
        if (!match) removed.push(line.product.name);
        else if (match.pricePaise !== line.variant.pricePaise) priceChanged.push(match.name);
      }
      rememberMenu({ categories: data.categories, products: fresh });
      setCategories(data.categories || []);
      setProducts(fresh);
      setQuantities((current) => Object.fromEntries(Object.entries(current).filter(([key]) => priced.has(key))));
      const parts: string[] = [];
      if (removed.length) parts.push(`${[...new Set(removed)].join(", ")} ${removed.length === 1 ? "is" : "are"} no longer available and ${removed.length === 1 ? "was" : "were"} removed from your cart.`);
      if (priceChanged.length) parts.push(`Price updated for ${[...new Set(priceChanged)].join(", ")}. Please review your cart.`);
      return parts.join(" ");
    } catch {
      return "";
    }
  }

  function changeQuantity(productId: number, variantId: string, change: number) {
    const key = lineKey(productId, variantId);
    setStatus("idle");
    setQuantities((current) => {
      const newQty = Math.max(0, Math.min(20, (current[key] || 0) + change));
      const next = { ...current, [key]: newQty };
      if (newQty === 0) delete next[key];
      return next;
    });
  }

  function clearCart() {
    setStatus("idle");
    setQuantities({});
  }

  function applyUpgrade(productId: number, fromId: string, toId: string) {
    setStatus("idle");
    setQuantities((current) => ({
      ...current,
      [lineKey(productId, toId)]: current[lineKey(productId, fromId)] || 1,
      [lineKey(productId, fromId)]: 0,
    }));
  }

  function showConfirmation(result: ConfirmationPayload) {
    const receivedAt = currentTime();
    setConfirmation(confirmationFrom(result, receivedAt));
    setNow(receivedAt);
    setSeatDraft(result.order.seat);
    setEditingSeat(false);
    setSeatError("");
    setQuantities({});
    setSeatConfirmed(false);
    setCartOpen(false);
    setConfirmationOpen(true);
    setStatus("idle");
    setPendingPayment(null);
    try {
      localStorage.removeItem(pendingPaymentKey);
    } catch {
      /* optional */
    }
    setPendingCheckout(null);
    try {
      localStorage.removeItem(pendingCheckoutKey);
    } catch {
      /* optional */
    }
    submittingRef.current = false;
  }

  // Called as soon as Razorpay reports success. The money is already taken, so never show the
  // customer an error for a temporary problem: keep confirming quietly (signed callback first,
  // then a server-side Razorpay lookup) until the order is confirmed.
  async function confirmPayment(pending: PendingPayment) {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    const withKey: PendingPayment = { ...pending, checkoutKey: pending.checkoutKey || pendingCheckout?.checkoutKey };
    setPendingPayment(withKey);
    try {
      localStorage.setItem(pendingPaymentKey, JSON.stringify(withKey));
    } catch {
      /* optional */
    }
    setStatus("verifying");
    setError("");
    let lastMessage = "";
    try {
      for (const delay of CONFIRM_RETRY_DELAYS) {
        if (delay) await wait(delay * 1000);
        try {
          const verification = await fetch("/api/food-orders/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId: withKey.orderId, ...withKey.payment }),
          });
          const verified = await verification.json();
          if (verification.ok) {
            showConfirmation(verified);
            return;
          }
          lastMessage = verified.error || "";
        } catch {
          lastMessage = ""; // Network problem (e.g. connection dropped): just try again.
        }
        // Fallback: ask the server to look the payment up at Razorpay directly.
        if (withKey.checkoutKey) {
          try {
            const result = await checkoutStatus({ checkoutKey: withKey.checkoutKey, payload: { customerName: "", seat: "", items: [] } });
            if (result === "paid") return;
          } catch {
            /* keep retrying */
          }
        }
      }
      setError(
        `${lastMessage || "We received your payment but couldn’t confirm the order yet."} Payment ID: ${withKey.payment.razorpay_payment_id}. Please do not pay again. Tap “Check again” or show this ID to the cafe staff.`
      );
      setStatus("error");
    } finally {
      confirmingRef.current = false;
      submittingRef.current = false;
    }
  }

  function savePendingCheckout(attempt: PendingCheckout) {
    const withTimestamp = { ...attempt, createdAt: attempt.createdAt || currentTime() };
    setPendingCheckout(withTimestamp);
    try {
      localStorage.setItem(pendingCheckoutKey, JSON.stringify(withTimestamp));
    } catch {
      /* optional */
    }
  }

  async function checkoutStatus(attempt: PendingCheckout): Promise<CheckoutDetails | "paid" | null> {
    const response = await fetch("/api/food-orders/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checkoutKey: attempt.checkoutKey }),
    });
    const result = await response.json();
    if (response.status === 404) return null;
    if (response.status === 410 || result.expired || result.cancelled) {
      setPendingCheckout(null);
      try {
        localStorage.removeItem(pendingCheckoutKey);
      } catch {
        /* optional */
      }
      throw new Error(result.error || "Earlier checkout expired. Please start a fresh order.");
    }
    if (response.status === 202) throw new Error("Checkout is still being prepared. Please retry in a moment.");
    noteOrderingClosed(result);
    if (!response.ok) throw new Error(result.error || "Could not check payment status.");
    if (result.paymentStatus === "paid") {
      showConfirmation(result);
      return "paid";
    }
    return result as CheckoutDetails;
  }

  /** The server refused because ordering closed meanwhile: reflect it in the page. */
  function noteOrderingClosed(result: { orderingClosed?: boolean; error?: string } | null) {
    if (!result?.orderingClosed) return false;
    setOrdering({ open: false, message: result.error || "Online food ordering is closed right now." });
    return true;
  }

  async function openCheckout(details: CheckoutDetails, customerName: string, checkoutKey: string, customerPhone = "") {
    const Razorpay = await loadRazorpayCheckout();
    let paymentCallbackStarted = false;
    let paymentFailed = false;
    const checkout = new Razorpay({
      key: details.keyId,
      amount: details.amountPaise,
      currency: details.currency,
      name: "Sri Murugan Cinema",
      description: `Cafe order #${details.orderId}`,
      order_id: details.razorpayOrderId,
      prefill: { name: customerName, ...(customerPhone ? { contact: `+91${customerPhone}` } : {}) },
      theme: { color: "#ae7820" },
      handler: async (payment: RazorpayResponse) => {
        paymentCallbackStarted = true;
        await confirmPayment({ orderId: details.orderId, payment, checkoutKey });
      },
      modal: {
        ondismiss: () => {
          if (!paymentCallbackStarted && !paymentFailed) {
            submittingRef.current = false;
            setError("Payment window closed. If money was deducted, tap “Continue payment” below. We will confirm it and you will not be charged twice.");
            setStatus("error");
            // Silently check whether the payment actually went through (e.g. UPI app completed it).
            void checkoutStatus({ checkoutKey, payload: { customerName, seat: "", items: [] } }).catch(() => undefined);
          }
        },
      },
    });
    checkout.on("payment.failed", () => {
      paymentFailed = true;
      submittingRef.current = false;
      setError("Payment failed. Retry in checkout or check payment status before trying again.");
      setStatus("error");
    });
    setStatus("paying");
    checkout.open();
  }

  async function resumeCheckout() {
    if (!pendingCheckout || submittingRef.current) return;
    submittingRef.current = true;
    setStatus("submitting");
    setError("");
    try {
      let details = await checkoutStatus(pendingCheckout);
      if (details === "paid") return;
      if (!details && !pendingCheckout.checkout) {
        const response = await fetch("/api/food-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...pendingCheckout.payload, checkoutKey: pendingCheckout.checkoutKey }),
        });
        const result = await response.json();
        if (response.status === 202) throw new Error("Checkout is still being prepared. Please retry in a moment.");
        noteOrderingClosed(result);
        if (!response.ok) throw new Error(result.error || "Please try again.");
        details = result as CheckoutDetails;
      }
      if (!details) {
        submittingRef.current = false;
        return;
      }
      savePendingCheckout({ ...pendingCheckout, checkout: details });
      await openCheckout(details, pendingCheckout.payload.customerName, pendingCheckout.checkoutKey, pendingCheckout.payload.customerPhone);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not resume checkout.";
      if (
        message.includes("menu has changed") ||
        message.includes("menu changed") ||
        message.includes("expired") ||
        message.includes("cancelled")
      ) {
        setPendingCheckout(null);
        try {
          localStorage.removeItem(pendingCheckoutKey);
        } catch {
          /* optional */
        }
      }
      setError(message);
      setStatus("error");
      submittingRef.current = false;
    }
  }

  async function abandonCheckout() {
    if (!pendingCheckout || submittingRef.current) return;
    submittingRef.current = true;
    setStatus("submitting");
    try {
      const details = await checkoutStatus(pendingCheckout);
      if (details === "paid") return;
      clearPendingCheckout();
      setError("");
      setStatus("idle");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      if (/expired|cancelled/i.test(message)) {
        // The server confirmed this checkout is dead (checkoutStatus already cleared it).
        setError("");
        setStatus("idle");
      } else {
        // Could not verify whether this checkout was paid, so keep it rather than risk a double payment.
        setError("We could not confirm whether that payment went through. Check your connection and try again before starting a new order.");
        setStatus("error");
      }
    } finally {
      submittingRef.current = false;
    }
  }

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !itemCount ||
      hasUnpricedItems ||
      knownTotalPaise < 100 ||
      submittingRef.current ||
      pendingPayment ||
      pendingCheckout ||
      !ordering.open
    ) {
      return;
    }
    if (!name.trim()) {
      setError("Please enter your name for the order.");
      setStatus("error");
      return;
    }
    const invalidSeat = seatProblem(seat);
    if (invalidSeat) {
      setError(invalidSeat);
      setStatus("error");
      return;
    }
    const mobile = normalizeIndianMobile(phone);
    if (mobile === null) {
      setError("Enter a valid 10-digit mobile number, or leave it blank.");
      setStatus("error");
      return;
    }
    if (!seatConfirmed) {
      setError("Please tick “I verified my seat number” before paying.");
      setStatus("error");
      return;
    }
    submittingRef.current = true;
    setStatus("submitting");
    setError("");
    try {
      await loadRazorpayCheckout();
      const attempt: PendingCheckout = {
        checkoutKey: crypto.randomUUID(),
        payload: {
          customerName: name.trim(),
          customerPhone: mobile,
          seat: normalizeSeat(seat),
          items: lines.map(({ product, variant, quantity }) => ({
            productId: product.id,
            variantId: variant.id,
            quantity,
          })),
        },
      };
      savePendingCheckout(attempt);
      const response = await fetch("/api/food-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...attempt.payload, checkoutKey: attempt.checkoutKey }),
      });
      const result = await response.json();
      if (response.status === 202) throw new Error("Checkout is still being prepared. Please retry in a moment.");
      if (noteOrderingClosed(result)) {
        // Refused before any order was created, so there is nothing to resume.
        clearPendingCheckout();
        throw new Error(result.error);
      }
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) {
          // The server rejected this order outright, so there is nothing to resume or pay.
          clearPendingCheckout();
          if (result.menuChanged) {
            const summary = await refreshMenuAfterChange();
            throw new Error(summary || result.error || "The menu changed. Please review your cart.");
          }
        }
        throw new Error(result.error || "Please try again.");
      }
      const details = result as CheckoutDetails;
      savePendingCheckout({ ...attempt, checkout: details });
      await openCheckout(details, attempt.payload.customerName, attempt.checkoutKey, mobile);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Please try again.");
      setStatus("error");
      submittingRef.current = false;
    }
  }

  async function saveSeat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmation || confirmation.status !== "pending" || secondsLeft === 0 || savingSeat) return;
    const invalidSeat = seatProblem(seatDraft);
    if (invalidSeat) {
      setSeatError(invalidSeat);
      return;
    }
    setSavingSeat(true);
    setSeatError("");
    try {
      const response = await fetch(`/api/food-orders/${confirmation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seat: normalizeSeat(seatDraft), editToken: confirmation.editToken }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          // Staff accepted the order while customer was editing
          setConfirmation((current) =>
            current ? { ...current, status: result.status || "preparing", canEditSeat: false } : current
          );
          setEditingSeat(false);
        }
        throw new Error(result.error || "Please try again.");
      }
      setConfirmation((current) => (current ? { ...current, seat: result.order.seat } : current));
      setSeat(result.order.seat);
      setEditingSeat(false);
    } catch (cause) {
      setSeatError(cause instanceof Error ? cause.message : "Please try again.");
    } finally {
      setSavingSeat(false);
    }
  }

  const orderForm = (mobile: boolean) => (
    <form onSubmit={submitOrder} className="space-y-4">
      {/* Customer Name */}
      <label className="block text-xs font-bold text-foreground">
        Your Name <span className="text-gold">*</span>
        <input
          required
          maxLength={120}
          autoComplete="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Name for the order"
          className="order-input"
        />
      </label>

      {/* Mobile (optional) */}
      <label className="block text-xs font-bold text-foreground">
        Mobile Number <span className="font-normal text-muted">(optional)</span>
        <input
          type="tel"
          inputMode="numeric"
          maxLength={16}
          autoComplete="tel-national"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          placeholder="10-digit mobile, so we can reach you"
          className="order-input"
        />
      </label>

      {/* Seat number */}
      <div>
        <label className="block text-xs font-bold text-foreground">
          Seat Number <span className="text-gold">*</span>
        </label>
        
        <div className="mt-1">
          <SeatPicker
            layout={seatLayout}
            failed={seatLayoutFailed}
            value={seat}
            onChange={(code) => {
              setSeat(code);
              setSeatConfirmed(false);
            }}
          />
        </div>
      </div>

      {/* Reassuring note */}
      <div className="rounded-xl border border-surface-border bg-surface/60 p-3 text-[0.7rem] leading-relaxed text-muted">
        <p className="flex items-center gap-1.5 font-bold text-foreground">
          <svg className="h-4 w-4 text-gold shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          <span>In-Seat Service Guarantee</span>
        </p>
        <p className="mt-1">
          Our cinema staff will locate your seat and hand-deliver your order warm and fresh. Please verify your seat number before paying.
        </p>
      </div>

      <label className="flex items-start gap-2.5 text-xs font-semibold leading-5 text-foreground/90">
        <input
          type="checkbox"
          required
          checked={seatConfirmed}
          onChange={(event) => setSeatConfirmed(event.target.checked)}
          className="mt-1 h-4 w-4 rounded accent-[#b45309]"
        />
        <span>I verified my seat number before paying.</span>
      </label>

      <p className="text-[0.68rem] leading-4 text-muted">
        By paying, you acknowledge our{" "}
        <Link href="/terms-and-conditions" className="text-gold underline underline-offset-2" target="_blank" rel="noopener noreferrer">
          Terms
        </Link>
        ,{" "}
        <Link href="/cancellation-policy" className="text-gold underline underline-offset-2" target="_blank" rel="noopener noreferrer">
          Cancellation Policy
        </Link>
        , and{" "}
        <Link href="/refund-policy" className="text-gold underline underline-offset-2" target="_blank" rel="noopener noreferrer">
          Refund Policy
        </Link>
        .
      </p>

      {!ordering.open && (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-center text-xs font-semibold text-amber-800">
          {ordering.message}
        </p>
      )}

      {/* Submit Button */}
      <button
        type="submit"
        disabled={
          !ordering.open ||
          !itemCount ||
          hasUnpricedItems ||
          knownTotalPaise < 100 ||
          !!pendingPayment ||
          !!pendingCheckout ||
          status === "submitting" ||
          status === "paying" ||
          status === "verifying"
        }
        className="btn-gold min-h-12 w-full justify-center shadow-lg transition-transform active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
      >
        {status === "submitting" ? (
          "Preparing checkout…"
        ) : status === "paying" ? (
          "Complete payment…"
        ) : status === "verifying" ? (
          "Confirming payment…"
        ) : (
          <span className="flex items-center gap-2">
            <span>{itemCount ? `Pay ${formatPrice(knownTotalPaise)}` : "Add items to order"}</span>
            {itemCount > 0 && <Icon name="arrowRight" className="h-4 w-4" />}
          </span>
        )}
      </button>

      {/* Payment methods badge */}
      <div className="flex items-center justify-center gap-2 pt-1 text-[0.65rem] text-muted">
        <svg className="h-3.5 w-3.5 text-gold" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        <span>Accepted: UPI · GPay · PhonePe · Cards · NetBanking</span>
      </div>

      {pendingPayment && (
        <button
          type="button"
          onClick={() => void confirmPayment(pendingPayment)}
          disabled={status === "verifying"}
          hidden={status === "verifying"}
          className="min-h-11 w-full rounded-lg border border-gold px-4 text-sm font-bold text-gold disabled:opacity-50"
        >
          Check again
        </button>
      )}

      {pendingCheckout && !pendingPayment && (
        <div className="rounded-xl border border-gold/35 bg-surface p-3 text-xs text-foreground">
          <p className="font-bold text-foreground">Your payment isn’t finished yet</p>
          <p className="mt-1 text-muted">
            Seat {pendingCheckout.payload.seat}
            {pendingCheckout.checkout ? ` · ${formatPrice(pendingCheckout.checkout.amountPaise)}` : ""}. Tap “Continue payment” to finish it. If money was already deducted, we’ll confirm it without charging you again.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={status === "submitting" || status === "verifying" || status === "paying"}
              onClick={() => void resumeCheckout()}
              className="min-h-10 rounded-lg bg-gold px-3 font-bold text-slate-950 disabled:opacity-50"
            >
              Continue payment
            </button>
            <button
              type="button"
              disabled={status === "submitting" || status === "verifying" || status === "paying"}
              onClick={() => void abandonCheckout()}
              className="min-h-10 rounded-lg border border-gold/60 px-3 font-bold text-gold hover:bg-gold/10 disabled:opacity-50"
            >
              Discard &amp; start over
            </button>
          </div>
        </div>
      )}

      {status === "error" && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-center text-xs text-red-400 font-medium">
          {error}
        </p>
      )}

      {mobile && (
        <button
          type="button"
          onClick={() => setCartOpen(false)}
          className="w-full py-2 text-sm font-semibold text-gold"
        >
          Continue browsing menu
        </button>
      )}
    </form>
  );

  const cartContents = () => (
    <>
      {lines.length ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>{itemCount} {itemCount === 1 ? "item" : "items"} in cart</span>
            <button
              type="button"
              onClick={clearCart}
              className="text-xs font-semibold text-muted hover:text-red-700 hover:underline"
            >
              Clear all
            </button>
          </div>

          <ul className="space-y-2.5">
            {lines.map(({ product, variant, quantity, key }) => (
              <li key={key} className="flex items-center gap-3 rounded-xl border border-surface-border bg-surface p-2.5">
                <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-surface" aria-hidden="true">
                  <ProductImage product={product} sizes="48px" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold text-foreground">{product.name}</span>
                  <span className="block text-[0.7rem] text-muted">
                    {variant.name} · {formatPrice(variant.pricePaise)}
                  </span>
                </span>
                <span className="flex items-center rounded-lg border border-surface-border bg-card">
                  <button
                    type="button"
                    onClick={() => changeQuantity(product.id, variant.id, -1)}
                    aria-label={`Remove one ${product.name} ${variant.name}`}
                    className="flex min-h-9 min-w-8 items-center justify-center text-base font-bold text-gold transition hover:bg-gold/10 active:scale-95"
                  >
                    −
                  </button>
                  <span className="w-5 text-center text-xs font-bold">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => changeQuantity(product.id, variant.id, 1)}
                    aria-label={`Add one ${product.name} ${variant.name}`}
                    className="flex min-h-9 min-w-8 items-center justify-center text-base font-bold text-gold transition hover:bg-gold/10 active:scale-95"
                  >
                    +
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-gold/30 bg-surface/50 p-7 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gold/10 text-gold">
            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
              <path d="M15 2v19" />
              <path d="M6 2v7a3 3 0 0 0 6 0V2" />
              <path d="M9 2v19" />
            </svg>
          </div>
          <p className="mt-2 text-sm font-bold text-foreground">Your cart is empty</p>
          <p className="mt-1 text-xs text-muted">Add butter popcorn, hot puffs, sandwiches, or drinks to get started.</p>
        </div>
      )}

      {/* Bill Breakdown */}
      {lines.length > 0 && !hasUnpricedItems && (
        <div className="mt-5 space-y-1.5 border-t border-surface-border pt-4 text-xs">
          <div className="flex justify-between text-muted">
            <span>Item Subtotal</span>
            <span>{formatPrice(knownTotalPaise)}</span>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>Delivery to your seat</span>
            <span className="font-bold">FREE</span>
          </div>
          <div className="flex justify-between border-t border-surface-border pt-2 text-sm font-bold text-foreground">
            <span>Total to pay</span>
            <span className="text-base text-gold">{formatPrice(knownTotalPaise)}</span>
          </div>
        </div>
      )}

      {hasUnpricedItems && <p className="mt-2 text-xs text-red-700">Remove items without a price before checkout.</p>}

      {upgrade && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-gold/35 bg-amber-50/70 p-3">
          <div>
            <p className="flex items-center gap-1 text-xs font-bold text-foreground">
              <svg className="h-3.5 w-3.5 text-gold shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
              </svg>
              <span>More for your money</span>
            </p>
            <p className="mt-0.5 text-xs text-muted">
              Upgrade {upgrade.product.name} to {upgrade.to.name} for only {formatPrice(upgrade.additionalPaise)} more.
            </p>
          </div>
          <button
            type="button"
            onClick={() => applyUpgrade(upgrade.product.id, upgrade.from.id, upgrade.to.id)}
            className="min-h-9 shrink-0 rounded-lg border border-gold bg-gold/10 px-3 text-xs font-bold text-gold hover:bg-gold hover:text-white"
          >
            Upgrade
          </button>
        </div>
      )}

      {suggestions.length > 0 && (
        <div className="mt-5 border-t border-surface-border pt-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Recommended Pairings</h3>
          <div className="mt-2.5 space-y-2">
            {suggestions.map(({ product, variant, reason }) => (
              <div key={product.id} className="flex items-center gap-2.5 rounded-xl border border-surface-border bg-surface p-2">
                <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-surface" aria-hidden="true">
                  <ProductImage product={product} sizes="40px" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold text-foreground">{product.name}</span>
                  <span className="block text-[0.65rem] text-muted">
                    {reason} · {formatPrice(variant.pricePaise)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => changeQuantity(product.id, variant.id, 1)}
                  aria-label={`Add suggested ${product.name} ${variant.name}`}
                  className="min-h-8 rounded-lg border border-gold/50 bg-gold/10 px-2.5 text-xs font-bold text-gold hover:bg-gold hover:text-white"
                >
                  + Add
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );

  // ── Menu presentation helpers ──
  const showFavourites = favourites.length >= 2 && !searchQuery.trim() && activeCategory === null && dietaryFilter === "all";

  // ADD button, or a − n + stepper once the item is in the cart.
  function addControl(product: FoodProduct, variant: FoodProduct["variants"][number], size: "lg" | "sm" = "lg") {
    const quantity = quantities[lineKey(product.id, variant.id)] || 0;
    const label = `${product.name}${product.variants.length > 1 ? ` ${variant.name}` : ""}`;
    const height = size === "lg" ? "h-9" : "h-8";
    if (!isPricedVariant(variant)) {
      return <span className={`inline-flex ${height} items-center rounded-lg bg-surface px-3 text-xs font-semibold text-muted`}>Unavailable</span>;
    }
    if (quantity === 0) {
      return (
        <button
          type="button"
          onClick={() => changeQuantity(product.id, variant.id, 1)}
          aria-label={`Add ${label}`}
          className={`inline-flex ${height} min-w-[5.5rem] items-center justify-center rounded-lg border border-gold/40 bg-white px-4 text-[0.8125rem] font-extrabold uppercase tracking-wide text-gold shadow-md transition hover:bg-amber-50 active:scale-95`}
        >
          Add
        </button>
      );
    }
    return (
      <div className={`inline-flex ${height} min-w-[5.5rem] items-center justify-between rounded-lg bg-gold text-white shadow-md`}>
        <button type="button" onClick={() => changeQuantity(product.id, variant.id, -1)} aria-label={`Remove one ${label}`} className="flex h-full w-9 items-center justify-center text-lg font-bold active:scale-90">
          −
        </button>
        <span className="min-w-6 text-center text-sm font-extrabold tabular-nums" aria-live="polite">{quantity}</span>
        <button type="button" onClick={() => changeQuantity(product.id, variant.id, 1)} aria-label={`Add one more ${label}`} className="flex h-full w-9 items-center justify-center text-lg font-bold active:scale-90">
          +
        </button>
      </div>
    );
  }

  function vegMark(product: FoodProduct) {
    // Desserts and beverages may have no symbol (e.g. not yet checked for egg): show none, never a guess.
    const isVeg = vegSymbolOf(product);
    if (isVeg === null) return null;
    return (
      <span
        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] bg-white ${isVeg ? "border-emerald-600" : "border-red-600"}`}
        title={isVeg ? "Vegetarian" : "Non-vegetarian"}
      >
        <span className={`h-2 w-2 rounded-full ${isVeg ? "bg-emerald-600" : "bg-red-600"}`} />
        <span className="sr-only">{isVeg ? "Vegetarian" : "Non-vegetarian"}</span>
      </span>
    );
  }

  function productCard(product: FoodProduct) {
    const priced = product.variants.filter(isPricedVariant);
    const single = product.variants.length === 1 ? product.variants[0] : null;
    const inCart = product.variants.reduce((sum, v) => sum + (quantities[lineKey(product.id, v.id)] || 0), 0);
    const lowest = priced.length ? Math.min(...priced.map((v) => v.pricePaise as number)) : null;
    return (
      <article
        key={product.id}
        className={`group flex gap-3 rounded-2xl border bg-card p-3 transition hover:shadow-md sm:gap-4 sm:p-4 ${inCart > 0 ? "border-gold/50 ring-1 ring-gold/20" : "border-surface-border"}`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {vegMark(product)}
            {product.tag && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[0.7rem] font-bold text-amber-800"><Icon name="star" filled className="h-3 w-3" />{product.tag}</span>
            )}
          </div>
          <h3 className="mt-1 text-[0.9375rem] font-semibold leading-snug text-foreground">{product.name}</h3>
          <p className="mt-0.5 text-sm font-bold text-foreground">
            {single ? formatPrice(single.pricePaise) : lowest !== null ? `from ${formatPrice(lowest)}` : formatPrice(null)}
          </p>
          {product.description && <p className="mt-1 line-clamp-2 text-[0.8125rem] leading-relaxed text-muted">{product.description}</p>}
          {!single && (
            <ul className="mt-3 space-y-2">
              {product.variants.map((variant) => (
                <li key={variant.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface px-3 py-1.5">
                  <span className="text-sm font-medium text-foreground">
                    {variant.name} <span className="font-bold">{formatPrice(variant.pricePaise)}</span>
                  </span>
                  {addControl(product, variant, "sm")}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="relative w-24 shrink-0 self-start sm:w-28">
          <div className="relative aspect-square overflow-hidden rounded-xl bg-surface">
            <ProductImage product={product} sizes="112px" />
          </div>
          {single && <div className="absolute inset-x-0 -bottom-3 flex justify-center">{addControl(product, single)}</div>}
        </div>
      </article>
    );
  }

  function favouriteCard(product: FoodProduct) {
    const variant = product.variants.find(isPricedVariant)!;
    return (
      <article key={`fav-${product.id}`} className="group w-40 shrink-0 overflow-hidden rounded-2xl border border-surface-border bg-card shadow-sm sm:w-48">
        <div className="relative aspect-[4/3] bg-surface">
          <ProductImage product={product} sizes="208px" />
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[0.7rem] font-bold text-amber-800 shadow-sm"><Icon name="star" filled className="h-3 w-3" />{product.tag}</span>
        </div>
        <div className="p-3">
          <div className="flex items-center gap-1.5">
            {vegMark(product)}
            <h3 className="truncate text-sm font-semibold text-foreground">{product.name}</h3>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-foreground">{formatPrice(variant.pricePaise)}</span>
            {addControl(product, variant, "sm")}
          </div>
        </div>
      </article>
    );
  }

  return (
    <>
      <section id="order-food" className="relative min-h-screen bg-background pb-32 pt-6 sm:pt-8 lg:pb-24">
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Compact header: get customers to the menu fast */}
          <div className="mb-5 sm:mb-6">
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-3xl">Order food to your seat</h1>
            <p className="mt-1 text-sm text-muted sm:text-base">Pick snacks, pay online, and we bring them to your seat.</p>
            <ul className="no-scrollbar touch-scroll-x mt-3 flex gap-2 overflow-x-auto text-xs font-semibold text-foreground sm:text-sm" aria-label="Why order here">
              {([
                ["seat", "Delivered to your seat"],
                ["clock", "Skip the counter queue"],
                ["lock", "Pay by UPI or card"],
                ["leaf", "Veg items clearly marked"],
              ] as const).map(([icon, label]) => (
                <li key={label} className="flex shrink-0 items-center gap-1.5 rounded-full border border-surface-border bg-surface px-3 py-1.5">
                  <Icon name={icon} className={`h-3.5 w-3.5 ${icon === "leaf" ? "text-emerald-600" : "text-gold"}`} />
                  {label}
                </li>
              ))}
            </ul>
          </div>

          <div aria-live="polite" className="sr-only">{notice}</div>
          {notice && (
            <p className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-600/30 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800"><Icon name="bell" className="h-4 w-4" />{notice}</p>
          )}

          {/* Your order: live status + earlier orders. Stacks cleanly on narrow phones. */}
          {confirmation && (() => {
            const status = confirmation.status;
            const tone =
              status === "cancelled" ? "bg-red-50 text-red-700 ring-red-200"
              : status === "completed" ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
              : status === "preparing" ? "bg-blue-50 text-blue-700 ring-blue-200"
              : "bg-amber-50 text-amber-800 ring-amber-200";
            const pill = status === "cancelled" ? "Cancelled" : status === "completed" ? "Delivered" : status === "preparing" ? "Preparing" : "Received";
            const stepIndex = orderStatusSteps.indexOf(status);
            const itemTotal = confirmation.items.reduce((sum, item) => sum + item.quantity, 0);
            return (
              <section role="status" aria-label="Your order" className="mb-6 rounded-2xl border border-surface-border bg-card p-4 shadow-sm sm:p-5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold text-muted">Your order <span className="text-foreground">#{confirmation.id}</span></p>
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${tone}`}>
                    {(status === "pending" || status === "preparing") && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
                    {pill}
                  </span>
                </div>
                <h2 className="mt-2 text-lg font-bold leading-snug text-foreground sm:text-xl">{orderStatusText[status] || "Order received"}</h2>
                {orderStatusHint[status] && (
                  <p className={`mt-1 text-sm ${status === "cancelled" ? "font-semibold text-red-700" : "text-muted"}`}>{orderStatusHint[status]}</p>
                )}

                {status !== "cancelled" && (
                  <ol className="mt-4 grid grid-cols-3 gap-1.5" aria-label="Order progress">
                    {[["pending", "Received"], ["preparing", "Preparing"], ["completed", "Delivered"]].map(([key, label], idx) => {
                      const done = stepIndex >= idx;
                      return (
                        <li key={key} className="min-w-0">
                          <span className={`block h-1.5 rounded-full ${done ? "bg-gold" : "bg-surface-border"}`} />
                          <span className={`mt-1.5 block truncate text-xs ${done ? "font-semibold text-foreground" : "text-muted"}`}>{label}</span>
                        </li>
                      );
                    })}
                  </ol>
                )}

                <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
                  <div className="min-w-0 rounded-xl bg-surface px-3 py-2">
                    <dt className="text-xs text-muted">Seat</dt>
                    <dd className="truncate font-bold text-foreground">{confirmation.seat}</dd>
                  </div>
                  <div className="min-w-0 rounded-xl bg-surface px-3 py-2">
                    <dt className="text-xs text-muted">Paid · {itemTotal} {itemTotal === 1 ? "item" : "items"}</dt>
                    <dd className="truncate font-bold text-foreground">{formatPrice(confirmationTotalPaise)}</dd>
                  </div>
                </dl>
                {status === "pending" && secondsLeft > 0 && (
                  <p className="mt-2 text-xs text-muted">Wrong seat? You can change it for <strong className="text-foreground">{formatCountdown(secondsLeft)}</strong> in order details.</p>
                )}

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmationOpen(true)}
                    className="min-h-11 whitespace-nowrap rounded-xl border border-surface-border bg-card px-2 text-sm font-bold text-foreground hover:border-gold hover:text-gold"
                  >
                    View details
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmationOpen(false);
                      document.getElementById(searchInputId)?.scrollIntoView({ behavior: "smooth", block: "center" });
                    }}
                    className="min-h-11 whitespace-nowrap rounded-xl bg-gold px-2 text-sm font-bold text-white hover:bg-gold-dark"
                  >
                    Order more
                  </button>
                </div>

                {otherOrders.length > 0 && (
                  <div className="mt-4 border-t border-surface-border pt-3">
                    <p className="text-xs font-semibold text-muted">Earlier orders</p>
                    <ul className="mt-2 divide-y divide-surface-border">
                      {otherOrders.map((order) => (
                        <li key={order.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                          <span className="min-w-0 text-foreground">
                            <span className="block truncate">
                              <strong>#{order.id}</strong>
                              <span className="text-muted"> · {order.itemCount} {order.itemCount === 1 ? "item" : "items"}{order.amountPaise ? ` · ${formatPrice(order.amountPaise)}` : ""}</span>
                            </span>
                            {order.status === "cancelled" && <span className="block text-xs text-red-700">Ask theatre staff for a refund</span>}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${
                              order.status === "cancelled" ? "bg-red-50 text-red-700"
                              : order.status === "completed" ? "bg-emerald-50 text-emerald-700"
                              : order.status === "preparing" ? "bg-blue-50 text-blue-700"
                              : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            {order.status === "cancelled" ? "Cancelled" : order.status === "completed" ? "Delivered" : order.status === "preparing" ? "Preparing" : "Received"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            );
          })()}

          {menuError && (
            <p role="alert" className="mb-8 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-700">
              {menuError}{" "}
              <button type="button" onClick={() => window.location.reload()} className="ml-2 font-bold underline">
                Try again
              </button>
            </p>
          )}

          {!ordering.open && !menuError && (
            <p role="status" className="mb-8 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
              {ordering.message} You can still browse the menu.
            </p>
          )}

          {/* Main Layout: Products Grid + Sticky Cart Sidebar */}
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_370px] lg:items-start xl:gap-10">
            {/* Products Column */}
            <div className="min-w-0">
              {/* Search & Filter Header ("contents" so the filter bar stays pinned while scrolling the menu) */}
              <div className="contents">
                {/* Search Bar */}
                <div className="relative mb-4">
                  <label htmlFor={searchInputId} className="sr-only">
                    Search cafe menu
                  </label>
                  <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-muted">
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                  </span>
                  <input
                    id={searchInputId}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search for popcorn, coffee, burgers…"
                    className="block w-full rounded-2xl border border-surface-border bg-card py-3 pl-10 pr-10 text-sm text-foreground shadow-sm transition placeholder:text-muted focus:border-gold focus:outline-none focus:ring-2 focus:ring-gold/20"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search"
                      className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-muted hover:text-foreground"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                      </svg>
                    </button>
                  )}
                </div>

                {/* Categories & Dietary Filter Bar */}
                <div className="sticky top-[68px] z-30 -mx-4 mb-6 border-y border-surface-border bg-card/95 px-4 py-2.5 shadow-sm backdrop-blur sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-2xl lg:border">
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                    {/* Category tabs */}
                    <div className="touch-scroll-x no-scrollbar flex gap-1.5 overflow-x-auto pb-1 sm:pb-0" aria-label="Menu categories">
                      <button
                        type="button"
                        onClick={() => setActiveCategory(null)}
                        className={`min-h-9 shrink-0 rounded-full px-4 text-xs font-bold transition ${
                          activeCategory === null
                            ? "bg-gold text-white shadow-sm"
                            : "border border-surface-border bg-card text-foreground font-semibold hover:border-gold/60"
                        }`}
                      >
                        All Items ({products.length})
                      </button>
                      {categories.map((category) => {
                        const count = productCountByCategory.get(category.id) || 0;
                        return (
                          <button
                            key={category.id}
                            type="button"
                            onClick={() => setActiveCategory(category.id)}
                            className={`min-h-9 shrink-0 rounded-full px-4 text-xs font-bold transition ${
                              activeCategory === category.id
                                ? "bg-gold text-white shadow-sm"
                                : "border border-surface-border bg-card text-foreground font-semibold hover:border-gold/60"
                            }`}
                          >
                            {category.name} ({count})
                          </button>
                        );
                      })}
                    </div>

                    {/* Dietary toggle chips */}
                    <div className="flex shrink-0 items-center gap-1.5 border-t border-surface-border pt-2 sm:border-0 sm:pt-0">
                      <button
                        type="button"
                        onClick={() => setDietaryFilter("all")}
                        className={`rounded-lg px-2.5 py-1 text-[0.7rem] font-bold ${
                          dietaryFilter === "all" ? "bg-foreground/10 text-foreground" : "text-muted hover:text-foreground"
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setDietaryFilter(dietaryFilter === "veg" ? "all" : "veg")}
                        className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[0.7rem] font-bold transition ${
                          dietaryFilter === "veg"
                            ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                            : "border-surface-border text-muted hover:border-emerald-600 hover:text-emerald-700"
                        }`}
                      >
                        <span className="h-2 w-2 rounded-full bg-emerald-600" />
                        Veg Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setDietaryFilter(dietaryFilter === "non-veg" ? "all" : "non-veg")}
                        className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[0.7rem] font-bold transition ${
                          dietaryFilter === "non-veg"
                            ? "border-red-600 bg-red-50 text-red-800"
                            : "border-surface-border text-muted hover:border-red-600 hover:text-red-700"
                        }`}
                      >
                        <span className="h-2 w-2 rounded-full bg-red-600" />
                        Non-Veg
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Menu Loading or Products Grid */}
              {menuLoading ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="h-44 animate-pulse rounded-2xl border border-surface-border bg-card p-4" />
                  ))}
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-gold/30 bg-card p-12 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gold/10 text-gold">
                    <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                  </div>
                  <p className="mt-2 text-base font-bold text-foreground">No menu items found</p>
                  <p className="mt-1 text-xs text-muted">Try clearing your search query or switching category filters.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setActiveCategory(null);
                      setDietaryFilter("all");
                    }}
                    className="btn-gold mt-4 text-xs font-bold"
                  >
                    Reset All Filters
                  </button>
                </div>
              ) : (
                <div className="space-y-8">
                  {/* Favourites strip: tagged items, shown on the default view only */}
                  {showFavourites && (
                    <section aria-labelledby="favourites-title">
                      <h2 id="favourites-title" className="text-base font-bold text-foreground sm:text-lg">Cinema favourites</h2>
                      <div className="no-scrollbar touch-scroll-x -mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0">
                        {favourites.map(favouriteCard)}
                      </div>
                    </section>
                  )}

                  {menuSections.map((section) => (
                    <section key={section.key} aria-labelledby={`menu-${section.key}`}>
                      {section.title && (
                        <h2 id={`menu-${section.key}`} className="mb-3 flex items-baseline gap-2 text-base font-bold text-foreground sm:text-lg">
                          {section.title}
                          <span className="text-sm font-medium text-muted">{section.items.length} {section.items.length === 1 ? "item" : "items"}</span>
                        </h2>
                      )}
                      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">{section.items.map(productCard)}</div>
                    </section>
                  ))}
                </div>
              )}
            </div>

            {/* Desktop Sticky Cart Sidebar */}
            <aside
              className="hidden rounded-2xl border border-surface-border bg-card shadow-lg lg:sticky lg:top-24 lg:flex lg:max-h-[calc(100dvh-7.5rem)] lg:flex-col lg:overflow-hidden"
              aria-label="Your cart and checkout"
            >
              <div className="shrink-0 border-b border-surface-border px-5 py-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-xl font-bold text-foreground">Your order</h2>
                    <p className="text-xs text-muted">Delivered to your seat</p>
                  </div>
                  {itemCount > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-extrabold text-gold">{formatPrice(knownTotalPaise)}</span>
                      <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-gold px-2 text-xs font-black text-white">
                        {itemCount}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="touch-scroll-y custom-scrollbar flex-1 overflow-y-auto px-5 py-4 overscroll-contain">
                {cartContents()}

                {/* Order Form (Customer + Seat + Pay) */}
                <div className="mt-5 border-t border-surface-border pt-4">{orderForm(false)}</div>
              </div>
            </aside>
          </div>
        </div>
      </section>

      {/* Mobile Sticky Floating Cart Bar */}
      {itemCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-3 pt-2 lg:hidden" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button
            ref={cartButtonRef}
            type="button"
            onClick={() => setCartOpen(true)}
            className="mx-auto flex min-h-14 w-full max-w-2xl items-center justify-between gap-3 rounded-xl bg-gold px-4 text-white shadow-[0_10px_30px_rgba(17,24,39,.25)] active:scale-[0.99]"
          >
            <span className="text-left leading-tight">
              <span className="block text-sm font-semibold">{itemCount} {itemCount === 1 ? "item" : "items"} added</span>
              <span className="block text-lg font-extrabold">{formatPrice(knownTotalPaise)}</span>
            </span>
            <span className="flex items-center gap-1.5 text-base font-bold">
              View cart
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </span>
          </button>
        </div>
      )}

      {/* Mobile Cart & Checkout Modal Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-[70] lg:hidden" role="presentation">
          <button type="button" onClick={() => setCartOpen(false)} aria-label="Close cart" className="absolute inset-0 bg-black/50" />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-cart-title"
            className="touch-scroll-y absolute inset-x-0 bottom-0 max-h-[92dvh] overflow-y-auto rounded-t-3xl border-t border-gold/50 bg-card p-5 shadow-2xl sm:mx-auto sm:max-w-xl"
            style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
          >
            <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-gray-300" />
            <div className="mb-4 flex items-center justify-between border-b border-surface-border pb-3.5">
              <div>
                <p className="text-[0.65rem] font-bold uppercase tracking-[0.2em] text-gold">Sri Murugan Cinema</p>
                <h2 id="mobile-cart-title" className="mt-0.5 text-xl font-bold text-foreground">
                  Your Order · {itemCount} {itemCount === 1 ? "item" : "items"}
                </h2>
              </div>
              <button
                ref={cartCloseRef}
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Close cart"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-surface-border text-foreground hover:border-gold hover:text-gold"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {cartContents()}

            <div className="mt-5 border-t border-surface-border pt-4">{orderForm(true)}</div>
          </div>
        </div>
      )}

      {/* Order Confirmation Modal */}
      {status === "verifying" && pendingPayment && !confirmationOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" role="alertdialog" aria-modal="true" aria-labelledby="confirming-title" aria-describedby="confirming-desc">
          <div className="w-full max-w-sm rounded-2xl bg-card p-6 text-center shadow-2xl">
            <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-gold/25 border-t-gold" aria-hidden="true" />
            <h2 id="confirming-title" className="mt-4 text-lg font-bold text-foreground">Payment received</h2>
            <p id="confirming-desc" className="mt-1 text-sm text-muted">
              Confirming your order with the cafe… This usually takes a few seconds. Please don’t close this page or pay again.
            </p>
            <p className="mt-3 text-[0.7rem] text-muted">Payment ID: {pendingPayment.payment.razorpay_payment_id}</p>
          </div>
        </div>
      )}

      {confirmation && confirmationOpen && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/80 p-0 sm:items-center sm:p-5">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-confirmation-title"
            className="touch-scroll-y max-h-[94dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-gold/40 bg-card p-5 shadow-2xl sm:rounded-3xl sm:p-7"
            style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" />
                  <p className="text-xs font-bold uppercase tracking-[0.2em] text-gold">Order Confirmed · #{confirmation.id}</p>
                </div>
                <h2 id="order-confirmation-title" className="mt-1 text-2xl font-bold text-foreground sm:text-3xl">
                  {orderStatusText[confirmation.status] || "Order received"}
                </h2>
                <p className="mt-1 text-xs text-muted sm:text-sm">
                  Thank you, <strong>{confirmation.customerName}</strong>! {orderStatusHint[confirmation.status] || "Your payment is confirmed."}
                </p>
              </div>
              <button
                ref={confirmationCloseRef}
                type="button"
                onClick={() => setConfirmationOpen(false)}
                aria-label="Close order confirmation"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-surface-border text-foreground hover:border-gold hover:text-gold"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {/* Seat Card */}
            <div className="mt-5 rounded-2xl border border-gold/35 bg-amber-50/70 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-gold">Delivering To</p>
                  <p className="mt-1 text-xl font-black text-foreground sm:text-2xl">{confirmation.seat}</p>
                </div>
                {(confirmation.status === "preparing" || confirmation.status === "completed") && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-600/30 bg-emerald-50 px-2.5 py-1 text-[0.68rem] font-bold text-emerald-800">
                    <svg className="h-3 w-3 shrink-0 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span>KOT Printed</span>
                  </span>
                )}
              </div>

              {confirmation.status === "pending" && secondsLeft > 0 ? (
                <>
                  <p className="mt-2.5 text-xs text-muted">
                    Need to correct your seat? Changes close when staff accepts your order, or in <strong className="text-gold">{formatCountdown(secondsLeft)}</strong>
                  </p>
                  {editingSeat ? (
                    <form onSubmit={saveSeat} className="mt-3.5 space-y-3">
                      <div className="block text-xs font-semibold text-foreground">
                        Correct seat
                        <div className="mt-1">
                          <SeatPicker layout={seatLayout} failed={seatLayoutFailed} value={seatDraft} onChange={setSeatDraft} autoFocus />
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={savingSeat || secondsLeft === 0}
                          className="btn-gold min-h-10 flex-1 justify-center text-xs disabled:opacity-50"
                        >
                          {savingSeat ? "Saving…" : "Save New Seat"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSeat(false);
                            setSeatError("");
                          }}
                          className="min-h-10 rounded-lg border border-surface-border bg-card px-4 text-xs font-bold text-foreground"
                        >
                          Cancel
                        </button>
                      </div>
                      {seatError && <p role="alert" className="text-xs text-red-700">{seatError}</p>}
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSeatDraft(confirmation.seat);
                        setEditingSeat(true);
                        setSeatError("");
                      }}
                      className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-gold bg-card px-3 text-xs font-bold text-gold hover:bg-gold hover:text-white"
                    >
                      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                      </svg>
                      <span>Edit seat number</span>
                    </button>
                  )}
                </>
              ) : confirmation.status === "cancelled" ? (
                <div role="alert" className="mt-3 rounded-xl border border-red-500/30 bg-red-50 p-3 text-xs text-red-800">
                  <span className="font-bold">This order was cancelled.</span>
                  <p className="mt-0.5">Please visit the theatre staff with your order number <strong>#{confirmation.id}</strong> to request a refund.</p>
                </div>
              ) : confirmation.status !== "pending" ? (
                <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-emerald-600/30 bg-emerald-500/10 p-3 text-xs text-foreground">
                  <svg className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <div>
                    <span className="font-bold text-foreground">{confirmation.status === "completed" ? "Delivered to your seat" : "Order Accepted & Kitchen Ticket Printed"}</span>
                    <p className="mt-0.5 text-muted">
                      {confirmation.status === "completed"
                        ? "Your order has been delivered. If anything is missing, please ask the cafe staff."
                        : "Cafe staff accepted your order and printed the physical kitchen ticket. Your food will be delivered to the seat indicated above. Seat changes are no longer allowed."}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs text-muted">The seat change window has closed. If your seat is wrong, please tell the cafe staff right away.</p>
              )}
            </div>

            {/* Items summary */}
            <div className="mt-5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Your Items</h3>
                <span className="text-xs text-muted">
                  {confirmation.items.reduce((s, i) => s + i.quantity, 0)} {confirmation.items.reduce((s, i) => s + i.quantity, 0) === 1 ? "item" : "items"}
                </span>
              </div>
              <ul className="mt-2.5 space-y-2">
                {confirmation.items.map((item) => (
                  <li
                    key={lineKey(item.productId, item.variantId)}
                    className="flex items-center justify-between gap-3 rounded-xl border border-surface-border bg-surface p-3"
                  >
                    <div>
                      <span className="block text-sm font-semibold text-foreground">{item.name}</span>
                      <span className="block text-xs text-muted">{item.variantName}</span>
                    </div>
                    <span className="text-sm font-bold text-gold">
                      {formatPrice(item.unitPricePaise)} × {item.quantity}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Order Total / Payment Summary Card */}
            <div className="mt-4 rounded-2xl border border-gold/30 bg-surface p-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="block text-xs font-bold uppercase tracking-wider text-muted">Total Paid</span>
                  <span className="text-[11px] text-muted">Paid Online via Razorpay</span>
                </div>
                <div className="text-right">
                  <span className="block text-xl font-black text-gold sm:text-2xl">
                    {formatPrice(confirmationTotalPaise)}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setConfirmationOpen(false)}
              className="btn-gold mt-6 min-h-11 w-full justify-center shadow-md"
            >
              Done & Return to Menu
            </button>
          </div>
        </div>
      )}
    </>
  );
}
