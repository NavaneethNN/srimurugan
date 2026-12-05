import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";

const BOOKING_URL =
  "https://in.bookmyshow.com/cinemas/COIM/murugan-cinemas-ac-4k-atmos-thudiyalur/buytickets/MCTC/";

const highlights = [
  { value: "4K", label: "Barco Laser Projection" },
  { value: "64", label: "Channel Dolby Atmos" },
  { value: "AC", label: "Push-Back Seating" },
  { value: "1971", label: "Serving Coimbatore" },
];

const info = [
  {
    label: "Location",
    value: "Mettupalayam Road, Thudiyalur",
    icon: (
      <>
        <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z" />
        <circle cx="12" cy="10" r="2.5" />
      </>
    ),
  },
  {
    label: "Open Daily",
    value: "10:00 AM – 10:00 PM",
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  },
  {
    label: "Food to your seat",
    value: "Order snacks online",
    icon: (
      <>
        <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
        <path d="M15 2v19" />
        <path d="M6 2v7a3 3 0 0 0 6 0V2" />
        <path d="M9 2v19" />
      </>
    ),
  },
];

export default function Hero() {
  return (
    <section id="home" className="relative overflow-hidden bg-[#080808] pt-[68px] text-white">
      {/* Background */}
      <Image
        src="/hero-cinema.png"
        alt=""
        fill
        priority
        sizes="100vw"
        className="object-cover object-center opacity-60"
      />
      <div className="absolute inset-0 bg-gradient-to-r from-[#080808] via-[#080808]/80 to-[#080808]/20" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#080808] via-transparent to-[#080808]/50" />
      <div className="pointer-events-none absolute -left-32 top-1/3 h-96 w-96 rounded-full bg-[#c9993a]/15 blur-[120px]" />

      <div className="relative mx-auto flex min-h-[calc(100svh-68px-5.5rem)] max-w-7xl flex-col justify-center px-5 py-14 sm:px-6 sm:py-20 lg:px-8 lg:py-24">
        <div className="max-w-3xl">
          <p className="inline-flex items-center gap-3 text-[0.68rem] font-semibold uppercase tracking-[0.22em] text-[#e8be6a] sm:text-xs">
            <span className="h-px w-8 bg-[#e8be6a]" aria-hidden="true" />
            Coimbatore&apos;s Premium Cinema · Since 1971
          </p>

          <h1 className="mt-6 font-[family-name:var(--font-cormorant)] text-[clamp(2.9rem,9vw,6.5rem)] font-semibold leading-[0.95] tracking-tight">
            Every film deserves
            <span className="block italic text-[#e8be6a]">a grand screen.</span>
          </h1>

          <p className="mt-6 max-w-xl text-base leading-7 text-white/80 sm:text-lg sm:leading-8">
            Stunning 4K laser projection, immersive Dolby Atmos sound and
            push-back seating — a cinema experience crafted for Coimbatore.
          </p>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href={BOOKING_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded bg-[#c9993a] px-8 text-sm font-bold uppercase tracking-[0.12em] text-[#080808] shadow-[0_10px_30px_rgba(201,153,58,0.3)] transition hover:-translate-y-0.5 hover:bg-[#e8be6a] sm:w-auto"
            >
              Book Tickets <Icon name="arrowUpRight" className="h-4 w-4" />
            </Link>
            <a
              href="#now-showing"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded border border-white/40 px-7 text-sm font-semibold uppercase tracking-[0.12em] text-white transition hover:border-[#e8be6a] hover:text-[#e8be6a] sm:w-auto"
            >
              Now Showing <Icon name="arrowRight" className="h-4 w-4" />
            </a>
            <Link
              href="/order-food"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 px-3 text-sm font-semibold text-white/80 underline-offset-4 transition hover:text-[#e8be6a] hover:underline sm:w-auto"
            >
              Order Snacks
            </Link>
          </div>
        </div>

        {/* Highlights */}
        <dl className="mt-14 grid max-w-3xl grid-cols-2 gap-x-6 gap-y-6 border-t border-white/15 pt-7 sm:grid-cols-4">
          {highlights.map((h) => (
            <div key={h.label}>
              <dt className="text-3xl font-bold tabular-nums tracking-tight text-[#e8be6a] sm:text-4xl">
                {h.value}
              </dt>
              <dd className="mt-1 text-[0.68rem] font-semibold uppercase leading-4 tracking-[0.12em] text-white/70">
                {h.label}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Quick info strip */}
      <div className="relative border-t border-white/10 bg-[#0d0c0a]/90 backdrop-blur">
        <div className="mx-auto grid max-w-7xl gap-px px-5 sm:grid-cols-3 sm:px-6 lg:px-8">
          {info.map((item) => (
            <div key={item.label} className="flex items-center gap-4 py-4 sm:py-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#c9993a]/40 text-[#e8be6a]">
                <svg
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {item.icon}
                </svg>
              </span>
              <div>
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.2em] text-[#e8be6a]">
                  {item.label}
                </p>
                <p className="mt-0.5 text-sm font-medium text-white/90">{item.value}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
