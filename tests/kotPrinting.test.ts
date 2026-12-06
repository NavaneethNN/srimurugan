import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildKotEscPos,
  encodeEscPos,
  kotLines,
  kotPlainText,
  PAPER_COLUMNS,
  toPrinterText,
  wrapText,
  type KotTicket,
} from "../src/lib/escpos";
import {
  BROWSER_PRINTER,
  DEFAULT_PRINTER_SETTINGS,
  NOT_HERE,
  parsePrinterSettings,
  parseUsbPrinterKey,
  printerForStation,
  usbPrinterKey,
  withoutUsbPrinter,
} from "../src/lib/kotPrinterSettings";
import { kotTickets } from "../src/components/KitchenOrderTicket";
import { isStationKey, NO_STATION, splitByStation, stationKeyOf } from "../src/lib/kitchenStations";

const ticket: KotTicket = {
  orderId: 31,
  seat: "N17",
  time: "02/11, 06:44 pm",
  customerName: "Navaneeth",
  staffName: "Ramesh",
  items: [
    { name: "Popcorn", variantName: "Large", quantity: 2 },
    { name: "Coke", variantName: "Regular", quantity: 1 },
  ],
};

test("printer text keeps to ASCII: accents dropped, rupee spelled out, other scripts collapsed", () => {
  assert.equal(toPrinterText("Café crème ₹120"), "Cafe creme Rs.120");
  assert.equal(toPrinterText("நவநீத் K"), "? K");
});

test("wrapText fills lines greedily, indents continuations and splits words longer than a line", () => {
  assert.deepEqual(wrapText("one two three four", 9), ["one two", "three", "four"]);
  assert.deepEqual(wrapText(" 1 x Masala Corn Cup", 12, 5), [" 1 x Masala", "     Corn", "     Cup"]);
  assert.deepEqual(wrapText("ABCDEFGHIJ", 4), ["ABCD", "EFGH", "IJ"]);
  assert.deepEqual(wrapText("", 10), [""]);
});

test("a ticket has the header, seat, order, people, every item and the footer, within the paper width", () => {
  for (const paper of ["58mm", "80mm"] as const) {
    const lines = kotLines(ticket, paper);
    const text = kotPlainText(lines, paper);
    for (const expected of ["SRI MURUGAN CINEMA", "KITCHEN ORDER TICKET", "SEAT N17", "Order #31", "Customer: Navaneeth",
      "Staff: Ramesh", "2 x Popcorn (Large)", "1 x Coke", "NOT A TAX INVOICE"]) {
      assert.ok(text.includes(expected), `${paper}: ${expected}`);
    }
    assert.ok(!text.includes("(Regular)"), "the default variant is not printed");
    for (const line of lines) {
      assert.ok(line.text.length * (line.large ? 2 : 1) <= PAPER_COLUMNS[paper], `${paper}: "${line.text}" is too wide`);
    }
  }
});

test("a name the printer cannot show is left off the ticket, not printed as question marks", () => {
  const tamil = { ...ticket, customerName: "நவநீத்" };
  assert.ok(!kotPlainText(kotLines(tamil, "80mm"), "80mm").includes("Customer"));
  // Browser printing keeps it.
  assert.ok(kotPlainText(kotLines(tamil, "80mm", { ascii: false }), "80mm").includes("Customer: நவநீத்"));
});

test("ESC/POS output initialises the printer, styles lines, and ends with a feed and a cut", () => {
  const bytes = buildKotEscPos(ticket, "80mm");
  assert.deepEqual([...bytes.slice(0, 2)], [0x1b, 0x40]);
  assert.deepEqual([...bytes.slice(-4)], [0x1d, 0x56, 66, 3]);
  assert.ok(bytes.every((byte) => byte < 0x80), "only 7-bit bytes are sent");
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes("SEAT N17") && text.includes("2 x Popcorn (Large)"));

  const one = encodeEscPos([{ text: "Hi", center: true, bold: true, large: true }]);
  // centre, bold, double size, "Hi", line feed
  assert.deepEqual([...one.slice(2, 13)], [0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11, 0x48, 0x69]);
});

test("kotTickets names the staff member who accepted the order, else the viewer", () => {
  const order = { id: 5, customerName: null, seat: "A1", items: [{ name: "Tea", quantity: 1 }], status: "pending", amountPaise: 100, createdAt: "2026-10-21T13:38:00.000Z" };
  assert.equal(kotTickets(order, "Viewer")[0].ticket.staffName, "Viewer");
  assert.equal(kotTickets({ ...order, acceptedBy: "Ramesh" }, "Viewer")[0].ticket.staffName, "Ramesh");
  assert.match(kotTickets(order)[0].ticket.time, /^21\/10, /);
});

test("an order is split into one ticket per station, each listing only its items", () => {
  const items = [
    { name: "Popcorn", quantity: 2, stationId: 1, stationName: "Canteen" },
    { name: "Mojito", quantity: 1, stationId: 2, stationName: "Bar" },
    { name: "Nachos", quantity: 1, stationId: 1, stationName: "Canteen" },
    { name: "Water", quantity: 1 },
  ];
  const parts = splitByStation(items);
  assert.deepEqual(parts.map((part) => [part.key, part.stationName, part.items.map((item) => item.name)]), [
    ["1", "Canteen", ["Popcorn", "Nachos"]],
    ["2", "Bar", ["Mojito"]],
    [NO_STATION, null, ["Water"]],
  ]);

  const order = { id: 9, customerName: "Asha", seat: "C4", items, status: "pending", amountPaise: 100, createdAt: "2026-10-21T13:38:00.000Z" };
  const tickets = kotTickets(order);
  assert.deepEqual(tickets.map((entry) => entry.label), ["Canteen", "Bar", "Other items"]);
  const canteen = kotPlainText(kotLines(tickets[0].ticket, "80mm"), "80mm");
  assert.match(canteen, /\*\* CANTEEN \*\*/);
  assert.match(canteen, /Also from: Bar, Other items/);
  assert.match(canteen, /2 x Popcorn/);
  assert.ok(!canteen.includes("Mojito"), "a station's ticket lists only its own items");

  // A lone ticket without a station looks like the ticket before stations existed.
  const single = kotTickets({ ...order, items: [{ name: "Tea", quantity: 1 }] });
  assert.equal(single.length, 1);
  assert.equal(single[0].ticket.station, null);
  assert.deepEqual(single[0].ticket.alsoFrom, []);
  // A lone ticket for a station still names it, so it is clear which printer it belongs to.
  assert.equal(kotTickets({ ...order, items: [items[0]] })[0].ticket.station, "Canteen");
});

test("station keys: ids as text, 'none' for items without one, nothing else", () => {
  assert.equal(stationKeyOf({ stationId: 7 }), "7");
  assert.equal(stationKeyOf({ stationId: null }), NO_STATION);
  assert.equal(stationKeyOf({}), NO_STATION);
  assert.equal(stationKeyOf({ stationId: -1 }), NO_STATION);
  assert.ok(isStationKey("12") && isStationKey(NO_STATION));
  for (const bad of ["0", "01", "1.5", "all", "", null, 3, "1234567890"]) assert.ok(!isStationKey(bad), String(bad));
});

test("printer settings fall back to defaults for anything missing or malformed", () => {
  assert.deepEqual(parsePrinterSettings(null), DEFAULT_PRINTER_SETTINGS);
  assert.deepEqual(parsePrinterSettings({ usbPrinters: "x", defaultPrinter: "gone", stationPrinters: { "1": "gone", bad: BROWSER_PRINTER } }),
    DEFAULT_PRINTER_SETTINGS);
  assert.equal(usbPrinterKey({ vendorId: 1, productId: 2 }), "1:2:");
  assert.deepEqual(parseUsbPrinterKey("1046:20497:AB:12"), { vendorId: 1046, productId: 20497, serialNumber: "AB:12" });
  assert.deepEqual(parseUsbPrinterKey("1:2:"), { vendorId: 1, productId: 2 });
});

test("single-printer settings saved before stations are carried over", () => {
  assert.deepEqual(parsePrinterSettings({ method: "fax", paper: "100mm", autoPrint: "yes", usb: { vendorId: 70000, productId: 1 } }),
    DEFAULT_PRINTER_SETTINGS);
  const old = parsePrinterSettings({ method: "usb", paper: "58mm", page: "roll", autoPrint: true, usb: { vendorId: 0x0416, productId: 0x5011, name: " TVS RP3200 " } });
  assert.deepEqual(old, {
    browser: { paper: "58mm", page: "roll" },
    usbPrinters: [{ id: "1046:20497:", vendorId: 0x0416, productId: 0x5011, name: "TVS RP3200", paper: "58mm" }],
    defaultPrinter: "1046:20497:",
    stationPrinters: {},
    autoPrint: true,
  });
  // Saved settings read back the same.
  assert.deepEqual(parsePrinterSettings(JSON.parse(JSON.stringify(old))), old);
});

test("each station prints on its chosen printer, the main printer, or another screen", () => {
  const settings = parsePrinterSettings({
    browser: { paper: "80mm", page: "a4" },
    usbPrinters: [
      { vendorId: 1, productId: 2, serialNumber: "K1", name: "Kitchen", paper: "80mm" },
      { vendorId: 1, productId: 2, serialNumber: "B1", name: "Bar", paper: "58mm" },
    ],
    defaultPrinter: "1:2:K1",
    stationPrinters: { "2": "1:2:B1", "3": NOT_HERE, [NO_STATION]: BROWSER_PRINTER },
    autoPrint: true,
  });
  assert.equal(printerForStation(settings, "1"), "1:2:K1");
  assert.equal(printerForStation(settings, "2"), "1:2:B1");
  assert.equal(printerForStation(settings, "3"), null);
  assert.equal(printerForStation(settings, NO_STATION), BROWSER_PRINTER);

  // Removing the bar printer sends its station back to the main printer and stops auto-print.
  const withoutBar = withoutUsbPrinter(settings, "1:2:B1");
  assert.equal(printerForStation(withoutBar, "2"), "1:2:K1");
  assert.equal(withoutBar.usbPrinters.length, 1);
  assert.equal(withoutBar.autoPrint, false);
  // Removing the main printer makes Browser print the main printer.
  assert.equal(withoutUsbPrinter(settings, "1:2:K1").defaultPrinter, BROWSER_PRINTER);
});
