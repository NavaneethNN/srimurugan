"use client";

import { useEffect, useState } from "react";
import type { KotPrinter, PrinterInfo } from "@/components/useKotPrinter";
import type { KotTicket, PaperWidth } from "@/lib/escpos";
import { formatKotDateTime } from "@/components/KitchenOrderTicket";
import { NO_STATION } from "@/lib/kitchenStations";
import { BROWSER_PRINTER, MAX_USB_PRINTERS, NOT_HERE } from "@/lib/kotPrinterSettings";

type Props = { printer: KotPrinter; onClose: () => void };

function testTicket(printerName: string): KotTicket {
  return {
    orderId: 0,
    seat: "TEST",
    time: formatKotDateTime(new Date().toISOString()),
    station: printerName,
    items: [{ name: "If you can read this, the printer works", quantity: 1 }],
  };
}

const choice = (active: boolean) =>
  `rounded-lg border-2 px-3 py-2 text-left font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
    active ? "border-[#1f5fbf] bg-[#1f5fbf]/5" : "border-[#c9d2de] bg-white hover:border-[#1f5fbf]/60"
  }`;

const STATE_TEXT: Record<PrinterInfo["state"], string> = {
  ready: "Connected",
  searching: "Looking for it…",
  unplugged: "Not connected. Switch it on and check the USB cable.",
  unsupported: "This browser cannot reach USB printers. Use Chrome or Edge.",
};

const selectClass = "min-h-11 w-full rounded-md border border-[#c9d2de] bg-white px-2 text-base font-semibold text-[#1a2433] sm:w-64";

/** This screen's kitchen-ticket printers, which printer prints each station, and auto-print. */
export default function PrinterSetup({ printer, onClose }: Props) {
  const { settings, printers, stations, usbSupported, refreshStations } = printer;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    void refreshStations();
  }, [refreshStations]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ tone: "ok", text: await action() });
    } catch (cause) {
      setMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  const connect = (showAll: boolean) => run(async () => {
    const result = await printer.connectUsb(showAll);
    return result.added ? `Added ${result.name}.` : `${result.name} is already set up.${result.note}`;
  });

  const test = (target: PrinterInfo) => run(async () => {
    await printer.print(testTicket(target.name), target.id);
    return `Test ticket sent to ${target.name}.`;
  });

  const paperButtons = (paper: PaperWidth, onChange: (paper: PaperWidth) => void) =>
    (["80mm", "58mm"] as const).map((width) => (
      <button key={width} type="button" aria-pressed={paper === width} onClick={() => onChange(width)} className={choice(paper === width)}>
        {width === "80mm" ? "80 mm roll" : "58 mm roll"}
      </button>
    ));

  const usbPrinters = printers.filter((item) => item.kind === "usb");
  const defaultName = printer.printerById(settings.defaultPrinter)?.name ?? "Browser print";
  const stationRows = [
    ...(stations ?? []).map((station) => ({ key: String(station.id), name: station.name })),
    { key: NO_STATION, name: "Items with no station" },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="printer-setup-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative my-auto max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#c9d2de] bg-white p-4 text-[#1a2433] shadow-sm sm:p-6">
        <div className="flex items-start justify-between gap-3 border-b border-[#dde3ea] pb-4">
          <div>
            <h2 id="printer-setup-title" className="text-2xl font-bold">Kitchen ticket printers</h2>
            <p className="mt-1 text-sm text-[#4a5568]">These settings are saved on this computer only.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 rounded-lg border-2 border-[#c9d2de] px-4 text-base font-bold text-[#4a5568] hover:bg-[#eef1f5]"
          >
            Done
          </button>
        </div>

        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={`mt-4 rounded-md border px-3 py-2 text-sm font-semibold ${
              message.tone === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {message.text}
          </p>
        )}

        {/* ── Printers ── */}
        <section className="mt-5">
          <h3 className="text-sm font-bold uppercase tracking-wide text-[#4a5568]">Printers on this computer</h3>

          <div className="mt-2 space-y-3">
            <div className="rounded-lg border border-[#dde3ea] bg-[#f7f9fc] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-base font-bold">Browser print</p>
                  <p className="text-sm text-[#4a5568]">Any printer installed on this computer (e.g. Canon G2010), through the print dialog.</p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void test(printers[0])}
                  className="min-h-11 rounded-lg border-2 border-[#1f5fbf] bg-white px-3 text-sm font-bold text-[#1f5fbf] hover:bg-[#1f5fbf]/5 disabled:opacity-60"
                >
                  Test print
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {paperButtons(settings.browser.paper, (paper) => printer.setBrowser({ paper }))}
                <button
                  type="button"
                  aria-pressed={settings.browser.page === "a4"}
                  onClick={() => printer.setBrowser({ page: settings.browser.page === "a4" ? "roll" : "a4" })}
                  className={choice(settings.browser.page === "a4")}
                >
                  Print on A4 sheet
                </button>
              </div>
            </div>

            {usbPrinters.map((item) => (
              <div key={item.id} className="rounded-lg border border-[#dde3ea] bg-[#f7f9fc] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-base font-bold">{item.name}</p>
                    <p className={`mt-0.5 flex items-center gap-2 text-sm font-semibold ${
                      item.state === "ready" ? "text-emerald-700" : item.state === "searching" ? "text-[#4a5568]" : "text-amber-800"
                    }`}>
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        item.state === "ready" ? "bg-emerald-500" : item.state === "searching" ? "bg-slate-400" : "bg-amber-500"
                      }`} aria-hidden="true" />
                      USB receipt printer · {STATE_TEXT[item.state]}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void test(item)}
                      className="min-h-11 rounded-lg border-2 border-[#1f5fbf] bg-white px-3 text-sm font-bold text-[#1f5fbf] hover:bg-[#1f5fbf]/5 disabled:opacity-60"
                    >
                      Test print
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(async () => {
                        await printer.removeUsb(item.id);
                        return `${item.name} removed. Its stations now use ${item.id === settings.defaultPrinter ? "Browser print" : defaultName}.`;
                      })}
                      className="min-h-11 rounded-lg border-2 border-[#c9d2de] bg-white px-3 text-sm font-semibold text-[#4a5568] hover:bg-[#eef1f5] disabled:opacity-60"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {paperButtons(item.paper, (paper) => printer.setUsbPaper(item.id, paper))}
                </div>
              </div>
            ))}

            <div className="rounded-lg border border-dashed border-[#c9d2de] p-4">
              {usbSupported ? (
                <>
                  <button
                    type="button"
                    disabled={busy || usbPrinters.length >= MAX_USB_PRINTERS}
                    onClick={() => void connect(false)}
                    className="min-h-12 rounded-lg bg-[#1f5fbf] px-4 text-base font-bold text-white hover:bg-[#174a96] disabled:opacity-60"
                  >
                    {usbPrinters.length ? "Add another USB printer" : "Connect a USB receipt printer"}
                  </button>
                  <button
                    type="button"
                    disabled={busy || usbPrinters.length >= MAX_USB_PRINTERS}
                    onClick={() => void connect(true)}
                    className="ml-3 text-sm font-semibold text-[#1f5fbf] underline-offset-2 hover:underline disabled:opacity-60"
                  >
                    My printer is not in the list
                  </button>
                  <p className="mt-2 text-sm text-[#4a5568]">
                    Thermal printers (Epson, TVS, generic 58/80 mm) print at once, with no print dialog. Up to {MAX_USB_PRINTERS} per computer.
                  </p>
                </>
              ) : (
                <p className="text-sm text-[#4a5568]">USB receipt printers need Chrome or Edge, with the site opened over https.</p>
              )}
              <details className="mt-3 text-sm text-[#4a5568]">
                <summary className="cursor-pointer font-semibold">Printer will not connect?</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>Plug the printer in and switch it on before pressing Connect.</li>
                  <li>
                    On Windows, the printer&apos;s own Windows driver keeps the browser out. Either use Browser print, or
                    switch the printer to the WinUSB driver (with the free Zadig tool); it will then print only from this page.
                  </li>
                  <li>Two printers of the same model can be told apart only if they report serial numbers. If not, put the second one on another computer.</li>
                  <li>Network (LAN/Wi-Fi) and Bluetooth printers: install them on the computer and use Browser print.</li>
                </ul>
              </details>
            </div>
          </div>
        </section>

        {/* ── Stations ── */}
        <section className="mt-6">
          <h3 className="text-sm font-bold uppercase tracking-wide text-[#4a5568]">Which printer prints each station</h3>
          <p className="mt-1 text-sm text-[#4a5568]">
            Every station gets its own ticket with only its items. Choose &ldquo;Not on this screen&rdquo; when another
            computer prints that station.
          </p>

          <div className="mt-3 divide-y divide-[#dde3ea] rounded-lg border border-[#dde3ea]">
            <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <label htmlFor="default-printer" className="text-base font-bold">
                Main printer
                <span className="block text-sm font-normal text-[#4a5568]">For stations set to &ldquo;Main printer&rdquo;, including new ones.</span>
              </label>
              <select
                id="default-printer"
                value={settings.defaultPrinter}
                onChange={(event) => printer.update({ defaultPrinter: event.target.value })}
                className={selectClass}
              >
                {printers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>

            {stations === null && <p className="p-3 text-sm text-[#4a5568]">Loading stations…</p>}
            {stations?.length === 0 && (
              <p className="p-3 text-sm text-[#4a5568]">No stations yet: every ticket goes to the main printer. Stations are added in Admin › Menu › Stations.</p>
            )}
            {stationRows.map((row) => {
              const route = settings.stationPrinters[row.key] ?? "";
              return (
                <div key={row.key} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <label htmlFor={`station-printer-${row.key}`} className="text-base font-semibold">{row.name}</label>
                  <select
                    id={`station-printer-${row.key}`}
                    value={route}
                    onChange={(event) => printer.setStationPrinter(row.key, event.target.value || null)}
                    className={selectClass}
                  >
                    <option value="">Main printer ({defaultName})</option>
                    {printers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    <option value={NOT_HERE}>Not on this screen</option>
                  </select>
                </div>
              );
            })}
          </div>
        </section>

        {/* ── Automatic printing ── */}
        <section className="mt-6 rounded-lg border border-[#dde3ea] p-4">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={settings.autoPrint}
              onChange={(event) => printer.update({ autoPrint: event.target.checked })}
              className="mt-1 h-5 w-5 rounded border-[#c9d2de] text-[#1f5fbf]"
            />
            <span>
              <span className="block text-base font-bold">Print new orders automatically</span>
              <span className="mt-1 block text-sm text-[#4a5568]">
                Each station&apos;s ticket prints as soon as an order arrives. With several screens open, each ticket is printed by only one of them.
              </span>
            </span>
          </label>
          {settings.autoPrint && (settings.defaultPrinter === BROWSER_PRINTER || Object.values(settings.stationPrinters).includes(BROWSER_PRINTER)) && (
            <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              With Browser print the print dialog opens for every ticket, unless Chrome is started with
              {" "}<code className="font-mono font-semibold">--kiosk-printing</code>; then tickets go straight to the default printer.
            </p>
          )}
          {settings.autoPrint && printer.offline.length > 0 && (
            <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {printer.offline.map((item) => item.name).join(", ")}: automatic printing starts once connected.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
