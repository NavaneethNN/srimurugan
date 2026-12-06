"use client";

import { useEffect, useRef, useState } from "react";
import { KotPaper } from "@/components/KotPaper";
import type { KotPrinter } from "@/components/useKotPrinter";
import { kotLines, kotPlainText, type KotTicket } from "@/lib/escpos";
import { splitByStation, stationTicketLabel, type StationItem } from "@/lib/kitchenStations";
import type { KotPrints } from "@/lib/schema";

export type KotOrder = {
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
  vistaBookingId?: string | null;
  kotPrints?: KotPrints | null;
  createdAt: string;
};

export type OrderTicket = {
  /** Station key: kitchen-ticket claims and printer choices use it. */
  key: string;
  /** For the screen: the station, or "Other items" / "Kitchen ticket" for items without one. */
  label: string;
  ticket: KotTicket;
};

export function formatKotDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const time = date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true }).toLowerCase();
  return `${day}/${month}, ${time}`;
}

/**
 * An order's kitchen tickets: one per station, each listing only that station's items. The staff
 * name is whoever accepted the order, else the person printing.
 */
export function kotTickets(order: KotOrder, staffName?: string | null): OrderTicket[] {
  const parts = splitByStation(order.items);
  const labels = parts.map((part) => stationTicketLabel(part, parts.length));
  return parts.map((part, index) => ({
    key: part.key,
    label: labels[index],
    ticket: {
      orderId: order.id,
      seat: order.seat,
      time: formatKotDateTime(order.createdAt),
      customerName: order.customerName,
      staffName: order.acceptedBy || staffName || null,
      vistaBookingId: order.vistaBookingId ?? null,
      // A lone ticket without a station needs no heading.
      station: parts.length > 1 || part.stationName ? labels[index] : null,
      alsoFrom: labels.filter((_, other) => other !== index),
      items: part.items,
    },
  }));
}

type Props = {
  order: KotOrder;
  printer: KotPrinter;
  currentStaffName?: string | null;
  onClose: () => void;
  /** Called after a station's ticket went to the printer, e.g. to record the print. */
  onPrinted?: (order: KotOrder, stationKey: string) => void;
  /** Opens this screen's printer settings. */
  onOpenSetup?: () => void;
  /** Shown above the tickets, e.g. why an automatic print failed. */
  notice?: string;
  /** Print every ticket as soon as the printers are ready (the standalone print page's ?autoprint=1). */
  autoPrint?: boolean;
};

const PRINTER_ICON = (
  <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
    <polyline points="6 9 6 2 18 2 18 9" />
    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
    <rect x="6" y="14" width="12" height="8" />
  </svg>
);

/** Preview of an order's kitchen tickets, printed on this screen's printers. */
export default function KitchenOrderTicketModal({
  order,
  printer,
  currentStaffName,
  onClose,
  onPrinted,
  onOpenSetup,
  notice,
  autoPrint = false,
}: Props) {
  const tickets = kotTickets(order, currentStaffName);
  // The printer chosen for each ticket in this dialog; starts as the station's printer on this screen.
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [printing, setPrinting] = useState<Set<string>>(new Set());
  const [printedNow, setPrintedNow] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const autoPrinted = useRef(false);

  const printerFor = (key: string) => {
    const choice = chosen[key];
    return choice && printer.printerById(choice) ? choice : printer.routeFor(key) ?? printer.settings.defaultPrinter;
  };

  async function printOne(entry: OrderTicket) {
    const printerId = printerFor(entry.key);
    setPrinting((current) => new Set(current).add(entry.key));
    setErrors((current) => {
      const next = { ...current };
      delete next[entry.key];
      return next;
    });
    try {
      await printer.print(entry.ticket, printerId);
      setPrintedNow((current) => new Set(current).add(entry.key));
      onPrinted?.(order, entry.key);
    } catch (cause) {
      setErrors((current) => ({ ...current, [entry.key]: cause instanceof Error ? cause.message : "The ticket could not be printed." }));
    } finally {
      setPrinting((current) => {
        const next = new Set(current);
        next.delete(entry.key);
        return next;
      });
    }
  }

  async function printAll() {
    // One after another: browser printing shows one ticket at a time.
    for (const entry of tickets) await printOne(entry);
  }

  // Wait until the saved printers have been looked for, then print every ticket once.
  const printersSettled = printer.loaded && !printer.searching;
  useEffect(() => {
    if (!autoPrint || !printersSettled || autoPrinted.current) return;
    autoPrinted.current = true;
    const timer = window.setTimeout(() => void printAll(), 300);
    return () => window.clearTimeout(timer);
    // printAll is recreated every render; this runs once when the printers are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrint, printersSettled]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const previews = tickets.map((entry) => {
    const target = printer.printerById(printerFor(entry.key));
    const paper = target?.paper ?? printer.settings.browser.paper;
    // Preview what the printer will produce: receipt printers only have plain ASCII.
    return { entry, target, paper, lines: kotLines(entry.ticket, paper, { ascii: target?.kind === "usb" }) };
  });

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(previews.map(({ lines, paper }) => kotPlainText(lines, paper)).join("\n\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrors((current) => ({ ...current, copy: "Copying is not allowed in this browser." }));
    }
  }

  const several = tickets.length > 1;
  const anyPrinting = printing.size > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kot-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`relative my-auto max-h-[92dvh] w-full overflow-y-auto rounded-lg border border-[#c9d2de] bg-white p-4 text-[#1a2433] shadow-sm sm:p-5 ${several ? "max-w-3xl" : "max-w-lg"}`}>
        <div className="flex items-start justify-between border-b border-[#dde3ea] pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-[#1f5fbf]">
              {several ? `${tickets.length} kitchen tickets` : "Kitchen ticket"}
            </p>
            <h2 id="kot-modal-title" className="mt-1 text-2xl font-bold text-[#1a2433]">
              Seat {order.seat} · #{order.id}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-12 w-12 items-center justify-center rounded-lg border-2 border-[#c9d2de] bg-white text-[#4a5568] transition hover:border-[#1f5fbf] hover:text-[#1a2433]"
            aria-label="Close ticket"
          >
            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {notice && (
          <p role="alert" className="mt-4 rounded-md border-2 border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
            {notice}
          </p>
        )}

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => void (several ? printAll() : printOne(tickets[0]))}
            disabled={anyPrinting || !tickets.length}
            className="flex min-h-16 flex-[2] items-center justify-center gap-3 rounded-lg bg-[#1f5fbf] px-4 text-xl font-bold text-white shadow-sm transition hover:bg-[#174a96] active:scale-[0.99] disabled:opacity-60"
          >
            {PRINTER_ICON}
            {anyPrinting ? "Printing…" : several ? "Print all tickets"
              : printedNow.size || order.kotPrints?.[tickets[0]?.key] ? "Print again" : "Print ticket"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-16 flex-1 rounded-lg border-2 border-[#c9d2de] bg-white px-4 text-xl font-bold text-[#4a5568] hover:bg-[#eef1f5]"
          >
            Close
          </button>
        </div>

        <div className={`mt-4 grid gap-4 ${several ? "md:grid-cols-2" : ""}`}>
          {previews.map(({ entry, target, paper, lines }) => {
            const record = order.kotPrints?.[entry.key];
            const route = printer.routeFor(entry.key);
            const problem = target?.kind === "usb" && (target.state === "unplugged" || target.state === "unsupported");
            const error = errors[entry.key];
            return (
              <section key={entry.key} aria-label={`${entry.label} ticket`} className="rounded-lg border border-[#dde3ea] p-3">
                {several && (
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold">{entry.label}</h3>
                    <button
                      type="button"
                      onClick={() => void printOne(entry)}
                      disabled={printing.has(entry.key)}
                      className="inline-flex min-h-11 items-center gap-2 rounded-lg border-2 border-[#1f5fbf] bg-white px-3 text-base font-bold text-[#1f5fbf] hover:bg-[#1f5fbf]/5 disabled:opacity-60"
                    >
                      {printing.has(entry.key) ? "Printing…" : printedNow.has(entry.key) || record ? "Print again" : "Print"}
                    </button>
                  </div>
                )}

                {error && <p role="alert" className="mt-2 text-base font-semibold text-red-700">{error}</p>}
                {!error && printedNow.has(entry.key) && (
                  <p className="mt-2 flex items-center gap-2 text-base font-semibold text-emerald-700">
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
                    Sent to {target?.name ?? "the printer"}
                  </p>
                )}
                {!printedNow.has(entry.key) && record && (
                  <p className="mt-2 text-sm text-[#4a5568]">
                    Printed {formatKotDateTime(record.at)}{record.by ? ` by ${record.by}` : ""}
                  </p>
                )}

                <div className={`mt-2 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                  problem ? "border-amber-300 bg-amber-50 text-amber-900" : "border-[#dde3ea] bg-[#f7f9fc] text-[#4a5568]"
                }`}>
                  <label htmlFor={`kot-printer-${entry.key}`}>Printer</label>
                  <select
                    id={`kot-printer-${entry.key}`}
                    value={printerFor(entry.key)}
                    onChange={(event) => setChosen((current) => ({ ...current, [entry.key]: event.target.value }))}
                    className="min-h-9 min-w-0 flex-1 rounded-md border border-[#c9d2de] bg-white px-2 text-sm font-semibold text-[#1a2433]"
                  >
                    {printer.printers.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name} · {option.paper}{option.kind === "usb" && option.state !== "ready" ? " (not connected)" : ""}
                      </option>
                    ))}
                  </select>
                  {onOpenSetup && (
                    <button type="button" onClick={onOpenSetup} className="font-semibold text-[#1f5fbf] underline-offset-2 hover:underline">
                      Settings
                    </button>
                  )}
                  {route === null && (
                    <p className="w-full text-xs">Another screen normally prints {several ? `${entry.label} tickets` : "these tickets"}.</p>
                  )}
                </div>

                <div className="mt-3 overflow-x-auto rounded-md border border-[#dde3ea] bg-[#eef1f5] p-3">
                  <div className="mx-auto w-fit rounded border border-neutral-300 bg-[#fffdf7] p-3 shadow">
                    <KotPaper lines={lines} paper={paper} className="text-[11px] sm:text-[12px]" />
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        <div className="mt-4 flex items-center justify-end gap-3 border-t border-[#dde3ea] pt-3">
          {errors.copy && <p role="alert" className="text-sm font-semibold text-red-700">{errors.copy}</p>}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 text-xs font-semibold text-[#1a2433] transition hover:border-[#1f5fbf]"
          >
            {copied ? "Copied" : several ? "Copy tickets as text" : "Copy ticket text"}
          </button>
        </div>
      </div>
    </div>
  );
}
