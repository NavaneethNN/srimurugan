"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";

const CODE_LENGTH = 4;

type Step = "user" | "pin" | "create" | "confirm";

// For a touch screen: the 4-digit user name, then the 4-digit PIN, each on a big keypad. A new staff
// member (the admin only creates their user name) makes their own PIN: choose it, then repeat it.
// A physical keyboard works too. Admins with a name instead of a number use the text box.
export default function CafeLoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("user");
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [firstPin, setFirstPin] = useState("");
  const [typedName, setTypedName] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const locked = loading || rateLimitSeconds !== null;

  // Cooldown countdown after too many wrong tries.
  useEffect(() => {
    if (rateLimitSeconds === null || rateLimitSeconds <= 0) return;
    const timer = setInterval(() => {
      setRateLimitSeconds((previous) => {
        if (previous === null || previous <= 1) {
          setError("");
          return null;
        }
        return previous - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [rateLimitSeconds]);

  const finish = useCallback(async (path: "/api/cafe/auth" | "/api/cafe/auth/setup", userValue: string, pinValue: string, onFail: () => void) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: userValue, pin: pinValue }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 429) {
        const seconds = parseInt(response.headers.get("Retry-After") ?? "60", 10);
        setRateLimitSeconds(Number.isNaN(seconds) ? 60 : seconds);
        setError("Too many wrong tries. Please wait.");
        onFail();
        return;
      }
      if (!response.ok) {
        setError(data.error || "Something went wrong. Try again.");
        onFail();
        return;
      }
      router.push("/cafe/pos");
      router.refresh();
    } catch {
      setError("Cannot reach the server. Check the connection and try again.");
      onFail();
    } finally {
      setLoading(false);
    }
  }, [router]);

  // Does this user name already have a PIN, or is it the first sign-in?
  async function continueWithUser(userValue: string) {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/cafe/auth/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: userValue }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 429) {
        const seconds = parseInt(response.headers.get("Retry-After") ?? "60", 10);
        setRateLimitSeconds(Number.isNaN(seconds) ? 60 : seconds);
        setError("Too many tries. Please wait.");
        setUsername("");
        return;
      }
      if (!response.ok) {
        setError(data.error || "Could not check the user name. Try again.");
        setUsername("");
        return;
      }
      setStep(data.status === "setup" ? "create" : "pin");
    } catch {
      setError("Cannot reach the server. Check the connection and try again.");
      setUsername("");
    } finally {
      setLoading(false);
    }
  }

  function pressDigit(digit: string) {
    if (locked) return;
    setError("");
    if (step === "user") {
      const next = (username + digit).slice(0, CODE_LENGTH);
      setUsername(next);
      if (next.length === CODE_LENGTH) void continueWithUser(next);
      return;
    }
    const next = (pin + digit).slice(0, CODE_LENGTH);
    setPin(next);
    if (next.length < CODE_LENGTH) return;
    if (step === "pin") {
      void finish("/api/cafe/auth", username, next, () => setPin(""));
    } else if (step === "create") {
      setFirstPin(next);
      setPin("");
      setStep("confirm");
    } else if (next === firstPin) {
      void finish("/api/cafe/auth/setup", username, next, () => {
        setPin("");
        setFirstPin("");
        setStep("create");
      });
    } else {
      setError("The two PINs are different. Choose your PIN again.");
      setPin("");
      setFirstPin("");
      setStep("create");
    }
  }

  function backspace() {
    if (locked) return;
    setError("");
    if (step === "user") {
      setUsername(username.slice(0, -1));
    } else if (pin) {
      setPin(pin.slice(0, -1));
    } else if (step === "confirm") {
      setFirstPin("");
      setStep("create");
    } else {
      setUsername("");
      setStep("user");
    }
  }

  function startOver() {
    if (loading) return;
    setUsername("");
    setPin("");
    setFirstPin("");
    setError("");
    setStep("user");
    setTypedName(false);
  }

  // Physical keyboard: digits, Backspace; Escape starts over.
  useEffect(() => {
    if (typedName) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^\d$/.test(event.key)) pressDigit(event.key);
      else if (event.key === "Backspace") backspace();
      else if (event.key === "Escape") startOver();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function submitTypedName(event: FormEvent) {
    event.preventDefault();
    const name = username.trim().toLowerCase();
    if (name.length < 3) {
      setError("Type your user name.");
      return;
    }
    setUsername(name);
    setTypedName(false);
    void continueWithUser(name);
  }

  const entered = step === "user" ? username : pin;
  const creating = step === "create" || step === "confirm";
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#eef1f5] px-4 py-6 text-[#1a2433]">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[#1f5fbf]" />

      <div className="relative w-full max-w-sm sm:max-w-md">
        <div className="mb-4 flex flex-col items-center text-center">
          <Link href="/" className="flex flex-col items-center transition hover:opacity-90">
            <div className="relative mb-2 flex h-14 w-14 items-center justify-center rounded-lg bg-[#1a2433] p-2.5 shadow-sm">
              <Image src="/logo.png" alt="Sri Murugan Cinema" width={64} height={64} className="object-contain" priority />
            </div>
            <h1 className="text-2xl font-bold sm:text-3xl">Cafe Orders</h1>
            <p className="mt-0.5 text-base text-[#4a5568]">Sri Murugan Cinema · Staff sign in</p>
          </Link>
        </div>

        <div className="rounded-lg border border-[#dde3ea] bg-white p-4 shadow-sm sm:p-6">
          {/* Progress */}
          <div className="mb-4 flex items-center justify-center gap-2 text-sm font-semibold">
            <span className={`rounded-full px-3 py-1 ${step === "user" ? "bg-[#1f5fbf] text-white" : "bg-[#e8edf3] text-[#4a5568]"}`}>1 · User name</span>
            <span className="text-[#8a96a8]">→</span>
            <span className={`rounded-full px-3 py-1 ${step === "user" ? "bg-[#e8edf3] text-[#4a5568]" : "bg-[#1f5fbf] text-white"}`}>2 · PIN</span>
          </div>

          <div className="mb-4 text-center">
            <h2 className="text-xl font-bold">
              {step === "user" ? "Enter your user name" : step === "pin" ? "Enter your PIN" : step === "create" ? "Create your PIN" : "Repeat your PIN"}
            </h2>
            {step === "user" ? (
              <p className="mt-1 text-base text-[#4a5568]">The 4 digits given to you</p>
            ) : (
              <p className="mt-1 text-base text-[#4a5568]">
                User name <span className="font-mono font-bold text-[#1a2433]">{username}</span>{" "}
                <button type="button" onClick={startOver} disabled={loading} className="font-semibold text-[#1f5fbf] underline underline-offset-2">
                  Change
                </button>
              </p>
            )}
            {creating && (
              <p className="mx-auto mt-2 max-w-xs rounded-md bg-[#eef1f5] px-3 py-2 text-sm text-[#4a5568]">
                {step === "create"
                  ? "This is your first sign-in. Choose 4 digits you will remember. Only you will know them."
                  : "Type the same 4 digits again to confirm."}
              </p>
            )}
          </div>

          {typedName ? (
            <form onSubmit={submitTypedName} className="mb-4">
              <label htmlFor="typed-username" className="sr-only">User name</label>
              <input
                id="typed-username"
                ref={nameInput}
                autoFocus
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={40}
                value={username}
                onChange={(event) => setUsername(event.target.value.replace(/\s/g, ""))}
                placeholder="User name"
                className="h-14 w-full rounded-md border-2 border-[#c9d2de] px-4 text-center text-xl font-bold outline-none focus:border-[#1f5fbf]"
              />
              <button type="submit" className="mt-3 min-h-14 w-full rounded-lg bg-[#1f5fbf] text-xl font-bold text-white hover:bg-[#174a96]">
                Next
              </button>
            </form>
          ) : (
            <>
              {/* The digits so far: the user name is shown, the PIN is hidden */}
              <div className="mb-4 flex justify-center gap-3" aria-live="polite" aria-label={`${entered.length} of ${CODE_LENGTH} digits entered`}>
                {Array.from({ length: CODE_LENGTH }, (_, index) => {
                  const digit = entered[index];
                  return (
                    <div
                      key={index}
                      className={`flex h-16 w-14 items-center justify-center rounded-md border-2 font-mono text-3xl font-bold sm:w-16 ${
                        digit ? "border-[#1f5fbf] bg-[#1f5fbf]/10" : index === entered.length ? "border-[#1f5fbf] bg-white" : "border-[#c9d2de] bg-white"
                      }`}
                    >
                      {digit ? (step === "user" ? digit : <span className="h-4 w-4 rounded-full bg-[#1a2433]" aria-hidden="true" />) : ""}
                    </div>
                  );
                })}
              </div>

              {rateLimitSeconds !== null && (
                <div role="alert" className="mb-3 flex items-center justify-between rounded-md border border-amber-500/40 bg-amber-50 p-3 text-sm font-semibold text-amber-700">
                  <span>Security cooldown active</span>
                  <span className="font-mono font-bold">{rateLimitSeconds}s</span>
                </div>
              )}
              {error && rateLimitSeconds === null && (
                <div role="alert" className="mb-3 rounded-md border border-rose-500/40 bg-rose-50 p-3 text-center text-sm font-semibold text-rose-700">
                  {error}
                </div>
              )}

              {/* Keypad */}
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {keys.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => pressDigit(key)}
                    disabled={locked}
                    className="min-h-16 rounded-lg border-2 border-[#c9d2de] bg-white text-3xl font-bold transition active:scale-95 active:bg-[#eef1f5] disabled:opacity-50 sm:min-h-[4.5rem]"
                  >
                    {key}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={startOver}
                  disabled={loading || (!username && !pin)}
                  className="min-h-16 rounded-lg border-2 border-[#c9d2de] bg-[#f7f9fc] text-base font-bold text-[#4a5568] transition active:scale-95 disabled:opacity-40 sm:min-h-[4.5rem]"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => pressDigit("0")}
                  disabled={locked}
                  className="min-h-16 rounded-lg border-2 border-[#c9d2de] bg-white text-3xl font-bold transition active:scale-95 active:bg-[#eef1f5] disabled:opacity-50 sm:min-h-[4.5rem]"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={backspace}
                  disabled={locked || (step === "user" && !username)}
                  aria-label="Delete the last digit"
                  className="min-h-16 rounded-lg border-2 border-[#c9d2de] bg-[#f7f9fc] text-2xl font-bold text-[#4a5568] transition active:scale-95 disabled:opacity-40 sm:min-h-[4.5rem]"
                >
                  ⌫
                </button>
              </div>

              {loading && <p className="mt-3 text-center text-base font-semibold text-[#4a5568]">Signing in…</p>}
              {step === "user" && !loading && (
                <button
                  type="button"
                  onClick={() => {
                    setUsername("");
                    setTypedName(true);
                  }}
                  className="mt-4 w-full text-center text-sm font-semibold text-[#1f5fbf] underline underline-offset-2"
                >
                  My user name has letters (admin)
                </button>
              )}
            </>
          )}

          <div className="mt-5 flex items-center justify-between border-t border-[#dde3ea] pt-4 text-sm text-[#4a5568]">
            <Link href="/" className="inline-flex items-center gap-1.5 transition hover:text-[#1f5fbf]">
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span>Cinema Home</span>
            </Link>
            <Link href="/admin/login" className="inline-flex items-center gap-1 font-medium text-[#64748b] transition hover:text-[#1f5fbf]">
              Admin Portal <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-[#64748b]">
          User names and PINs are set by cinema management in the Admin Portal · Authorized staff only
        </p>
      </div>
    </main>
  );
}
