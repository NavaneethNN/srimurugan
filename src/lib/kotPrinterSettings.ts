import type { PaperWidth } from "@/lib/escpos";
import { isStationKey } from "@/lib/kitchenStations";

// Kitchen-ticket printers of one POS screen. Printers are plugged into that computer, so these
// settings live in the browser's storage, not the database. A screen can have the browser's print
// function plus up to MAX_USB_PRINTERS receipt printers, and chooses which one prints each
// kitchen station's tickets (or that another screen prints them).

export const BROWSER_PRINTER = "browser";
/** A station route meaning "this screen does not print that station's tickets". */
export const NOT_HERE = "off";
export const MAX_USB_PRINTERS = 4;

export type UsbPrinterConfig = {
  /** usbPrinterKey() of the device: how the printer is found again after a restart. */
  id: string;
  vendorId: number;
  productId: number;
  serialNumber?: string;
  name: string;
  paper: PaperWidth;
};

export type BrowserPrinterConfig = {
  paper: PaperWidth;
  /** A receipt roll, or the ticket at the top of an A4 sheet. */
  page: "roll" | "a4";
};

export type KotPrinterSettings = {
  browser: BrowserPrinterConfig;
  usbPrinters: UsbPrinterConfig[];
  /** Prints stations without a choice of their own: BROWSER_PRINTER or a USB printer id. */
  defaultPrinter: string;
  /** Station key -> printer id, or NOT_HERE. */
  stationPrinters: Record<string, string>;
  /** Print each new order's tickets as soon as it arrives. */
  autoPrint: boolean;
};

export const PRINTER_SETTINGS_KEY = "cafe_kot_printer";

export const DEFAULT_PRINTER_SETTINGS: KotPrinterSettings = {
  browser: { paper: "80mm", page: "a4" },
  usbPrinters: [],
  defaultPrinter: BROWSER_PRINTER,
  stationPrinters: {},
  autoPrint: false,
};

/** A USB printer's identity as a stable string. Identical printers without serial numbers share one. */
export function usbPrinterKey(printer: { vendorId: number; productId: number; serialNumber?: string }) {
  return `${printer.vendorId}:${printer.productId}:${printer.serialNumber ?? ""}`;
}

/** The device identity inside a usbPrinterKey(). */
export function parseUsbPrinterKey(key: string) {
  const [vendorId, productId, ...serial] = key.split(":");
  const serialNumber = serial.join(":");
  return { vendorId: Number(vendorId), productId: Number(productId), ...(serialNumber ? { serialNumber } : {}) };
}

const isUsbId = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffff;
const paperOf = (value: unknown): PaperWidth => (value === "58mm" ? "58mm" : "80mm");
const record = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

function parseUsbPrinter(value: unknown, fallbackPaper: PaperWidth): UsbPrinterConfig | null {
  const usb = record(value);
  if (!isUsbId(usb.vendorId) || !isUsbId(usb.productId)) return null;
  const serialNumber = typeof usb.serialNumber === "string" && usb.serialNumber ? usb.serialNumber.slice(0, 128) : undefined;
  const id = { vendorId: usb.vendorId, productId: usb.productId, ...(serialNumber ? { serialNumber } : {}) };
  return {
    id: usbPrinterKey(id),
    ...id,
    name: typeof usb.name === "string" && usb.name.trim() ? usb.name.trim().slice(0, 80) : "USB printer",
    paper: usb.paper === undefined ? fallbackPaper : paperOf(usb.paper),
  };
}

/**
 * Reads stored settings defensively: anything missing or malformed falls back to the default.
 * Also reads the single-printer settings saved before stations existed.
 */
export function parsePrinterSettings(value: unknown): KotPrinterSettings {
  const stored = record(value);

  if (!("usbPrinters" in stored)) {
    // Old shape: { method, paper, page, autoPrint, usb }.
    const paper = paperOf(stored.paper);
    const usb = parseUsbPrinter(stored.usb, paper);
    return {
      browser: { paper, page: stored.page === "roll" ? "roll" : DEFAULT_PRINTER_SETTINGS.browser.page },
      usbPrinters: usb ? [usb] : [],
      defaultPrinter: stored.method === "usb" && usb ? usb.id : BROWSER_PRINTER,
      stationPrinters: {},
      autoPrint: stored.autoPrint === true,
    };
  }

  const browser = record(stored.browser);
  const usbPrinters: UsbPrinterConfig[] = [];
  for (const entry of Array.isArray(stored.usbPrinters) ? stored.usbPrinters : []) {
    const printer = parseUsbPrinter(entry, "80mm");
    if (printer && usbPrinters.length < MAX_USB_PRINTERS && !usbPrinters.some((saved) => saved.id === printer.id)) {
      usbPrinters.push(printer);
    }
  }
  const known = new Set([BROWSER_PRINTER, ...usbPrinters.map((printer) => printer.id)]);
  const defaultPrinter = typeof stored.defaultPrinter === "string" && known.has(stored.defaultPrinter)
    ? stored.defaultPrinter
    : BROWSER_PRINTER;
  const stationPrinters: Record<string, string> = {};
  for (const [key, route] of Object.entries(record(stored.stationPrinters))) {
    if (isStationKey(key) && typeof route === "string" && (route === NOT_HERE || known.has(route))) stationPrinters[key] = route;
  }
  return {
    browser: { paper: paperOf(browser.paper), page: browser.page === "roll" ? "roll" : "a4" },
    usbPrinters,
    defaultPrinter,
    stationPrinters,
    autoPrint: stored.autoPrint === true,
  };
}

/** The printer that prints a station's tickets on this screen, or null if another screen does. */
export function printerForStation(settings: KotPrinterSettings, stationKey: string): string | null {
  const route = settings.stationPrinters[stationKey] ?? settings.defaultPrinter;
  return route === NOT_HERE ? null : route;
}

/**
 * Removes a USB printer. Stations it printed fall back to the default printer, or to Browser print
 * if it was the default; automatic printing then stops, so print dialogs do not start popping up.
 */
export function withoutUsbPrinter(settings: KotPrinterSettings, printerId: string): KotPrinterSettings {
  const routes = Object.entries(settings.stationPrinters);
  const wasUsed = settings.defaultPrinter === printerId || routes.some(([, route]) => route === printerId);
  return {
    ...settings,
    usbPrinters: settings.usbPrinters.filter((printer) => printer.id !== printerId),
    defaultPrinter: settings.defaultPrinter === printerId ? BROWSER_PRINTER : settings.defaultPrinter,
    stationPrinters: Object.fromEntries(routes.filter(([, route]) => route !== printerId)),
    autoPrint: settings.autoPrint && !wasUsed,
  };
}
