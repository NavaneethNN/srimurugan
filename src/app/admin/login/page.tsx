"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { safeRedirectPath } from "@/lib/safeRedirect";

export default function AdminLogin() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      if (res.ok) {
        // Back to the page that sent the admin here, if it is on this site.
        router.push(safeRedirectPath(new URLSearchParams(window.location.search).get("redirect"), "/admin/dashboard"));
        router.refresh();
      } else if (res.status === 401) {
        setError("Wrong user name or password. Please try again.");
      } else {
        // Lockout (429) or server problem: the server says which.
        const data = await res.json().catch(() => null);
        setError(data?.error || "Sign-in is unavailable right now. Please try again shortly.");
      }
    } catch {
      setError("Network error communicating with server. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#eef1f5] px-4 py-8 text-[#1a2433]">
      {/* Brand strip, as in back-office sign-in screens */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[#1f5fbf]" />

      <div className="relative w-full max-w-md">
        {/* Cinema Brand Header */}
        <div className="mb-6 flex flex-col items-center text-center">
          <Link href="/" className="group flex flex-col items-center transition hover:opacity-90">
            <div className="relative mb-3 flex h-20 w-20 items-center justify-center rounded-lg bg-[#1a2433] p-3 shadow-sm">
              <Image
                src="/logo.png"
                alt="Sri Murugan Cinema"
                width={64}
                height={64}
                className="object-contain"
                priority
              />
            </div>

            <h1 className="mt-1 text-xl font-semibold text-[#1a2433] sm:text-2xl">
              Sri Murugan Cinema
            </h1>
            <p className="mt-1 text-sm text-[#64748b]">
              Back Office sign in
            </p>
          </Link>
        </div>

        {/* Login Box */}
        <div className="rounded-lg border border-[#dde3ea] bg-white p-5 xs:p-6 sm:p-8 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-username" className="block text-sm font-medium text-[#1a2433]">
                User name
              </label>
              <input
                id="admin-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-2 h-11 w-full rounded-md border border-[#c9d2de] bg-white px-4 text-sm text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
                placeholder="Your admin user name"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                autoFocus
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-sm font-medium text-[#1a2433]">
                Password
              </label>
              <div className="relative mt-2">
                <input
                  id="admin-password"
                  autoComplete="current-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-11 w-full rounded-md border border-[#c9d2de] bg-white pl-4 pr-11 text-sm text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
                  placeholder="Enter your password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#4a5568] hover:text-[#1a2433]"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? (
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-md border border-rose-500/40 bg-rose-50 p-3 text-xs font-semibold text-rose-700"
              >
                <svg className="h-4 w-4 shrink-0 text-rose-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] text-sm font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-60"
            >
              {loading ? (
                <>
                  <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  </svg>
                  <span>Authenticating...</span>
                </>
              ) : (
                <>
                  <span>Sign in</span>
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                </>
              )}
            </button>
          </form>

          {/* Quick link back */}
          <div className="mt-6 flex items-center justify-between border-t border-[#dde3ea] pt-4 text-xs text-[#4a5568]">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 transition hover:text-[#1f5fbf]"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span>Back to Cinema website</span>
            </Link>

            <Link
              href="/cafe/login"
              className="inline-flex items-center gap-1 font-medium text-[#1f5fbf] transition hover:underline"
            >
              Staff POS Login <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Footer Security Badge */}
        <div className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-[#64748b]">
          <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>Authorized cinema personnel only • Session protected</span>
        </div>
      </div>
    </main>
  );
}
