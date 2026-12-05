"use client";

import { useEffect, useId, useMemo, useState } from "react";
import SeatMap from "@/components/SeatMap";
import { pickerLines, seatKey, type SeatLayout } from "@/lib/seatLayout";

// Customer seat chooser: pick a row (or box), then a seat. Only real, unblocked seats can be chosen.

type Props = {
  layout: SeatLayout | null;
  /** Layout could not be loaded: fall back to typing (the server still checks the seat). */
  failed?: boolean;
  value: string;
  onChange: (code: string) => void;
  autoFocus?: boolean;
};

export default function SeatPicker({ layout, failed, value, onChange, autoFocus }: Props) {
  const id = useId();
  const lines = useMemo(() => (layout ? pickerLines(layout) : []), [layout]);
  const lineOfValue = useMemo(() => {
    const key = seatKey(value);
    return key ? lines.find((line) => line.seats.some((seat) => seatKey(seat.code) === key))?.key || "" : "";
  }, [lines, value]);
  const [lineKey, setLineKey] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  const currentLineKey = lineOfValue || lineKey;
  const line = lines.find((item) => item.key === currentLineKey);
  const groups = useMemo(() => [...new Set(lines.map((item) => item.group))], [lines]);

  useEffect(() => {
    if (!mapOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setMapOpen(false);
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [mapOpen]);

  if (!layout) {
    return failed ? (
      <input required maxLength={40} value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. E12" className="order-input" aria-label="Seat" />
    ) : (
      <div className="order-input flex items-center text-muted">Loading seats…</div>
    );
  }

  return (
    <div>
      <div className="grid grid-cols-[1.3fr_1fr] gap-2">
        <label className="block min-w-0">
          <span className="sr-only">Row or box</span>
          <select
            id={`${id}-row`}
            required
            autoFocus={autoFocus}
            value={currentLineKey}
            onChange={(e) => {
              setLineKey(e.target.value);
              onChange("");
            }}
            className="order-input"
          >
            <option value="">Row / Box</option>
            {groups.map((group) => (
              <optgroup key={group} label={group}>
                {lines.filter((item) => item.group === group).map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="sr-only">Seat number</span>
          <select required value={value} disabled={!line} onChange={(e) => onChange(e.target.value)} className="order-input disabled:opacity-60">
            <option value="">Seat no.</option>
            {line?.seats.map((seat) => (
              <option key={seat.code} value={seat.code} disabled={seat.blocked}>
                {seat.number}{seat.blocked ? " (unavailable)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[0.7rem]">
        <span className="font-medium text-muted">
          {value ? <>Delivering to <strong className="text-foreground">{value}</strong></> : "As printed on your ticket"}
        </span>
        <button type="button" onClick={() => setMapOpen(true)} className="font-bold text-gold underline underline-offset-2">
          Find my seat on the map
        </button>
      </div>

      {mapOpen && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Seat map">
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-surface-border px-4 py-3">
              <div>
                <p className="text-base font-bold text-foreground">Tap your seat</p>
                <p className="text-xs text-muted">Scroll sideways to see the whole hall.</p>
              </div>
              <button type="button" onClick={() => setMapOpen(false)} className="rounded-lg border border-surface-border px-3 py-1.5 text-sm font-bold text-foreground">Close</button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <SeatMap
                layout={layout}
                mode="pick"
                tone="gold"
                selected={value}
                onSeat={(code) => {
                  onChange(code);
                  setMapOpen(false);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
