// Validation for the admin movie forms (Now Showing and Coming Soon). Pure, so it is unit tested.

export type ShowtimeInput = { time: string; format: string };

export type MovieInput = {
  title: string;
  language: string | null;
  certification: string | null;
  dimension: string | null;
  posterUrl: string | null;
  mobileBgUrl: string | null;
  desktopBgUrl: string | null;
  isNowShowing: boolean;
  showtimes: ShowtimeInput[];
};

export type UpcomingInput = { title: string; language: string | null; releaseDate: Date | null; posterUrl: string | null };

export const DEFAULT_SHOW_FORMAT = "4K DOLBY ATMOS";
const MAX_SHOWTIMES = 12;

class InvalidInput extends Error {}

function text(value: unknown, field: string, max: number, required = false): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) throw new InvalidInput(`${field} is required.`);
    return null;
  }
  if (typeof value !== "string") throw new InvalidInput(`${field} must be text.`);
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) {
    if (required) throw new InvalidInput(`${field} is required.`);
    return null;
  }
  if (trimmed.length > max) throw new InvalidInput(`${field} must be at most ${max} characters.`);
  return trimmed;
}

/** An https image URL, or a path to a file on this site ("/uploads/x.jpg"). */
function imageUrl(value: unknown, field: string): string | null {
  const url = text(value, field, 2000);
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    if (new URL(url).protocol === "https:") return url;
  } catch {
    /* falls through */
  }
  throw new InvalidInput(`${field} must be an https:// link or an uploaded image.`);
}

/** "18:30", "18:30:00", "6:30 pm" → "18:30". */
export function normalizeShowtime(value: string): string | null {
  const twentyFour = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value.trim());
  if (twentyFour) return `${twentyFour[1].padStart(2, "0")}:${twentyFour[2]}`;
  const twelve = /^(0?[1-9]|1[0-2]):([0-5]\d)\s*([ap])\.?m\.?$/i.exec(value.trim());
  if (!twelve) return null;
  const hour = (Number(twelve[1]) % 12) + (twelve[3].toLowerCase() === "p" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${twelve[2]}`;
}

function showtimes(value: unknown): ShowtimeInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InvalidInput("Showtimes must be a list.");
  const result: ShowtimeInput[] = [];
  for (const entry of value) {
    const raw = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    if (typeof raw.time === "string" && !raw.time.trim()) continue; // empty row in the form
    const time = typeof raw.time === "string" ? normalizeShowtime(raw.time) : null;
    if (!time) throw new InvalidInput(`"${String(raw.time ?? "")}" is not a valid show time. Use the time picker.`);
    const format = text(raw.format, "Show format", 100) ?? DEFAULT_SHOW_FORMAT;
    if (result.some((show) => show.time === time && show.format === format)) continue;
    result.push({ time, format });
  }
  if (result.length > MAX_SHOWTIMES) throw new InvalidInput(`A movie can have at most ${MAX_SHOWTIMES} show times.`);
  return result.sort((a, b) => a.time.localeCompare(b.time));
}

function releaseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new InvalidInput("Release date must be a date.");
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!date || date.toISOString().slice(0, 10) !== match![0] || date.getUTCFullYear() < 2000 || date.getUTCFullYear() > 2100) {
    throw new InvalidInput("Release date is not a valid date.");
  }
  return date;
}

function parse<T>(body: unknown, build: (data: Record<string, unknown>) => T): T | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Invalid request.";
  try {
    return build(body as Record<string, unknown>);
  } catch (error) {
    if (error instanceof InvalidInput) return error.message;
    throw error;
  }
}

/** The validated movie, or an error message for the admin. */
export function parseMovieInput(body: unknown): MovieInput | string {
  return parse(body, (data) => {
    if (data.isNowShowing !== undefined && typeof data.isNowShowing !== "boolean") throw new InvalidInput("Now Showing must be on or off.");
    return {
      title: text(data.title, "Title", 255, true)!,
      language: text(data.language, "Language", 100),
      certification: text(data.certification, "Certificate", 50),
      dimension: text(data.dimension, "Format", 50),
      posterUrl: imageUrl(data.posterUrl, "Poster"),
      mobileBgUrl: imageUrl(data.mobileBgUrl, "Mobile background"),
      desktopBgUrl: imageUrl(data.desktopBgUrl, "Desktop background"),
      isNowShowing: data.isNowShowing ?? true,
      showtimes: showtimes(data.showtimes),
    } as MovieInput;
  });
}

/** The validated Coming Soon movie, or an error message for the admin. */
export function parseUpcomingInput(body: unknown): UpcomingInput | string {
  return parse(body, (data) => ({
    title: text(data.title, "Title", 255, true)!,
    language: text(data.language, "Language", 100),
    releaseDate: releaseDate(data.releaseDate),
    posterUrl: imageUrl(data.posterUrl, "Poster"),
  }));
}

/** A route's numeric id, or null. */
export function parseRecordId(value: string) {
  return /^\d{1,9}$/.test(value) && Number(value) >= 1 ? Number(value) : null;
}
