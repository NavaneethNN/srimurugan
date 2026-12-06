// Kitchen ticket layout, shared by the on-screen preview, browser printing and ESC/POS printing
// (the command language of receipt printers: Epson TM, TVS RP and most generic 58/80 mm thermal
// printers). Pure: no browser or printer access, so it is unit tested and safe on the server.

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export type PaperWidth = "58mm" | "80mm";

/** Characters per line in the printer's standard font. */
export const PAPER_COLUMNS: Record<PaperWidth, number> = { "58mm": 32, "80mm": 48 };

export type KotTicket = {
  orderId: number;
  seat: string;
  /** Already formatted for display, e.g. "21/10, 07:08 pm". */
  time: string;
  customerName?: string | null;
  staffName?: string | null;
  vistaBookingId?: string | null;
  /** The station this ticket is for (printed large under the title); none for a single ticket. */
  station?: string | null;
  /** The order's other stations, so whoever takes it to the seat waits for those items too. */
  alsoFrom?: string[];
  items: { name: string; variantName?: string; quantity: number }[];
};

/** One printed line. `large` is double width and height, so it fits half as many characters. */
export type KotLine = { text: string; center?: boolean; bold?: boolean; large?: boolean };

/**
 * Receipt printers use a single-byte code page, so keep to printable ASCII: accents are dropped,
 * ₹ becomes "Rs." and any other run of unsupported characters becomes one "?".
 */
export function toPrinterText(text: string) {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/₹/g, "Rs.")
    .replace(/[^\x20-\x7e]+/g, "?");
}

/**
 * Word-wraps to `width` columns. Leading spaces are kept (they align quantities), continuation
 * lines are indented by `indent`, and words longer than a line are split.
 */
export function wrapText(text: string, width: number, indent = 0): string[] {
  const lead = /^ */.exec(text)![0];
  const room = Math.max(1, width - Math.max(indent, lead.length));
  const words = text.split(/\s+/).filter(Boolean)
    .flatMap((word) => (word.length <= room ? [word] : word.match(new RegExp(`.{1,${room}}`, "g"))!));
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const max = lines.length ? width - indent : width - lead.length;
    if (!current) current = word;
    else if (current.length + 1 + word.length <= max) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines.map((line, index) => (index ? " ".repeat(indent) : lead) + line);
}

/**
 * Lays out a ticket. With `ascii` (for ESC/POS printers) text is reduced to what the printer can
 * print, and a customer name with nothing printable left (e.g. written in Tamil) is left out
 * rather than printed as "?".
 */
export function kotLines(ticket: KotTicket, paper: PaperWidth, { ascii = true } = {}): KotLine[] {
  const width = PAPER_COLUMNS[paper];
  const clean = (text: string) => (ascii ? toPrinterText(text) : text).trim();
  const plain = (text: string, indent = 2, bold = false) =>
    wrapText(text, width, indent).map((line): KotLine => (bold ? { text: line, bold } : { text: line }));
  const rule: KotLine = { text: "-".repeat(width) };

  const lines: KotLine[] = [
    { text: "SRI MURUGAN CINEMA", center: true, bold: true },
    { text: "KITCHEN ORDER TICKET", center: true, bold: true },
  ];
  const station = ticket.station ? clean(ticket.station).toUpperCase() : "";
  if (/[A-Z0-9\u0080-\uffff]/.test(station)) {
    lines.push(...wrapText(`** ${station} **`, width).map((text): KotLine => ({ text, center: true, bold: true })));
  }
  lines.push(
    ...wrapText(`SEAT ${clean(ticket.seat).toUpperCase()}`, Math.floor(width / 2))
      .map((text): KotLine => ({ text, center: true, bold: true, large: true })),
    rule,
    ...plain(`Order #${ticket.orderId} - ${clean(ticket.time)}`),
  );
  const others = (ticket.alsoFrom ?? []).map(clean).filter(Boolean);
  if (others.length) lines.push(...plain(`Also from: ${others.join(", ")}`, 2, true));
  const booking = ticket.vistaBookingId ? clean(ticket.vistaBookingId) : "";
  if (booking) lines.push(...plain(`Vista booking: ${booking}`, 2, true));
  const customer = ticket.customerName ? clean(ticket.customerName) : "";
  if (/[a-z0-9\u0080-￿]/i.test(customer)) lines.push(...plain(`Customer: ${customer}`));
  const staff = ticket.staffName ? clean(ticket.staffName) : "";
  if (/[a-z0-9\u0080-￿]/i.test(staff)) lines.push(...plain(`Staff: ${staff}`));
  lines.push(rule);

  for (const item of ticket.items) {
    const variant = item.variantName && item.variantName !== "Regular" ? ` (${clean(item.variantName)})` : "";
    const quantity = `${item.quantity} x `.padStart(6);
    lines.push(...plain(`${quantity}${clean(item.name)}${variant}`, quantity.length, true));
  }
  lines.push(rule, { text: "NOT A TAX INVOICE", center: true });
  return lines;
}

/** The ticket as plain monospaced text (for copying), with centred lines padded. */
export function kotPlainText(lines: KotLine[], paper: PaperWidth) {
  const width = PAPER_COLUMNS[paper];
  return lines
    .map(({ text, center }) => (center ? " ".repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text : text))
    .join("\n");
}

/** Encodes laid-out lines as ESC/POS: initialise, print each line with its style, feed and cut. */
export function encodeEscPos(lines: KotLine[]): Uint8Array {
  const bytes: number[] = [ESC, 0x40];
  for (const { text, center = false, bold = false, large = false } of lines) {
    bytes.push(ESC, 0x61, center ? 1 : 0, ESC, 0x45, bold ? 1 : 0, GS, 0x21, large ? 0x11 : 0x00);
    for (const char of toPrinterText(text)) bytes.push(char.charCodeAt(0));
    bytes.push(LF);
  }
  // Reset styles, feed past the cutter and partial-cut (printers without a cutter ignore it).
  bytes.push(ESC, 0x61, 0, ESC, 0x45, 0, GS, 0x21, 0, LF, LF, LF, GS, 0x56, 66, 3);
  return Uint8Array.from(bytes);
}

export function buildKotEscPos(ticket: KotTicket, paper: PaperWidth = "80mm"): Uint8Array {
  return encodeEscPos(kotLines(ticket, paper));
}
