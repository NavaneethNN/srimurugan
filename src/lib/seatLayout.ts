// Auditorium seat layout (shared by server and browser).
//
// A layout is a list of sections (e.g. "First Class", "Box A"). Each section has rows; each row
// is written as a compact spec: blocks separated by "|" are split by an aisle, "a-b" is a run of
// seats, a single number is one seat, and "." is an empty slot (used to line seats up under the
// row above). Example: ". . 1-2 | 3-15 | 16-17".
//
// Seat codes (what is stored on an order and shown to staff):
//   section without prefix  -> row + number          e.g. "E12"
//   section with a prefix   -> prefix + " " + number e.g. "Box A 7"

export type SeatRow = {
  label: string;
  spec: string;
  /** Draw a walkway gap above this row. */
  gapBefore?: boolean;
};

export type SeatSection = {
  id: string;
  name: string;
  /** Shown above the section, e.g. "₹150". Display only. */
  priceLabel?: string;
  /** Box-style sections number seats across the whole section ("Box A 7"). */
  seatPrefix?: string;
  rows: SeatRow[];
};

export type SeatLayout = {
  version: 1;
  sections: SeatSection[];
  /** Seat codes that exist but cannot be chosen (broken, staff use…). */
  blocked: string[];
};

export type Slot = { kind: "seat"; number: number; code: string } | { kind: "empty" };
export type ParsedRow = { label: string; gapBefore: boolean; blocks: Slot[][] };

const FIRST_CLASS_STANDARD = "1-4 | 5-17 | 18-21";
const FIRST_CLASS_SHORT = ". . 1-2 | 3-15 | 16-17";

/** Sri Murugan Cinemas, Thudiyalur – A/C 4K Atmos auditorium. */
export const DEFAULT_SEAT_LAYOUT: SeatLayout = {
  version: 1,
  sections: [
    { id: "box-a", name: "Box A", priceLabel: "₹150", seatPrefix: "Box A", rows: [{ label: "A", spec: "1-6" }, { label: "A", spec: "7-12" }] },
    { id: "box-b", name: "Box B", priceLabel: "₹150", seatPrefix: "Box B", rows: [{ label: "A", spec: "1-6" }, { label: "A", spec: "7-12" }] },
    {
      id: "first-class",
      name: "First Class",
      priceLabel: "₹150",
      rows: [
        { label: "A", spec: "1-26" },
        ...["B", "C", "D", "E", "F", "G", "H", "I"].map((label) => ({ label, spec: FIRST_CLASS_STANDARD })),
        { label: "J", spec: FIRST_CLASS_SHORT },
        ...["K", "L", "M", "N", "O", "P"].map((label, index) => ({ label, spec: FIRST_CLASS_STANDARD, gapBefore: index === 0 })),
        ...["Q", "R", "S"].map((label, index) => ({ label, spec: FIRST_CLASS_STANDARD, gapBefore: index === 0 })),
        { label: "T", spec: FIRST_CLASS_SHORT },
      ],
    },
  ],
  blocked: [],
};

export function seatCode(section: Pick<SeatSection, "seatPrefix">, rowLabel: string, number: number) {
  return section.seatPrefix ? `${section.seatPrefix} ${number}` : `${rowLabel}${number}`;
}

/** Comparison key: case, spaces and the words "row"/"seat" don't matter ("Row e, seat 12" = "E12"). */
export function seatKey(value: string) {
  return value.toUpperCase().replace(/\b(ROW|SEAT|NO)\b/g, "").replace(/[^A-Z0-9]/g, "");
}

/** Parses a row spec. Throws a readable error for invalid specs. */
export function parseRowSpec(spec: string): (number | null)[][] {
  const blocks = spec.split("|").map((block) => block.trim());
  if (!blocks.length || blocks.every((block) => !block)) throw new Error("Row has no seats");
  return blocks.map((block) => {
    const slots: (number | null)[] = [];
    for (const token of block.split(/[\s,]+/).filter(Boolean)) {
      if (token === ".") {
        slots.push(null);
        continue;
      }
      const range = token.match(/^(\d{1,3})-(\d{1,3})$/);
      if (range) {
        const from = Number(range[1]);
        const to = Number(range[2]);
        if (from < 1 || to < from || to - from > 99) throw new Error(`Invalid seat range "${token}"`);
        for (let n = from; n <= to; n += 1) slots.push(n);
        continue;
      }
      if (/^\d{1,3}$/.test(token) && Number(token) >= 1) {
        slots.push(Number(token));
        continue;
      }
      throw new Error(`Can't read "${token}". Use ranges like 1-4, single numbers, "." for a gap and "|" for an aisle.`);
    }
    return slots;
  });
}

export function parseRow(section: SeatSection, row: SeatRow): ParsedRow {
  return {
    label: row.label,
    gapBefore: !!row.gapBefore,
    blocks: parseRowSpec(row.spec).map((block) =>
      block.map((n): Slot => (n === null ? { kind: "empty" } : { kind: "seat", number: n, code: seatCode(section, row.label, n) })),
    ),
  };
}

export type SeatInfo = { code: string; sectionId: string; sectionName: string; rowLabel: string; number: number; blocked: boolean };

export function listSeats(layout: SeatLayout): SeatInfo[] {
  const blocked = new Set(layout.blocked.map(seatKey));
  const seats: SeatInfo[] = [];
  for (const section of layout.sections) {
    for (const row of section.rows) {
      for (const n of parseRowSpec(row.spec).flat()) {
        if (n === null) continue;
        const code = seatCode(section, row.label, n);
        seats.push({ code, sectionId: section.id, sectionName: section.name, rowLabel: row.label, number: n, blocked: blocked.has(seatKey(code)) });
      }
    }
  }
  return seats;
}

/** Returns a list of problems; empty when the layout is valid. */
export function validateLayout(layout: unknown): string[] {
  const problems: string[] = [];
  const value = layout as SeatLayout;
  if (!value || typeof value !== "object" || !Array.isArray(value.sections) || !Array.isArray(value.blocked)) return ["Layout is malformed."];
  if (!value.sections.length) problems.push("Add at least one section.");
  if (value.sections.length > 20) problems.push("Too many sections (max 20).");
  const ids = new Set<string>();
  for (const section of value.sections) {
    const name = typeof section?.name === "string" ? section.name.trim() : "";
    if (!name || name.length > 40) problems.push("Every section needs a name (max 40 characters).");
    if (typeof section?.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(section.id) || ids.has(section.id)) problems.push(`Section "${name}" has an invalid id.`);
    ids.add(section?.id);
    if (section?.seatPrefix !== undefined && (typeof section.seatPrefix !== "string" || section.seatPrefix.length > 20)) problems.push(`Section "${name}": seat prefix is too long.`);
    if (section?.priceLabel !== undefined && (typeof section.priceLabel !== "string" || section.priceLabel.length > 30)) problems.push(`Section "${name}": price label is too long.`);
    if (!Array.isArray(section?.rows) || !section.rows.length) {
      problems.push(`Section "${name}" has no rows.`);
      continue;
    }
    if (section.rows.length > 60) problems.push(`Section "${name}" has too many rows (max 60).`);
    for (const row of section.rows) {
      if (typeof row?.label !== "string" || !/^[A-Za-z0-9]{1,3}$/.test(row.label.trim())) problems.push(`Section "${name}": row labels must be 1–3 letters/numbers.`);
      try {
        if (typeof row?.spec !== "string" || row.spec.length > 200) throw new Error("Row spec is too long");
        if (!parseRowSpec(row.spec).flat().some((n) => n !== null)) throw new Error("Row has no seats");
      } catch (error) {
        problems.push(`Section "${name}", row ${row?.label}: ${error instanceof Error ? error.message : "invalid"}`);
      }
    }
  }
  if (problems.length) return [...new Set(problems)];
  const seen = new Map<string, string>();
  for (const seat of listSeats(value)) {
    const key = seatKey(seat.code);
    if (seen.has(key)) problems.push(`Seat ${seat.code} appears twice.`);
    seen.set(key, seat.code);
  }
  if (seen.size > 2000) problems.push("Too many seats (max 2000).");
  if (value.blocked.some((code) => typeof code !== "string" || code.length > 30)) problems.push("Blocked seat list is malformed.");
  return [...new Set(problems)].slice(0, 20);
}

export type SeatMatch = { ok: true; code: string } | { ok: false; error: string };

/** Maps what the customer chose/typed to the canonical seat code, or explains why it isn't valid. */
export function matchSeat(layout: SeatLayout, input: string): SeatMatch {
  const key = seatKey(input);
  if (!key) return { ok: false, error: "Please choose your seat." };
  const seat = listSeats(layout).find((candidate) => seatKey(candidate.code) === key);
  if (!seat) return { ok: false, error: `Seat "${input.trim()}" doesn't exist in this cinema. Please choose your row and seat from the list.` };
  if (seat.blocked) return { ok: false, error: `Seat ${seat.code} is not available for delivery. Please ask the cafe staff.` };
  return { ok: true, code: seat.code };
}

/** One entry per picker line: a row of a normal section, or a whole box section. */
export type PickerLine = { key: string; label: string; group: string; seats: { code: string; number: number; blocked: boolean }[] };

export function pickerLines(layout: SeatLayout): PickerLine[] {
  const blocked = new Set(layout.blocked.map(seatKey));
  const lines: PickerLine[] = [];
  for (const section of layout.sections) {
    const rows = section.rows.map((row) => parseRow(section, row));
    const seatsOf = (rowList: ParsedRow[]) =>
      rowList.flatMap((row) => row.blocks.flat())
        .filter((slot): slot is Extract<Slot, { kind: "seat" }> => slot.kind === "seat")
        .map((slot) => ({ code: slot.code, number: slot.number, blocked: blocked.has(seatKey(slot.code)) }))
        .sort((a, b) => a.number - b.number);
    if (section.seatPrefix) {
      lines.push({ key: section.id, label: section.name, group: section.name, seats: seatsOf(rows) });
    } else {
      rows.forEach((row, index) => lines.push({ key: `${section.id}:${index}`, label: `Row ${row.label}`, group: section.name, seats: seatsOf([row]) }));
    }
  }
  return lines;
}
