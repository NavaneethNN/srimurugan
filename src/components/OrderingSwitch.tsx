"use client";

import { useState } from "react";
import type { OrderingStatus } from "@/lib/cafeOrdering";

type Props = {
  status: OrderingStatus | null;
  /** PUT endpoint that takes { open, note } and returns { ordering }. */
  endpoint: "/api/admin/cafe-ordering" | "/api/cafe/ordering";
  onChange: (status: OrderingStatus) => void;
  /** Larger touch target for the POS. */
  size?: "md" | "lg";
};

/**
 * A small control: a green dot while customers can order online, red while they cannot, and an
 * icon for the action it will take (pause when open, resume when paused). The full wording is in
 * the tooltip and the screen-reader label.
 */
export default function OrderingSwitch({ status, endpoint, onChange, size = "md" }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (!status) return null;

  const paused = !status.switchOpen;
  const online = status.switchOpen && status.staffOnline;
  const label = paused
    ? `Online orders paused${status.changedBy ? ` by ${status.changedBy}` : ""}`
    : status.staffOnline ? "Online orders open" : "Online orders closed: no staff screen open";
  const action = paused ? "Resume online orders" : "Pause online orders";

  async function toggle() {
    const open = paused;
    if (!open && !window.confirm("Pause online food orders? Customers will see that ordering is paused until you resume it.")) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ open }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ordering) throw new Error(data?.error || "Could not change online ordering.");
      onChange(data.ordering);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change online ordering.");
    } finally {
      setSaving(false);
    }
  }

  const height = size === "lg" ? "min-h-12 min-w-12" : "min-h-10 min-w-10";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={saving}
        title={`${label}. Tap to ${action.toLowerCase()}.`}
        aria-label={`${label}. ${action}`}
        className={`inline-flex ${height} items-center justify-center gap-2 rounded-md border-2 border-[#c9d2de] bg-white px-3 text-[#4a5568] hover:bg-[#eef1f5] disabled:opacity-50`}
      >
        <span
          className={`h-3 w-3 shrink-0 rounded-full ${online ? "bg-emerald-500" : "bg-red-500"}`}
          aria-hidden="true"
        />
        {paused ? (
          // Play: resume
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <polygon points="7 4 20 12 7 20 7 4" />
          </svg>
        ) : (
          // Pause
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6" y="4" width="4" height="16" rx="1" />
            <rect x="14" y="4" width="4" height="16" rx="1" />
          </svg>
        )}
      </button>
      {error && (
        <p role="alert" className="absolute right-0 top-full z-40 mt-1 w-56 rounded-md border border-red-300 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 shadow">
          {error}
        </p>
      )}
    </div>
  );
}
