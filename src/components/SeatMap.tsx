"use client";

import { useMemo } from "react";
import { parseRow, seatKey, type ParsedRow, type SeatLayout } from "@/lib/seatLayout";

// Visual seat map. "pick" = customer chooses a seat; "admin" = clicking toggles a seat blocked.

type Props = {
  layout: SeatLayout;
  mode: "pick" | "admin";
  selected?: string;
  onSeat?: (code: string) => void;
  /** Theme for the selected seat. */
  tone?: "gold" | "blue";
};

export default function SeatMap({ layout, mode, selected, onSeat, tone = "blue" }: Props) {
  const blocked = useMemo(() => new Set(layout.blocked.map(seatKey)), [layout.blocked]);
  const parsed = useMemo(
    () =>
      layout.sections.map((section) => {
        const rows: (ParsedRow | null)[] = section.rows.map((row) => {
          try {
            return parseRow(section, row);
          } catch {
            return null;
          }
        });
        return { section, rows };
      }),
    [layout.sections],
  );
  const selectedKey = selected ? seatKey(selected) : "";
  const active = tone === "gold" ? "border-[#b45309] bg-[#b45309] text-white" : "border-[#1f5fbf] bg-[#1f5fbf] text-white";
  const open = tone === "gold" ? "border-emerald-600/70 text-emerald-800 hover:bg-emerald-50" : "border-emerald-600/70 text-emerald-800 hover:bg-emerald-50";

  // Box sections sit side by side above the main sections, as in the auditorium.
  const boxes = parsed.filter(({ section }) => section.seatPrefix);
  const mains = parsed.filter(({ section }) => !section.seatPrefix);

  const renderRows = (rows: (ParsedRow | null)[], showLabels: boolean) => (
    <div className={`space-y-1.5 ${showLabels ? "mx-auto w-max" : ""}`}>
      {rows.map((row, index) =>
        !row ? (
          <p key={index} className="text-xs text-rose-700">Row {index + 1} can&apos;t be read</p>
        ) : (
          <div key={index} className={`flex items-center gap-2 ${row.gapBefore ? "pt-4" : ""}`}>
            {showLabels && <span className="w-5 shrink-0 text-center text-xs font-bold text-[#64748b]">{row.label}</span>}
            <div className="flex flex-1 justify-start gap-4">
              {row.blocks.map((block, blockIndex) => (
                <div key={blockIndex} className="flex gap-1">
                  {block.map((slot, slotIndex) => {
                    if (slot.kind === "empty") return <span key={slotIndex} className="h-7 w-7" aria-hidden="true" />;
                    const key = seatKey(slot.code);
                    const isBlocked = blocked.has(key);
                    const isSelected = key === selectedKey;
                    const disabled = mode === "pick" && isBlocked;
                    return (
                      <button
                        key={slotIndex}
                        type="button"
                        disabled={disabled || !onSeat}
                        onClick={() => onSeat?.(slot.code)}
                        aria-pressed={isSelected}
                        aria-label={`Seat ${slot.code}${isBlocked ? " (unavailable)" : ""}`}
                        title={slot.code}
                        className={`flex h-7 w-7 items-center justify-center rounded-[5px] border text-[0.65rem] font-semibold tabular-nums transition ${
                          isSelected ? active
                          : isBlocked ? "border-[#dde3ea] bg-[#e8edf3] text-[#a0aab8] line-through"
                          : `bg-white ${open}`
                        } ${disabled ? "cursor-not-allowed" : ""}`}
                      >
                        {slot.number}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            {showLabels && <span className="w-5 shrink-0" aria-hidden="true" />}
          </div>
        ),
      )}
    </div>
  );

  return (
    <div className="overflow-x-auto">
      <div className="mx-auto w-max min-w-full space-y-6 px-2 py-3">
        {boxes.length > 0 && (
          <div className="flex justify-between gap-10">
            {boxes.map(({ section, rows }) => (
              <section key={section.id} aria-label={section.name}>
                <p className="mb-2 border-b border-[#dde3ea] pb-1 text-center text-xs font-bold text-[#1a2433]">
                  {section.priceLabel ? `${section.priceLabel} ` : ""}{section.name.toUpperCase()}
                </p>
                {renderRows(rows, false)}
              </section>
            ))}
          </div>
        )}
        {mains.map(({ section, rows }) => (
          <section key={section.id} aria-label={section.name}>
            <p className="mb-2 border-b border-[#dde3ea] pb-1 text-center text-xs font-bold text-[#1a2433]">
              {section.priceLabel ? `${section.priceLabel} ` : ""}{section.name.toUpperCase()}
            </p>
            {renderRows(rows, true)}
          </section>
        ))}
      </div>
    </div>
  );
}
