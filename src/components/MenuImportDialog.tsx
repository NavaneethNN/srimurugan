"use client";

import { ChangeEvent, useEffect, useState } from "react";
import { formatPrice, ITEM_TYPE_LABELS } from "@/lib/foodMenu";
import type { ImportPlan } from "@/lib/menuImport";

type Props = {
  onClose: () => void;
  /** Called after the menu was replaced, with a summary for the page. */
  onImported: (summary: string) => void;
};

type Preview = { plan: ImportPlan } | { problems: string[] } | null;

/** Replace the whole menu with an item export from the cinema POS (CSV), after a preview. */
export default function MenuImportDialog({ onClose, onImported }: Props) {
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [keepDetails, setKeepDetails] = useState(true);
  const [preview, setPreview] = useState<Preview>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function send(text: string, keep: boolean, apply: boolean) {
    const response = await fetch("/api/admin/food-menu/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csv: text, keepDetails: keep, apply }),
    });
    const data = await response.json().catch(() => null);
    if (response.status === 400 && Array.isArray(data?.problems)) return { problems: data.problems as string[] };
    if (!response.ok || !data?.plan) throw new Error(data?.error || "The file could not be read.");
    return { plan: data.plan as ImportPlan };
  }

  async function check(text: string, keep: boolean) {
    setBusy(true);
    setError("");
    setPreview(null);
    try {
      setPreview(await send(text, keep, false));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The file could not be read.");
    } finally {
      setBusy(false);
    }
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 512 * 1024) {
      setError("The file is too large (512 KB maximum).");
      return;
    }
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    await check(text, keepDetails);
  }

  const plan = preview && "plan" in preview ? preview.plan : null;

  async function replaceMenu() {
    if (!csv || !plan) return;
    const question = `Delete all ${plan.removed.products} products and ${plan.removed.categories} categories, ` +
      `and add the ${plan.products.length} items from ${fileName}? This cannot be undone.`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setError("");
    try {
      const result = await send(csv, keepDetails, true);
      if ("problems" in result) {
        setPreview(result);
        return;
      }
      const added = result.plan.stations.filter((station) => station.isNew).length;
      onImported(`Menu replaced: ${result.plan.products.length} items in ${result.plan.categories.length} categories` +
        (added ? `, ${added} new station${added === 1 ? "" : "s"}.` : "."));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The menu could not be replaced.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="menu-import-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="relative my-auto max-h-[92dvh] w-full max-w-4xl overflow-y-auto rounded-lg border border-[#c9d2de] bg-white p-4 text-[#1a2433] shadow-sm sm:p-6">
        <div className="flex items-start justify-between gap-3 border-b border-[#dde3ea] pb-4">
          <div>
            <h2 id="menu-import-title" className="text-xl font-bold">Replace the menu from a POS export</h2>
            <p className="mt-1 text-sm text-[#4a5568]">
              A CSV file with the columns Name, Station, Category, Item Type and Default (the price). Every current product
              and category is replaced; stations are kept and new ones added.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-10 rounded-md border border-[#c9d2de] px-3 text-sm font-semibold text-[#4a5568] hover:bg-[#eef1f5] disabled:opacity-50"
          >
            Close
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="inline-flex min-h-10 cursor-pointer items-center rounded-md bg-[#1f5fbf] px-4 text-sm font-semibold text-white hover:bg-[#174a96]">
            {fileName ? "Choose another file" : "Choose CSV file"}
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => void chooseFile(event)} disabled={busy} />
          </label>
          {fileName && <span className="text-sm font-semibold">{fileName}</span>}
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={keepDetails}
              disabled={busy}
              onChange={(event) => {
                setKeepDetails(event.target.checked);
                if (csv) void check(csv, event.target.checked);
              }}
              className="h-4 w-4 accent-[#1f5fbf]"
            />
            Keep the photo, description and tag of items with the same name
          </label>
        </div>

        {busy && <p className="mt-4 text-sm font-semibold text-[#4a5568]">Working…</p>}
        {error && <p role="alert" className="mt-4 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}

        {preview && "problems" in preview && (
          <div role="alert" className="mt-4 rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800">
            <p className="font-semibold">Fix these in the file and choose it again. Nothing was changed.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {preview.problems.map((problem) => <li key={problem}>{problem}</li>)}
            </ul>
          </div>
        )}

        {plan && (
          <div className="mt-4 space-y-4">
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-semibold">
                Deletes all {plan.removed.products} products and {plan.removed.categories} categories, then adds {plan.products.length} items
                in {plan.categories.length} categories ({plan.categories.map((category) => category.name).join(", ")}).
              </p>
              <p className="mt-1">
                Stations: {plan.stations.map((station) => `${station.name}${station.isNew ? " (new)" : ""}`).join(", ") || "none"}.
                Orders already placed are not affected.
              </p>
            </div>
            {plan.warnings.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-[#4a5568]">
                {plan.warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            )}

            <div className="overflow-x-auto rounded-md border border-[#dde3ea]">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="bg-[#f7f9fc] text-xs uppercase tracking-wide text-[#4a5568]">
                  <tr>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Station</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2 text-right">Price</th>
                    <th className="px-3 py-2">Photo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#dde3ea]">
                  {plan.products.map((product) => (
                    <tr key={product.line}>
                      <td className="px-3 py-1.5 font-semibold">{product.name}</td>
                      <td className="px-3 py-1.5">{product.category}</td>
                      <td className="px-3 py-1.5">{product.station ?? "—"}</td>
                      <td className="px-3 py-1.5">{ITEM_TYPE_LABELS[product.itemType]}</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{formatPrice(product.pricePaise)}</td>
                      <td className="px-3 py-1.5 text-[#4a5568]">{product.keptDetails ? "Kept" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-[#dde3ea] pt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="min-h-11 rounded-md border border-[#c9d2de] bg-white px-4 text-sm font-semibold text-[#4a5568] hover:bg-[#eef1f5] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void replaceMenu()}
                disabled={busy}
                className="min-h-11 rounded-md bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                Replace the menu ({plan.products.length} items)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
