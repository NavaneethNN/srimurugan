// Kitchen stations on orders. Each order item carries the station that makes it (copied from the
// product when the order is placed), and the order is split into one kitchen ticket per station.
// Items without a station (and every order placed before stations existed) share the "none" ticket.
// Pure: used by the server (ticket claims) and the POS screens alike.

export const NO_STATION = "none";

export type StationItem = {
  name: string;
  variantName?: string;
  quantity: number;
  stationId?: number | null;
  stationName?: string | null;
};

export type StationTicket<T extends StationItem = StationItem> = {
  /** The station's id as text, or NO_STATION. Kitchen-ticket claims and printer choices use it. */
  key: string;
  /** For the ticket and the screen: the station's name, or null for items without one. */
  stationName: string | null;
  items: T[];
};

export function stationKeyOf(item: { stationId?: number | null }): string {
  const id = item.stationId;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : NO_STATION;
}

export function isStationKey(value: unknown): value is string {
  return value === NO_STATION || (typeof value === "string" && /^[1-9]\d{0,8}$/.test(value));
}

/** One ticket per station, in the order the stations first appear among the items. */
export function splitByStation<T extends StationItem>(items: T[]): StationTicket<T>[] {
  const tickets = new Map<string, StationTicket<T>>();
  for (const item of items) {
    const key = stationKeyOf(item);
    let ticket = tickets.get(key);
    if (!ticket) {
      const name = key === NO_STATION ? null : item.stationName?.trim() || `Station ${key}`;
      ticket = { key, stationName: name, items: [] };
      tickets.set(key, ticket);
    }
    ticket.items.push(item);
  }
  return [...tickets.values()];
}

/** How a station ticket is named on screen. Items without a station are "Other items" next to others. */
export function stationTicketLabel(ticket: Pick<StationTicket, "stationName">, ticketCount: number) {
  return ticket.stationName ?? (ticketCount > 1 ? "Other items" : "Kitchen ticket");
}
