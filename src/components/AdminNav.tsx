"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

// Back-office shell: light, Vista-style. A fixed left sidebar (grouped by function) plus a
// top status bar with breadcrumb and clock. Pages render it first inside a `lg:pl-60` <main>.

type NavItem = { href: string; label: string; icon: ReactNode };

const icon = (paths: ReactNode) => (
  <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {paths}
  </svg>
);

const groups: { heading: string; items: NavItem[] }[] = [
  {
    heading: "Operations",
    items: [
      {
        href: "/admin/dashboard",
        label: "Overview",
        icon: icon(<><rect width="7" height="9" x="3" y="3" rx="1" /><rect width="7" height="5" x="14" y="3" rx="1" /><rect width="7" height="9" x="14" y="12" rx="1" /><rect width="7" height="5" x="3" y="16" rx="1" /></>),
      },
      {
        href: "/admin/orders",
        label: "Food Orders",
        icon: icon(<><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" /><path d="M3 6h18" /><path d="M16 10a4 4 0 0 1-8 0" /></>),
      },
      {
        href: "/admin/order-history",
        label: "Order History",
        icon: icon(<><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></>),
      },
    ],
  },
  {
    heading: "Catalogue",
    items: [
      {
        href: "/admin/cafe",
        label: "Menu & Products",
        icon: icon(<><path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" /><path d="M15 2v19" /><path d="M6 2v7a3 3 0 0 0 6 0V2" /><path d="M9 2v19" /></>),
      },
      {
        href: "/admin/seat-layout",
        label: "Seat Layout",
        icon: icon(<><path d="M7 18v-6a5 5 0 0 1 10 0v6" /><path d="M5 21h14" /><path d="M5 18h14v3" /><path d="M9 12h6" /></>),
      },
      {
        href: "/admin/movies",
        label: "Movies & Shows",
        icon: icon(<><rect width="20" height="15" x="2" y="7" rx="2" /><path d="m4 7 3-4h3l-3 4" /><path d="m11 7 3-4h3l-3 4" /></>),
      },
    ],
  },
  {
    heading: "Administration",
    items: [
      {
        href: "/admin/cafe-users",
        label: "Staff & POS Users",
        icon: icon(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
      },
      {
        href: "/admin/vista",
        label: "Vista POS",
        icon: icon(<><path d="M9 17H7A5 5 0 0 1 7 7h2" /><path d="M15 7h2a5 5 0 1 1 0 10h-2" /><line x1="8" x2="16" y1="12" y2="12" /></>),
      },
    ],
  },
];

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);
  if (!now) return null;
  return (
    <span className="hidden text-sm tabular-nums text-[#4a5568] md:inline">
      {now.toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })}
      <span className="mx-2 text-[#c9d2de]">|</span>
      {now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
    </span>
  );
}

export default function AdminNav({ title }: { title: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      const response = await fetch("/api/admin/login", { method: "DELETE" });
      if (!response.ok) throw new Error("Could not sign out. Please retry.");
      router.replace("/admin/login");
      router.refresh();
    } catch {
      setError("Could not sign out. Please retry.");
    } finally {
      setSigningOut(false);
    }
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      {/* Brand */}
      <Link href="/admin/dashboard" className="flex items-center gap-3 border-b border-[#dde3ea] px-5 py-4" onClick={() => setMenuOpen(false)}>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#1a2433] p-1.5">
          <Image src="/logo.png" alt="" width={32} height={32} className="h-full w-auto object-contain" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold leading-tight text-[#1a2433]">Sri Murugan Cinema</span>
          <span className="mt-0.5 block text-xs text-[#64748b]">Back Office</span>
        </span>
      </Link>

      {/* Navigation */}
      <nav aria-label="Admin sections" className="flex-1 overflow-y-auto px-3 py-4">
        {groups.map((group) => (
          <div key={group.heading} className="mb-5">
            <p className="px-3 pb-1.5 text-xs font-semibold uppercase tracking-wide text-[#8a96a8]">{group.heading}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = pathname === item.href;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMenuOpen(false)}
                      className={`relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition ${
                        active
                          ? "bg-[#1f5fbf]/10 font-semibold text-[#1f5fbf] before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-[#1f5fbf]"
                          : "font-medium text-[#4a5568] hover:bg-[#eef1f5] hover:text-[#1a2433]"
                      }`}
                    >
                      <span className={active ? "text-[#1f5fbf]" : "text-[#8a96a8]"}>{item.icon}</span>
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer actions */}
      <div className="space-y-1 border-t border-[#dde3ea] p-3">
        <Link
          href="/cafe/pos"
          className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-[#4a5568] hover:bg-[#eef1f5] hover:text-[#1a2433]"
        >
          {icon(<><rect width="18" height="12" x="3" y="4" rx="2" /><line x1="2" x2="22" y1="20" y2="20" /></>)}
          Cafe POS Terminal
        </Link>
        <Link
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-[#4a5568] hover:bg-[#eef1f5] hover:text-[#1a2433]"
        >
          {icon(<><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></>)}
          View Live Website
        </Link>
        <button
          type="button"
          onClick={() => void signOut()}
          disabled={signingOut}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-[#4a5568] hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
        >
          {icon(<><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></>)}
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
        {error && <p role="alert" className="px-3 text-xs text-rose-700">{error}</p>}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 border-r border-[#dde3ea] bg-white lg:block">{sidebar}</aside>

      {/* Mobile drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Admin menu">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-slate-900/40" onClick={() => setMenuOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-xl">{sidebar}</aside>
        </div>
      )}

      {/* Top status bar */}
      <header className="sticky top-0 z-30 border-b border-[#dde3ea] bg-white">
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            className="-ml-1 rounded-md p-2 text-[#4a5568] hover:bg-[#eef1f5] lg:hidden"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <line x1="4" y1="6" x2="20" y2="6" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="18" x2="20" y2="18" />
            </svg>
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="flex items-center gap-2 text-sm">
              <li className="hidden text-[#64748b] sm:block">Back Office</li>
              <li className="hidden text-[#c9d2de] sm:block" aria-hidden="true">/</li>
              <li className="truncate font-semibold text-[#1a2433]" aria-current="page">{title}</li>
            </ol>
          </nav>
          <Clock />
          <Link
            href="/cafe/pos"
            className="inline-flex items-center rounded-md bg-[#1f5fbf] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#174a96] lg:hidden"
          >
            POS
          </Link>
        </div>
      </header>
    </>
  );
}
