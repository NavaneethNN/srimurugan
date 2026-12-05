"use client";

import { FormEvent, useState, useRef, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";

export default function CafeLoginPage() {
  const router = useRouter();
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number | null>(null);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, []);

  // Cooldown countdown timer for rate limiting
  useEffect(() => {
    if (rateLimitSeconds === null || rateLimitSeconds <= 0) return;

    const timer = setInterval(() => {
      setRateLimitSeconds((prev) => {
        if (prev === null || prev <= 1) {
          setError("");
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [rateLimitSeconds]);

  const pin = digits.join("");

  const handleLogin = useCallback(async (pinValue: string) => {
    if (pinValue.length !== 4 && pinValue.length !== 6) {
      setError("Please enter your 4 or 6-digit staff PIN.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/cafe/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pinValue }),
      });

      const data = await response.json();

      if (response.status === 429) {
        const retryHeader = response.headers.get("Retry-After");
        const seconds = retryHeader ? parseInt(retryHeader, 10) : 60;
        setRateLimitSeconds(isNaN(seconds) ? 60 : seconds);
        setError("Too many failed attempts. Security cooldown active.");
        setDigits(["", "", "", "", "", ""]);
        return;
      }

      if (!response.ok) {
        setError(data.error || "Invalid PIN. Please check and try again.");
        setDigits(["", "", "", "", "", ""]);
        inputRefs.current[0]?.focus();
        return;
      }

      router.push("/cafe/pos");
      router.refresh();
    } catch {
      setError("Connection error communicating with terminal. Please retry.");
      setDigits(["", "", "", "", "", ""]);
      inputRefs.current[0]?.focus();
    } finally {
      setLoading(false);
    }
  }, [router]);

  const handleDigitChange = (index: number, value: string) => {
    if (loading || rateLimitSeconds !== null) return;
    const cleaned = value.replace(/\D/g, "");
    if (!cleaned) {
      const updated = [...digits];
      updated[index] = "";
      setDigits(updated);
      return;
    }

    if (cleaned.length === 1) {
      const updated = [...digits];
      updated[index] = cleaned;
      setDigits(updated);

      if (index < 5) {
        inputRefs.current[index + 1]?.focus();
      }

      const fullPin = updated.join("");
      if (fullPin.length === 6) {
        void handleLogin(fullPin);
      }
    } else {
      // Pasted or autofilled multiple digits
      const chars = cleaned.slice(0, 6).split("");
      const updated = ["", "", "", "", "", ""];
      for (let i = 0; i < 6; i++) {
        if (chars[i]) updated[i] = chars[i];
      }
      setDigits(updated);

      const nextIndex = Math.min(chars.length, 5);
      inputRefs.current[nextIndex]?.focus();

      const fullPin = updated.join("");
      if ((fullPin.length === 4 || fullPin.length === 6) && chars.length === cleaned.length) {
        void handleLogin(fullPin);
      }
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (!digits[index] && index > 0) {
        e.preventDefault();
        const updated = [...digits];
        updated[index - 1] = "";
        setDigits(updated);
        inputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const currentPin = digits.join("");
      if (currentPin.length === 4 || currentPin.length === 6) {
        void handleLogin(currentPin);
      } else {
        setError("Please enter your 4 or 6-digit staff PIN.");
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < 5) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    if (loading || rateLimitSeconds !== null) return;
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;

    const chars = pasted.split("");
    const updated = ["", "", "", "", "", ""];
    for (let i = 0; i < chars.length; i++) {
      updated[i] = chars[i];
    }
    setDigits(updated);

    const nextIndex = Math.min(chars.length, 5);
    inputRefs.current[nextIndex]?.focus();

    if (pasted.length === 4 || pasted.length === 6) {
      void handleLogin(pasted);
    }
  };

  const clearPin = () => {
    setDigits(["", "", "", "", "", ""]);
    setError("");
    inputRefs.current[0]?.focus();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleLogin(pin);
  };

  const isSubmitReady = (pin.length === 4 || pin.length === 6) && !loading && rateLimitSeconds === null;

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#eef1f5] px-4 py-8 text-[#1a2433]">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[#1f5fbf]" />

      <div className="relative w-full max-w-sm sm:max-w-md">
        {/* Cinema Brand Header */}
        <div className="mb-6 flex flex-col items-center text-center">
          <Link href="/" className="group flex flex-col items-center transition hover:opacity-90">
            <div className="relative mb-3 flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-lg bg-[#1a2433] p-2.5 sm:p-3 shadow-sm">
              <Image
                src="/logo.png"
                alt="Sri Murugan Cinema"
                width={64}
                height={64}
                className="object-contain"
                priority
              />
            </div>

            <h1 className="text-2xl font-bold text-[#1a2433] sm:text-3xl">Cafe Orders</h1>
            <p className="mt-1 text-base text-[#4a5568]">Sri Murugan Cinema · Staff sign in</p>
          </Link>
        </div>

        {/* PIN Entry Card */}
        <div className="rounded-lg border border-[#dde3ea] bg-white p-5 xs:p-6 sm:p-8 shadow-sm">
          <form onSubmit={handleSubmit}>
            <div className="mb-5 text-center">
              <h2 className="text-xl font-bold text-[#1a2433]">Enter your PIN</h2>
              <p className="mt-1 text-base text-[#4a5568]">Type the numbers given to you</p>
            </div>

            {/* PIN Inputs */}
            <div className="mb-5 flex justify-center gap-1.5 xs:gap-2 sm:gap-2.5">
              {[0, 1, 2, 3, 4, 5].map((index) => {
                const isFilled = digits[index] !== "";
                return (
                  <div key={index} className="relative flex flex-col items-center">
                    <input
                      ref={(el) => {
                        inputRefs.current[index] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={1}
                      value={digits[index]}
                      onChange={(e) => handleDigitChange(index, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(index, e)}
                      onPaste={handlePaste}
                      disabled={loading || rateLimitSeconds !== null}
                      aria-label={`PIN digit ${index + 1}`}
                      className={`h-14 w-10 xs:w-11 sm:h-16 sm:w-14 rounded-md border-2 text-center font-mono text-lg font-bold transition-all sm:text-2xl text-transparent caret-transparent select-none ${
                        isFilled
                          ? "border-[#1f5fbf] bg-[#1f5fbf]/10"
                          : "border-[#c9d2de] bg-white focus:border-[#1f5fbf] focus:bg-[#f7f9fc] focus:outline-none focus:ring-1 focus:ring-[#1f5fbf]/50"
                      } disabled:opacity-50`}
                      style={{
                        color: "transparent",
                        WebkitTextFillColor: "transparent",
                        caretColor: "transparent",
                      }}
                    />
                    {isFilled && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#1a2433]"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Clear PIN action if digits entered */}
            {pin.length > 0 && !loading && (
              <div className="mb-4 flex justify-center">
                <button
                  type="button"
                  onClick={clearPin}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border-2 border-[#c9d2de] bg-white px-4 text-base font-semibold text-[#4a5568] hover:border-rose-500/40 hover:bg-rose-50 hover:text-rose-700 transition"
                >
                  <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                  <span>Clear</span>
                </button>
              </div>
            )}

            {/* Rate limit warning */}
            {rateLimitSeconds !== null && (
              <div
                role="alert"
                className="mb-4 flex items-center justify-between rounded-md border border-amber-500/40 bg-amber-50 p-3 text-xs font-semibold text-amber-700"
              >
                <div className="flex items-center gap-2">
                  <svg className="h-4 w-4 shrink-0 text-amber-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  <span>Security cooldown active</span>
                </div>
                <span className="font-mono font-bold text-amber-700">{rateLimitSeconds}s</span>
              </div>
            )}

            {/* Error Message */}
            {error && rateLimitSeconds === null && (
              <div
                role="alert"
                className="mb-4 flex items-center gap-2.5 rounded-md border border-rose-500/40 bg-rose-50 p-3 text-xs font-semibold text-rose-700"
              >
                <svg className="h-4 w-4 shrink-0 text-rose-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{error}</span>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={!isSubmitReady}
              className={`flex min-h-14 w-full items-center justify-center gap-2 rounded-lg text-xl font-bold transition ${
                isSubmitReady
                  ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white shadow-sm active:scale-[0.98]"
                  : "border border-[#c9d2de] bg-[#f7f9fc] text-[#64748b] cursor-not-allowed"
              }`}
            >
              {loading ? (
                <>
                  <svg className="h-4 w-4 animate-spin text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  </svg>
                  <span>Signing In...</span>
                </>
              ) : (
                <>
                  <span>Sign In</span>
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                </>
              )}
            </button>
          </form>

          {/* Quick Footer Links */}
          <div className="mt-6 flex items-center justify-between border-t border-[#dde3ea] pt-4 text-sm text-[#4a5568]">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 transition hover:text-[#1f5fbf]"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span>Cinema Home</span>
            </Link>

            <Link
              href="/admin/login"
              className="inline-flex items-center gap-1 font-medium text-[#64748b] transition hover:text-[#1f5fbf]"
            >
              Admin Portal <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Security Notice & PIN Information */}
        <div className="mt-6 space-y-1.5 text-center text-xs text-[#64748b]">
          <div className="flex items-center justify-center gap-2">
            <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span>Authorized Sri Murugan Staff Only • Terminal Protected</span>
          </div>
          <p>
            PINs can only be set or updated by cinema management in the{" "}
            <Link href="/admin/cafe-users" className="text-[#1f5fbf] hover:underline font-semibold">
              Admin Portal
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
