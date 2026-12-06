"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { buildKotEscPos, type KotTicket, type PaperWidth } from "@/lib/escpos";
import type { FoodStation } from "@/lib/foodMenu";
import {
  BROWSER_PRINTER,
  DEFAULT_PRINTER_SETTINGS,
  MAX_USB_PRINTERS,
  parsePrinterSettings,
  parseUsbPrinterKey,
  PRINTER_SETTINGS_KEY,
  printerForStation,
  usbPrinterKey,
  withoutUsbPrinter,
  type BrowserPrinterConfig,
  type KotPrinterSettings,
} from "@/lib/kotPrinterSettings";
import {
  choosePrinter,
  describeUsbDevice,
  findPrinters,
  isUsbPrintingSupported,
  printBytes,
  usbPrinterId,
  UsbPrinterError,
  watchUsbDevices,
  type UsbDevice,
} from "@/lib/usbPrinter";

/** ready: can print now · searching: looking for the saved USB printer · unplugged · unsupported: no USB in this browser */
export type PrinterState = "ready" | "searching" | "unplugged" | "unsupported";

export type PrinterInfo = {
  id: string;
  kind: "browser" | "usb";
  name: string;
  paper: PaperWidth;
  state: PrinterState;
};

/** A ticket waiting in the print-only area for the browser's print function. */
export type BrowserPrintJob = BrowserPrinterConfig & { ticket: KotTicket };

/** Longest wait for the browser's print dialog before the next ticket may replace this one. */
const BROWSER_PRINT_TIMEOUT_MS = 60_000;

function readSettings(): KotPrinterSettings {
  try {
    const raw = localStorage.getItem(PRINTER_SETTINGS_KEY);
    if (raw) return parsePrinterSettings(JSON.parse(raw));
    // Carry over the page options saved by the first ticket dialog.
    return parsePrinterSettings({
      page: localStorage.getItem("cafe_kot_page_size"),
      paper: localStorage.getItem("cafe_kot_paper_width"),
    });
  } catch {
    return DEFAULT_PRINTER_SETTINGS;
  }
}

/** Browser printing: render the ticket into the print-only area, then open the print function. */
function printWithBrowser(show: () => void) {
  flushSync(show);
  return new Promise<void>((resolve) => {
    // Chrome blocks inside print() and fires afterprint before it returns; other browsers fire
    // afterprint when their dialog closes. Waiting for it keeps the next ticket from replacing
    // this one while it is still being printed.
    const done = () => {
      window.removeEventListener("afterprint", done);
      window.clearTimeout(fallback);
      resolve();
    };
    const fallback = window.setTimeout(done, BROWSER_PRINT_TIMEOUT_MS);
    window.addEventListener("afterprint", done);
    window.print();
  });
}

/**
 * The kitchen-ticket printers of this screen: the browser's print function and any USB receipt
 * printers (found again automatically on every visit and when plugged back in), which printer
 * prints each kitchen station, and `print`.
 *
 * `stationsUrl` lists the kitchen stations for the printer settings (it differs for POS staff and
 * admins); without it only the default printer can be chosen.
 */
export function useKotPrinter({ stationsUrl }: { stationsUrl?: string } = {}) {
  const [settings, setSettings] = useState(DEFAULT_PRINTER_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [usbSupported, setUsbSupported] = useState(false);
  const [devices, setDevices] = useState<Record<string, UsbDevice>>({});
  // Which saved printers the last search was for; until it matches, the search is still running.
  const [searchedKey, setSearchedKey] = useState<string | null>(null);
  const [job, setJob] = useState<BrowserPrintJob | null>(null);
  const [stations, setStations] = useState<FoodStation[] | null>(null);

  // Storage and navigator.usb exist only in the browser, so read them after mount.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSettings(readSettings());
      setUsbSupported(isUsbPrintingSupported());
      setLoaded(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(PRINTER_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage unavailable: settings last for this visit */
    }
  }, [loaded, settings]);

  // Find the saved USB printers, and look again whenever a USB device is plugged in or out.
  const savedKey = settings.usbPrinters.map((printer) => printer.id).join("\n");
  useEffect(() => {
    if (!usbSupported || !savedKey) return;
    const keys = savedKey.split("\n");
    let cancelled = false;
    const search = async () => {
      const found = await findPrinters(keys.map(parseUsbPrinterKey)).catch(() => keys.map(() => null));
      if (cancelled) return;
      setDevices(Object.fromEntries(keys.flatMap((key, index) => (found[index] ? [[key, found[index]!]] : []))));
      setSearchedKey(savedKey);
    };
    void search();
    const stop = watchUsbDevices(() => void search());
    return () => {
      cancelled = true;
      stop();
    };
  }, [usbSupported, savedKey]);

  const refreshStations = useCallback(async () => {
    if (!stationsUrl) return;
    try {
      const response = await fetch(stationsUrl, { cache: "no-store" });
      const data = await response.json();
      if (response.ok && Array.isArray(data.stations)) setStations(data.stations as FoodStation[]);
    } catch {
      /* keep the last list; the settings still work without it */
    }
  }, [stationsUrl]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshStations(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshStations]);

  const searching = searchedKey !== savedKey;
  const printers = useMemo<PrinterInfo[]>(() => [
    { id: BROWSER_PRINTER, kind: "browser", name: "Browser print", paper: settings.browser.paper, state: "ready" },
    ...settings.usbPrinters.map((printer): PrinterInfo => ({
      id: printer.id,
      kind: "usb",
      name: printer.name,
      paper: printer.paper,
      state: !usbSupported ? "unsupported" : searching ? "searching" : devices[printer.id] ? "ready" : "unplugged",
    })),
  ], [devices, searching, settings.browser.paper, settings.usbPrinters, usbSupported]);

  const printerById = useCallback(
    (id: string | null) => printers.find((printer) => printer.id === id) ?? null,
    [printers],
  );

  /** The printer that prints a station's tickets on this screen, or null if another screen does. */
  const routeFor = useCallback((stationKey: string) => printerForStation(settings, stationKey), [settings]);

  const update = useCallback((patch: Partial<KotPrinterSettings>) => {
    setSettings((current) => ({ ...current, ...patch }));
  }, []);

  const setBrowser = useCallback((patch: Partial<BrowserPrinterConfig>) => {
    setSettings((current) => ({ ...current, browser: { ...current.browser, ...patch } }));
  }, []);

  const setUsbPaper = useCallback((printerId: string, paper: PaperWidth) => {
    setSettings((current) => ({
      ...current,
      usbPrinters: current.usbPrinters.map((printer) => (printer.id === printerId ? { ...printer, paper } : printer)),
    }));
  }, []);

  /** Chooses the printer for one station: a printer id, NOT_HERE, or null to use the default. */
  const setStationPrinter = useCallback((stationKey: string, route: string | null) => {
    setSettings((current) => {
      const stationPrinters = { ...current.stationPrinters };
      if (route === null) delete stationPrinters[stationKey];
      else stationPrinters[stationKey] = route;
      return { ...current, stationPrinters };
    });
  }, []);

  /** Asks the user to pick a USB printer (call from a click) and adds it to this screen. */
  const connectUsb = useCallback(async (showAllDevices = false) => {
    const chosen = await choosePrinter(showAllDevices);
    const identity = usbPrinterId(chosen);
    const id = usbPrinterKey(identity);
    const existing = settings.usbPrinters.find((printer) => printer.id === id);
    if (existing) {
      setDevices((current) => ({ ...current, [id]: chosen }));
      return {
        name: existing.name,
        added: false,
        // Two printers of one model without serial numbers look the same to the browser.
        note: identity.serialNumber ? "" : " The browser cannot tell two printers of this model apart, so only one of them can be used on this computer.",
      };
    }
    if (settings.usbPrinters.length >= MAX_USB_PRINTERS) {
      throw new UsbPrinterError(`This screen already has ${MAX_USB_PRINTERS} USB printers. Remove one first.`);
    }
    const name = describeUsbDevice(chosen);
    setDevices((current) => ({ ...current, [id]: chosen }));
    setSettings((current) => ({
      ...current,
      usbPrinters: [...current.usbPrinters, { id, ...identity, name, paper: current.browser.paper }],
      // The first receipt printer takes over from Browser print.
      defaultPrinter: current.usbPrinters.length === 0 && current.defaultPrinter === BROWSER_PRINTER ? id : current.defaultPrinter,
    }));
    return { name, added: true, note: "" };
  }, [settings.usbPrinters]);

  const removeUsb = useCallback(async (printerId: string) => {
    const device = devices[printerId];
    setSettings((current) => withoutUsbPrinter(current, printerId));
    setDevices((current) => {
      const next = { ...current };
      delete next[printerId];
      return next;
    });
    await device?.forget?.().catch(() => undefined);
  }, [devices]);

  const print = useCallback(async (ticket: KotTicket, printerId: string) => {
    if (printerId === BROWSER_PRINTER) {
      await printWithBrowser(() => setJob({ ticket, ...settings.browser }));
      return;
    }
    const config = settings.usbPrinters.find((printer) => printer.id === printerId);
    if (!config) throw new UsbPrinterError("That printer is no longer set up on this screen. Open Printer to choose another.");
    const device = devices[printerId];
    if (!device) throw new UsbPrinterError(`${config.name} is not connected. Check that it is switched on and its USB cable is in.`);
    await printBytes(device, buildKotEscPos(ticket, config.paper));
  }, [devices, settings.browser, settings.usbPrinters]);

  const inUse = new Set([settings.defaultPrinter, ...Object.values(settings.stationPrinters)]);
  const offline = printers.filter((printer) => printer.kind === "usb" && inUse.has(printer.id) &&
    (printer.state === "unplugged" || printer.state === "unsupported"));

  return {
    settings,
    loaded,
    usbSupported,
    printers,
    printerById,
    routeFor,
    update,
    setBrowser,
    setUsbPaper,
    setStationPrinter,
    connectUsb,
    removeUsb,
    print,
    /** The ticket to render in <KotPrintArea> for browser printing. */
    job,
    /** Kitchen stations, for choosing a printer per station (null until loaded). */
    stations,
    refreshStations,
    /** Printers this screen prints on that are not connected. */
    offline,
    /** True until every saved USB printer has been looked for once. */
    searching: loaded && usbSupported && searching && settings.usbPrinters.length > 0,
  };
}

export type KotPrinter = ReturnType<typeof useKotPrinter>;
