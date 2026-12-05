"use client";

import { useEffect, useMemo, useState } from "react";
import AdminNav from "@/components/AdminNav";
import SeatMap from "@/components/SeatMap";
import { listSeats, seatKey, validateLayout, type SeatLayout, type SeatSection } from "@/lib/seatLayout";

// Admin › Seat Layout: the auditorium's real seats. Customers can only order to these seats.

const input = "h-9 w-full rounded-md border border-[#c9d2de] bg-white px-2.5 text-sm text-[#1a2433] outline-none placeholder:text-[#8a96a8] focus:border-[#1f5fbf] focus:ring-2 focus:ring-[#1f5fbf]/20";
const primaryBtn = "inline-flex h-10 items-center justify-center rounded-md bg-[#1f5fbf] px-4 text-sm font-semibold text-white hover:bg-[#174a96] disabled:opacity-50";
const secondaryBtn = "inline-flex h-10 items-center justify-center rounded-md border border-[#c9d2de] bg-white px-4 text-sm font-semibold text-[#1a2433] hover:bg-[#eef1f5] disabled:opacity-50";

function clone(layout: SeatLayout): SeatLayout {
  return JSON.parse(JSON.stringify(layout)) as SeatLayout;
}

export default function SeatLayoutPage() {
  const [layout, setLayout] = useState<SeatLayout | null>(null);
  const [defaultLayout, setDefaultLayout] = useState<SeatLayout | null>(null);
  const [saved, setSaved] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"map" | "rows">("map");

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/admin/seat-layout", { cache: "no-store" });
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "Unable to load the seat layout.");
        setLayout(json.layout);
        setDefaultLayout(json.defaultLayout);
        setSaved(json.saved);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Unable to load the seat layout.");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const problems = useMemo(() => (layout ? validateLayout(layout) : []), [layout]);
  const seats = useMemo(() => (layout && !problems.length ? listSeats(layout) : []), [layout, problems]);
  const blockedCount = seats.filter((seat) => seat.blocked).length;

  function update(mutator: (draft: SeatLayout) => void) {
    if (!layout) return;
    const draft = clone(layout);
    mutator(draft);
    setLayout(draft);
    setDirty(true);
    setNotice("");
  }

  function toggleBlocked(code: string) {
    update((draft) => {
      const key = seatKey(code);
      draft.blocked = draft.blocked.some((item) => seatKey(item) === key)
        ? draft.blocked.filter((item) => seatKey(item) !== key)
        : [...draft.blocked, code];
    });
  }

  function updateSection(index: number, patch: Partial<SeatSection>) {
    update((draft) => { draft.sections[index] = { ...draft.sections[index], ...patch }; });
  }

  async function save() {
    if (!layout || problems.length) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/seat-layout", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ layout }) });
      const json = await response.json();
      if (!response.ok) throw new Error([json.error, ...(json.problems || [])].filter(Boolean).join("\n"));
      setLayout(json.layout);
      setSaved(true);
      setDirty(false);
      setNotice(`Saved. Customers can now choose from ${json.seatCount} seats.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save.");
    } finally {
      setBusy(false);
    }
  }

  function resetToDefault() {
    if (!defaultLayout || !window.confirm("Replace the layout with the original Sri Murugan Cinemas seat map? Unsaved changes and blocked seats will be cleared. Nothing is saved until you press Save.")) return;
    setLayout(clone(defaultLayout));
    setDirty(true);
    setNotice("");
  }

  return (
    <main className="min-h-screen bg-[#eef1f5] pb-24 text-[#1a2433] lg:pl-60">
      <AdminNav title="Seat Layout" />

      <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold sm:text-2xl">Seat Layout</h1>
            <p className="mt-0.5 text-sm text-[#64748b]">Customers can only order food to the seats below. Click a seat to block or unblock it.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={resetToDefault} disabled={!defaultLayout || busy} className={secondaryBtn}>Reset to theatre layout</button>
            <button type="button" onClick={() => void save()} disabled={!layout || busy || !!problems.length || (!dirty && saved)} className={primaryBtn}>
              {busy ? "Saving…" : !saved && !dirty ? "Save to database" : "Save changes"}
            </button>
          </div>
        </div>

        {!saved && !dirty && layout && (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            This is the built-in Sri Murugan Cinemas layout. It is already used for ordering; press <strong>Save to database</strong> to store it so you can edit it.
          </div>
        )}
        {error && <div role="alert" className="whitespace-pre-line rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
        {notice && <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
        {problems.length > 0 && (
          <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            <p className="font-semibold">Fix these before saving:</p>
            <ul className="mt-1 list-disc pl-5">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
          </div>
        )}

        {layout && (
          <>
            <section className="grid grid-cols-3 gap-3" aria-label="Summary">
              {[
                ["Seats", String(seats.length)],
                ["Bookable for food", String(seats.length - blockedCount)],
                ["Blocked", String(blockedCount)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-[#dde3ea] bg-white px-4 py-3">
                  <p className="text-xs font-semibold text-[#64748b]">{label}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
                </div>
              ))}
            </section>

            <div className="flex gap-1 rounded-lg border border-[#dde3ea] bg-white p-1" role="tablist">
              {(["map", "rows"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  onClick={() => setTab(value)}
                  className={`h-9 flex-1 rounded-md text-sm font-semibold ${tab === value ? "bg-[#1f5fbf] text-white" : "text-[#4a5568] hover:bg-[#eef1f5]"}`}
                >
                  {value === "map" ? "Seat map" : "Edit rows & sections"}
                </button>
              ))}
            </div>

            {tab === "map" ? (
              <section className="rounded-lg border border-[#dde3ea] bg-white p-3 sm:p-5" aria-label="Seat map">
                <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-[#4a5568]">
                  <span className="flex items-center gap-1.5"><span className="h-4 w-4 rounded border border-emerald-600/70 bg-white" /> Available for food delivery</span>
                  <span className="flex items-center gap-1.5"><span className="h-4 w-4 rounded border border-[#dde3ea] bg-[#e8edf3]" /> Blocked</span>
                </div>
                {problems.length ? (
                  <p className="py-8 text-center text-sm text-[#64748b]">Fix the errors above to see the map.</p>
                ) : (
                  <SeatMap layout={layout} mode="admin" onSeat={toggleBlocked} />
                )}
              </section>
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg border border-[#dde3ea] bg-white px-4 py-3 text-sm text-[#4a5568]">
                  <p className="font-semibold text-[#1a2433]">How to write a row</p>
                  <p className="mt-1">
                    <code className="rounded bg-[#eef1f5] px-1">1-4 | 5-17 | 18-21</code> = seats 1 to 4, an aisle, 5 to 17, an aisle, 18 to 21.{" "}
                    <code className="rounded bg-[#eef1f5] px-1">.</code> = an empty space (to line seats up under the row above).
                    Tick <em>Gap above</em> for a walkway before the row.
                  </p>
                </div>
                {layout.sections.map((section, sectionIndex) => (
                  <section key={sectionIndex} className="rounded-lg border border-[#dde3ea] bg-white">
                    <div className="grid gap-3 border-b border-[#dde3ea] p-4 sm:grid-cols-[1fr_8rem_10rem_auto] sm:items-end">
                      <label>
                        <span className="mb-1 block text-xs font-semibold text-[#64748b]">Section name</span>
                        <input className={input} value={section.name} onChange={(e) => updateSection(sectionIndex, { name: e.target.value })} />
                      </label>
                      <label>
                        <span className="mb-1 block text-xs font-semibold text-[#64748b]">Price label</span>
                        <input className={input} value={section.priceLabel || ""} onChange={(e) => updateSection(sectionIndex, { priceLabel: e.target.value })} placeholder="₹150" />
                      </label>
                      <label>
                        <span className="mb-1 block text-xs font-semibold text-[#64748b]">Box name (seat prefix)</span>
                        <input className={input} value={section.seatPrefix || ""} onChange={(e) => updateSection(sectionIndex, { seatPrefix: e.target.value })} placeholder="Blank = row + number" />
                      </label>
                      <button
                        type="button"
                        onClick={() => window.confirm(`Delete section "${section.name}" and all its seats?`) && update((draft) => { draft.sections.splice(sectionIndex, 1); })}
                        className="h-9 rounded-md px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        Delete section
                      </button>
                    </div>
                    <p className="px-4 pt-3 text-xs text-[#64748b]">
                      Seats are named {section.seatPrefix?.trim() ? <>like <strong>{section.seatPrefix.trim()} 7</strong></> : <>like <strong>E12</strong> (row + number)</>}.
                    </p>
                    <div className="overflow-x-auto p-4 pt-2">
                      <table className="w-full min-w-[32rem] text-sm">
                        <thead className="text-left text-xs text-[#64748b]">
                          <tr>
                            <th scope="col" className="w-20 py-2 pr-2 font-semibold">Row</th>
                            <th scope="col" className="py-2 pr-2 font-semibold">Seats</th>
                            <th scope="col" className="w-24 py-2 pr-2 font-semibold">Gap above</th>
                            <th scope="col" className="w-20 py-2"><span className="sr-only">Actions</span></th>
                          </tr>
                        </thead>
                        <tbody>
                          {section.rows.map((row, rowIndex) => (
                            <tr key={rowIndex}>
                              <td className="py-1 pr-2">
                                <input className={`${input} text-center font-semibold uppercase`} value={row.label} maxLength={3} aria-label="Row label"
                                  onChange={(e) => update((draft) => { draft.sections[sectionIndex].rows[rowIndex].label = e.target.value.toUpperCase(); })} />
                              </td>
                              <td className="py-1 pr-2">
                                <input className={`${input} font-mono`} value={row.spec} aria-label={`Seats in row ${row.label}`}
                                  onChange={(e) => update((draft) => { draft.sections[sectionIndex].rows[rowIndex].spec = e.target.value; })} />
                              </td>
                              <td className="py-1 pr-2 text-center">
                                <input type="checkbox" className="h-4 w-4 accent-[#1f5fbf]" checked={!!row.gapBefore} aria-label={`Gap above row ${row.label}`}
                                  onChange={(e) => update((draft) => { draft.sections[sectionIndex].rows[rowIndex].gapBefore = e.target.checked; })} />
                              </td>
                              <td className="py-1 text-right">
                                <button type="button" className="rounded px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                                  onClick={() => update((draft) => { draft.sections[sectionIndex].rows.splice(rowIndex, 1); })}>
                                  Remove
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <button
                        type="button"
                        onClick={() => update((draft) => {
                          const rows = draft.sections[sectionIndex].rows;
                          const last = rows[rows.length - 1];
                          const nextLabel = last && /^[A-Y]$/.test(last.label) ? String.fromCharCode(last.label.charCodeAt(0) + 1) : "";
                          rows.push({ label: nextLabel, spec: last?.spec || "1-10" });
                        })}
                        className="mt-2 text-sm font-semibold text-[#1f5fbf] hover:underline"
                      >
                        + Add row
                      </button>
                    </div>
                  </section>
                ))}
                <button
                  type="button"
                  onClick={() => update((draft) => {
                    draft.sections.push({ id: `section-${Date.now().toString(36)}`, name: "New section", rows: [{ label: "A", spec: "1-10" }] });
                  })}
                  className={secondaryBtn}
                >
                  + Add section
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#dde3ea] bg-white/95 px-4 py-3 backdrop-blur lg:pl-64">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <p className="text-sm text-[#4a5568]">{problems.length ? "Fix the errors above to save." : "You have unsaved changes."}</p>
            <button type="button" onClick={() => void save()} disabled={busy || !!problems.length} className={primaryBtn}>{busy ? "Saving…" : "Save changes"}</button>
          </div>
        </div>
      )}
    </main>
  );
}
