"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type Props = {
  /** What the password opens, e.g. "printer settings". */
  purpose: string;
  onUnlocked: () => void;
  onCancel: () => void;
};

/** Asks for an admin's user name and password on a cafe screen (checked by the server) before an admin-only action. */
export default function AdminPasswordPrompt({ purpose, onUnlocked, onCancel }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setChecking(true);
    setError("");
    try {
      const response = await fetch("/api/cafe/printer-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) {
        onUnlocked();
        return;
      }
      setError(data?.error || "Could not check the password. Try again.");
      setPassword("");
      document.getElementById("admin-password")?.focus();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-password-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <form onSubmit={(event) => void submit(event)} className="w-full max-w-sm rounded-lg border border-[#c9d2de] bg-white p-5 text-[#1a2433] shadow-sm">
        <h2 id="admin-password-title" className="text-xl font-bold">Admin sign-in needed</h2>
        <p className="mt-1 text-sm text-[#4a5568]">Only an admin can change the {purpose}.</p>
        <label htmlFor="admin-username" className="mt-4 block text-sm font-semibold">Admin user name</label>
        <input
          ref={input}
          id="admin-username"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          className="mt-1.5 min-h-12 w-full rounded-md border-2 border-[#c9d2de] px-3 text-base outline-none focus:border-[#1f5fbf]"
        />
        <label htmlFor="admin-password" className="mt-3 block text-sm font-semibold">Password</label>
        <input
          id="admin-password"
          type="password"
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1.5 min-h-12 w-full rounded-md border-2 border-[#c9d2de] px-3 text-base outline-none focus:border-[#1f5fbf]"
        />
        {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button
            type="submit"
            disabled={checking || !username.trim() || !password}
            className="min-h-12 flex-[2] rounded-lg bg-[#1f5fbf] px-4 text-base font-bold text-white hover:bg-[#174a96] disabled:opacity-60"
          >
            {checking ? "Checking…" : "Open settings"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="min-h-12 flex-1 rounded-lg border-2 border-[#c9d2de] bg-white px-4 text-base font-bold text-[#4a5568] hover:bg-[#eef1f5]"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
