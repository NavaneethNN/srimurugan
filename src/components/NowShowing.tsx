"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { canOptimizeImage } from "@/lib/imageHosts";

interface Showtime {
  id: number;
  time: string;
  format: string;
}

interface Movie {
  id: number;
  title: string;
  language?: string;
  certification?: string;
  dimension?: string;
  posterUrl?: string;
  mobileBgUrl?: string;
  desktopBgUrl?: string;
  showtimes: Showtime[];
}

function to12h(time: string) {
  const [h, m] = time.split(":").map(Number);
  if (isNaN(h) || isNaN(m)) return time;
  const suffix = h >= 12 ? "PM" : "AM";
  return `${String(h % 12 || 12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${suffix}`;
}

const AUTOPLAY_DURATION_MS = 7000;

let cachedMovies: Movie[] | null = null;

export default function NowShowing() {
  const [movies, setMovies] = useState<Movie[]>(() => cachedMovies || []);
  const [loading, setLoading] = useState(() => !cachedMovies || cachedMovies.length === 0);
  const [current, setCurrent] = useState(0);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [isPaused, setIsPaused] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/movies")
      .then((response) => response.json())
      .then((data) => {
        if (Array.isArray(data.movies)) {
          cachedMovies = data.movies;
          setMovies(data.movies);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Auto-advance is driven by the active thumbnail's CSS progress animation (see the poster
  // rail): when it ends, the next film is shown. No timer re-renders the section while it runs.
  function switchMovie(index: number) {
    setCurrent(index);
  }

  function nextMovie() {
    if (movies.length <= 1) return;
    setCurrent((index) => (index + 1) % movies.length);
  }

  function prevMovie() {
    if (movies.length <= 1) return;
    setCurrent((index) => (index - 1 + movies.length) % movies.length);
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
    setIsPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setIsPaused(false);
    if (touchStartX === null || movies.length <= 1) return;
    const touchEndX = e.changedTouches[0].clientX;
    const diff = touchStartX - touchEndX;
    if (Math.abs(diff) > 45) {
      if (diff > 0) {
        nextMovie();
      } else {
        prevMovie();
      }
    }
    setTouchStartX(null);
  };

  const movie = movies[current];
  const poster = movie?.posterUrl || movie?.desktopBgUrl || movie?.mobileBgUrl;

  return (
    <section
      id="now-showing"
      ref={containerRef}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="relative overflow-hidden bg-[#faf6ef] py-8 sm:py-16 lg:py-14"
    >
      {/* Ambient backdrop: same image as the poster, blurred */}
      {poster && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <Image
            key={`bg-${movie.id}-${poster}`}
            src={poster}
            unoptimized={!canOptimizeImage(poster)}
            alt=""
            fill
            sizes="100vw"
            className="scale-110 object-cover opacity-20 blur-3xl"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#faf6ef] via-[#faf6ef]/80 to-[#faf6ef]" />
        </div>
      )}

      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section header */}
        <div className="mb-4 text-center sm:mb-10 lg:mb-8">
          <p className="inline-flex items-center gap-3 text-[0.68rem] font-semibold uppercase tracking-[0.25em] text-gold sm:text-xs">
            <span className="h-px w-8 bg-gold/70" aria-hidden="true" />
            In Theatres
            <span className="h-px w-8 bg-gold/70" aria-hidden="true" />
          </p>
          <h2 className="mt-1.5 font-[family-name:var(--font-cormorant)] text-3xl font-semibold text-foreground sm:mt-3 sm:text-5xl">
            Now Showing
          </h2>
          <p className="mx-auto mt-3 hidden max-w-xl text-sm text-muted sm:block sm:text-base">
            Catch the latest releases in 4K Barco laser projection with Dolby Atmos sound.
          </p>
        </div>

        {loading ? (
          <div className="flex min-h-[200px] items-center justify-center sm:min-h-[420px]">
            <div className="text-center">
              <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-surface-border border-t-gold" />
              <p className="mt-4 text-xs tracking-wider text-muted">Loading current showtimes…</p>
            </div>
          </div>
        ) : !movie ? (
          <div className="rounded-2xl border border-surface-border bg-card px-6 py-10 text-center sm:py-20">
            <svg className="mx-auto h-14 w-14 text-gold/70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect width="20" height="15" x="2" y="7" rx="2" />
              <path d="m4 7 3-4h3l-3 4" />
              <path d="m11 7 3-4h3l-3 4" />
            </svg>
            <p className="mt-4 text-xl font-semibold text-foreground">No movies currently showing</p>
            <p className="mt-2 text-sm text-muted">Check back soon for upcoming releases</p>
          </div>
        ) : (
          <>
            {/* Featured film */}
            <div
              className="touch-pan-y overflow-hidden rounded-2xl border border-surface-border bg-card shadow-[0_24px_60px_rgba(73,51,28,0.14)]"
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
            >
              <div className="flex flex-col items-center gap-3 p-3.5 sm:p-5 md:grid md:grid-cols-[minmax(0,230px)_1fr] md:items-center md:gap-x-10 md:gap-y-0 md:p-8 lg:grid-cols-[minmax(0,260px)_1fr] lg:gap-x-12">
                {/* Poster - identical on all screen sizes */}
                <div className="w-[112px] sm:w-[140px] md:row-span-2 md:w-full">
                  <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-stone-900 shadow-[0_12px_28px_rgba(56,35,14,0.25)] ring-1 ring-black/10 sm:rounded-2xl">
                    {poster ? (
                      <Image
                        key={`poster-${movie.id}-${poster}`}
                        src={poster}
                        unoptimized={!canOptimizeImage(poster)}
                        alt={`${movie.title} poster`}
                        fill
                        priority
                        sizes="(max-width: 640px) 112px, (max-width: 768px) 140px, 260px"
                        className="object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-amber-950/60 via-stone-950 to-black font-[family-name:var(--font-cormorant)] text-2xl text-gold">
                        {movie.title}
                      </div>
                    )}
                    <div className="absolute left-3 top-3 hidden items-center gap-1.5 rounded-full bg-black/70 px-3 py-1 backdrop-blur-md md:flex">
                      <span className="relative flex h-2 w-2">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                      </span>
                      <span className="text-[0.62rem] font-bold uppercase tracking-wider text-white">Now Playing</span>
                    </div>
                  </div>
                </div>

                {/* Details */}
                <div className="min-w-0 text-center md:self-end md:text-left">
                  <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 md:justify-start">
                    {movie.certification && (
                      <span className="rounded border border-foreground/30 px-2 py-0.5 text-[0.68rem] font-bold text-foreground sm:px-2.5 sm:text-xs">
                        {movie.certification}
                      </span>
                    )}
                    {movie.language && (
                      <span className="rounded bg-gold/15 px-2 py-0.5 text-[0.68rem] font-bold uppercase tracking-wider text-gold sm:px-2.5 sm:text-xs">
                        {movie.language}
                      </span>
                    )}
                    {movie.dimension && (
                      <span className="rounded border border-foreground/30 px-2 py-0.5 text-[0.68rem] font-semibold text-foreground sm:px-2.5 sm:text-xs">
                        {movie.dimension}
                      </span>
                    )}
                  </div>

                  <h3 className="mt-2 break-words font-[family-name:var(--font-cormorant)] text-xl font-semibold leading-[1.1] tracking-tight text-foreground sm:mt-4 sm:text-4xl md:text-5xl">
                    {movie.title}
                  </h3>

                  <div className="mt-3 hidden flex-wrap items-center gap-2 sm:flex md:mt-5">
                    {["4K Laser Projection", "Dolby Atmos"].map((f) => (
                      <span key={f} className="rounded-full border border-gold/30 bg-gold/10 px-3 py-1 text-[0.68rem] font-bold uppercase tracking-wider text-gold">
                        {f}
                      </span>
                    ))}
                  </div>

                </div>

                {/* Show times and actions: under the poster on phones, beside it from tablet up */}
                <div className="w-full text-center md:self-start md:text-left">
                  <div className="mb-3 hidden h-px bg-gradient-to-r from-surface-border to-transparent md:mt-5 md:block" />

                  {movie.showtimes.length > 0 ? (
                    <div>
                      <p id={`showtimes-${movie.id}`} className="text-[0.64rem] font-semibold uppercase tracking-[0.2em] text-muted sm:text-[0.68rem]">
                        Show times
                      </p>
                      {/* Times only: seats are chosen and booked on BookMyShow (Book Tickets). */}
                      <ul aria-labelledby={`showtimes-${movie.id}`} className="mt-2 flex flex-wrap justify-center gap-1.5 sm:mt-3 sm:gap-2.5 md:justify-start">
                        {movie.showtimes.map((showtime) => (
                          <li
                            key={showtime.id}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-surface-border bg-white px-2.5 text-xs font-semibold tabular-nums text-foreground sm:min-h-11 sm:gap-2 sm:px-4 sm:text-sm"
                          >
                            {to12h(showtime.time)}
                            {showtime.format && showtime.format !== "4K DOLBY ATMOS" && (
                              <span className="text-[0.65rem] font-bold uppercase tracking-wider text-gold">{showtime.format}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-sm text-muted">Showtimes will be announced soon.</p>
                  )}

                  <div className="mt-3.5 grid grid-cols-2 gap-2 sm:mt-6 sm:flex sm:gap-3 md:items-center">
                    <Link
                      href="https://in.bookmyshow.com/cinemas/COIM/murugan-cinemas-ac-4k-atmos-thudiyalur/buytickets/MCTC/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded bg-gold px-2 text-[0.66rem] font-bold uppercase tracking-[0.04em] sm:min-h-12 sm:gap-2 sm:px-7 sm:text-sm sm:tracking-[0.12em] text-foreground shadow-[0_10px_30px_rgba(132,79,23,0.25)] transition hover:-translate-y-0.5 hover:bg-gold-dark"
                    >
                      Book Tickets <Icon name="arrowUpRight" className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </Link>
                    <Link
                      href="/order-food"
                      className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded border border-gold/50 px-2 text-[0.66rem] font-semibold uppercase tracking-[0.04em] sm:min-h-12 sm:px-6 sm:text-sm sm:tracking-[0.12em] text-gold transition hover:bg-gold hover:text-foreground"
                    >
                      Order Snacks
                    </Link>
                  </div>
                </div>
              </div>
            </div>

            {/* Poster rail */}
            {movies.length > 1 && (
              <div className="mt-4 sm:mt-8">
                <div className="mb-2 flex items-center justify-between gap-4 sm:mb-3">
                  <p className="whitespace-nowrap text-[0.64rem] font-semibold uppercase tracking-[0.16em] text-gold sm:text-[0.68rem] sm:tracking-[0.2em]">
                    All Films · {movies.length}
                  </p>
                  <div className="flex items-center gap-1 rounded-full border border-surface-border bg-card px-2 py-1">
                    <button type="button" onClick={prevMovie} aria-label="Previous movie" className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition hover:bg-gold/10 hover:text-gold">
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
                    </button>
                    <span className="whitespace-nowrap px-1 text-xs font-bold tabular-nums text-foreground">
                      {String(current + 1).padStart(2, "0")} / {String(movies.length).padStart(2, "0")}
                    </span>
                    <button type="button" onClick={() => setIsPaused((prev) => !prev)} aria-label={isPaused ? "Resume auto slideshow" : "Pause auto slideshow"} className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition hover:bg-gold/10 hover:text-gold">
                      {isPaused ? (
                        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3" /></svg>
                      ) : (
                        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
                      )}
                    </button>
                    <button type="button" onClick={nextMovie} aria-label="Next movie" className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition hover:bg-gold/10 hover:text-gold">
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
                    </button>
                  </div>
                </div>

                <div className="touch-scroll-x no-scrollbar -mx-4 flex gap-2.5 overflow-x-auto px-4 pb-2 sm:mx-0 sm:gap-4 sm:px-0 sm:pb-3">
                  {movies.map((m, idx) => {
                    const isActive = idx === current;
                    const thumb = m.posterUrl || m.desktopBgUrl || m.mobileBgUrl;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => switchMovie(idx)}
                        aria-label={`Show ${m.title}`}
                        aria-current={isActive}
                        className={`group w-[76px] shrink-0 text-left transition sm:w-[120px] lg:w-[110px] ${isActive ? "" : "opacity-65 hover:opacity-100"}`}
                      >
                        <div
                          className={`relative aspect-[2/3] overflow-hidden rounded-xl bg-stone-900 transition ${
                            isActive ? "ring-2 ring-gold shadow-[0_10px_30px_rgba(132,79,23,0.25)]" : "ring-1 ring-black/10 group-hover:ring-black/30"
                          }`}
                        >
                          {thumb ? (
                            <Image src={thumb} unoptimized={!canOptimizeImage(thumb)} alt="" fill sizes="160px" className="object-cover" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs font-bold text-gold">{m.title}</div>
                          )}
                          {isActive && (
                            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/30">
                              {/* Keyed by film so it restarts on every change; pauses with the slideshow. */}
                              <div
                                key={`progress-${m.id}`}
                                className="h-full origin-left bg-gold"
                                style={{
                                  animation: `now-showing-progress ${AUTOPLAY_DURATION_MS}ms linear forwards`,
                                  animationPlayState: isPaused ? "paused" : "running",
                                }}
                                onAnimationEnd={nextMovie}
                              />
                            </div>
                          )}
                        </div>
                        <p className={`mt-1.5 truncate text-[0.68rem] font-semibold sm:mt-2 sm:text-xs ${isActive ? "text-gold" : "text-foreground"}`}>{m.title}</p>
                        <p className="hidden truncate text-[0.68rem] text-muted sm:block">{m.language || "Feature"}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
