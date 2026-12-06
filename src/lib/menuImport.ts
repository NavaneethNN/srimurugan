import type { ItemType } from "./foodMenu";

// Menu import from the cinema POS's item export (CSV): Item Code, Name, Station, Category,
// Item Type, Tax Percentage, Default (the price). Pure: parsing and planning only, so it is unit
// tested; menuImportDb.ts applies a plan.

export const MAX_IMPORT_ROWS = 500;

export type SheetRow = {
  /** Line in the file, for messages. */
  line: number;
  name: string;
  category: string;
  station: string | null;
  itemType: ItemType;
  pricePaise: number;
};

export type ParsedSheet = { rows: SheetRow[]; errors: string[] };

/** RFC 4180 CSV: quoted fields may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const SMALL_WORDS = new Set(["a", "an", "and", "at", "for", "in", "of", "on", "or", "the", "to", "with"]);

/**
 * Tidies a name from the POS: spaces collapsed, and ALL-CAPS text put in title case for the
 * customer menu ("BROWNIE WITH ICE CREAM" -> "Brownie with Ice Cream"). Mixed case is kept as typed.
 */
export function tidyName(value: string) {
  const text = value.trim().replace(/\s+/g, " ");
  if (!/[A-Z]/.test(text) || /[a-z]/.test(text)) return text;
  return text.toLowerCase().split(" ").map((word, index) =>
    index > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

const ITEM_TYPE_NAMES: Record<string, ItemType> = {
  VEG: "veg",
  VEGETARIAN: "veg",
  NONVEG: "nonveg",
  NONVEGETARIAN: "nonveg",
  DESSERT: "dessert",
  DESSERTS: "dessert",
  BEVERAGE: "beverage",
  BEVERAGES: "beverage",
  DRINK: "beverage",
  DRINKS: "beverage",
};

export function parseItemType(value: string): ItemType | null {
  return ITEM_TYPE_NAMES[value.toUpperCase().replace(/[^A-Z]/g, "")] ?? null;
}

/** "130", "130.00", "₹1,299.50" -> paise; null if it is not a price of at least ₹1. */
export function parsePrice(value: string): number | null {
  const text = value.trim().replace(/^(?:₹|rs\.?|inr)\s*/i, "").replace(/,/g, "");
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(text)) return null;
  const [rupees, paise = ""] = text.split(".");
  const amount = Number(rupees) * 100 + Number(paise.padEnd(2, "0"));
  return amount >= 100 ? amount : null;
}

/** Products are matched by name with case, spaces and punctuation ignored. */
export const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

const headerKey = (header: string) => header.toLowerCase().replace(/[^a-z]/g, "");
const COLUMNS = {
  name: ["name", "itemname", "item"],
  category: ["category", "categoryname"],
  station: ["station", "kitchenstation"],
  itemType: ["itemtype", "type"],
  price: ["default", "price", "sellingprice", "rate", "mrp"],
} as const;

/** Reads the POS export. Every problem is reported (with its line), not just the first. */
export function parseMenuSheet(text: string): ParsedSheet {
  const table = parseCsv(text).filter((cells) => cells.some((cell) => cell.trim()));
  const errors: string[] = [];
  if (!table.length) return { rows: [], errors: ["The file is empty."] };

  const headers = table[0].map(headerKey);
  const column = (names: readonly string[]) => headers.findIndex((header) => names.includes(header));
  const at = { name: column(COLUMNS.name), category: column(COLUMNS.category), station: column(COLUMNS.station),
    itemType: column(COLUMNS.itemType), price: column(COLUMNS.price) };
  const missing = [["Name", at.name], ["Category", at.category], ["Item Type", at.itemType], ["Default (price)", at.price]]
    .filter(([, index]) => index === -1).map(([label]) => label);
  if (missing.length) return { rows: [], errors: [`The first line must name the columns. Missing: ${missing.join(", ")}.`] };
  if (table.length - 1 > MAX_IMPORT_ROWS) return { rows: [], errors: [`The file has more than ${MAX_IMPORT_ROWS} items.`] };

  const rows: SheetRow[] = [];
  const seen = new Map<string, number>();
  // Line numbers count from the file's first line, the column names.
  table.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const cell = (position: number) => (position >= 0 ? cells[position] ?? "" : "");
    const name = tidyName(cell(at.name));
    const label = name ? `Line ${line} (${name})` : `Line ${line}`;
    const category = tidyName(cell(at.category));
    const station = tidyName(cell(at.station)) || null;
    const itemType = parseItemType(cell(at.itemType));
    const pricePaise = parsePrice(cell(at.price));
    const problems: string[] = [];
    if (!name || name.length > 120) problems.push("the name must be 1–120 characters");
    if (!category || category.length > 80) problems.push("the category must be 1–80 characters");
    if (station && station.length > 60) problems.push("the station name is longer than 60 characters");
    if (!itemType) problems.push(`unknown item type "${cell(at.itemType).trim()}" (use Veg, Nonveg, Dessert or Beverage)`);
    if (pricePaise === null) problems.push(`"${cell(at.price).trim()}" is not a price of at least ₹1`);
    const earlier = seen.get(nameKey(name));
    if (name && earlier) problems.push(`it is already on line ${earlier}`);
    if (name && !earlier) seen.set(nameKey(name), line);
    if (problems.length) errors.push(`${label}: ${problems.join("; ")}.`);
    else rows.push({ line, name, category, station, itemType: itemType!, pricePaise: pricePaise! });
  });
  if (!rows.length && !errors.length) errors.push("The file has no items.");
  return { rows, errors };
}

export type ExistingMenu = {
  stations: { id: number; name: string }[];
  categories: number;
  products: { name: string; imageUrl: string; description: string; tag: string | null }[];
};

export type PlannedProduct = {
  line: number;
  name: string;
  category: string;
  station: string | null;
  itemType: ItemType;
  /** The menu's veg symbol. Desserts get none until someone checks them for egg. */
  isVeg: boolean | null;
  pricePaise: number;
  sortOrder: number;
  imageUrl: string;
  description: string;
  tag: string | null;
  /** True when the photo, description and tag came from the old product of the same name. */
  keptDetails: boolean;
};

export type ImportPlan = {
  /** Stations the sheet uses; `isNew` ones are created. Existing stations are never removed. */
  stations: { name: string; isNew: boolean }[];
  categories: { name: string; sortOrder: number }[];
  products: PlannedProduct[];
  removed: { products: number; categories: number };
  warnings: string[];
};

const VEG_SYMBOL: Record<ItemType, boolean | null> = { veg: true, nonveg: false, beverage: true, dessert: null };

/**
 * What replacing the menu with the sheet does: every product and category is replaced; stations
 * are matched by name (ignoring case) and only missing ones are added, because POS screens refer
 * to stations when choosing printers. With `keepDetails`, a product whose name matches an old one
 * keeps the old photo, description and tag (the sheet has none).
 */
export function planMenuImport(rows: SheetRow[], existing: ExistingMenu, { keepDetails = true } = {}): ImportPlan {
  const stationNames = new Map(existing.stations.map((station) => [station.name.toLowerCase(), station.name]));
  const stations = new Map<string, { name: string; isNew: boolean }>();
  const categories = new Map<string, { name: string; sortOrder: number }>();
  const oldProducts = new Map(existing.products.map((product) => [nameKey(product.name), product]));

  const products = rows.map((row, index): PlannedProduct => {
    let station: string | null = null;
    if (row.station) {
      const key = row.station.toLowerCase();
      if (!stations.has(key)) {
        const current = stationNames.get(key);
        stations.set(key, { name: current ?? row.station, isNew: !current });
      }
      station = stations.get(key)!.name;
    }
    const categoryKey = row.category.toLowerCase();
    if (!categories.has(categoryKey)) categories.set(categoryKey, { name: row.category, sortOrder: categories.size });
    const old = keepDetails ? oldProducts.get(nameKey(row.name)) : undefined;
    return {
      line: row.line,
      name: row.name,
      category: categories.get(categoryKey)!.name,
      station,
      itemType: row.itemType,
      isVeg: VEG_SYMBOL[row.itemType],
      pricePaise: row.pricePaise,
      sortOrder: index,
      imageUrl: old?.imageUrl ?? "",
      description: old?.description ?? "",
      tag: old?.tag ?? null,
      keptDetails: Boolean(old),
    };
  });

  const warnings: string[] = [];
  const desserts = products.filter((product) => product.isVeg === null).map((product) => product.name);
  if (desserts.length) {
    warnings.push(`${desserts.length} dessert${desserts.length === 1 ? "" : "s"} will show no veg / non-veg symbol until you choose one ` +
      `(the sheet does not say whether they contain egg): ${desserts.join(", ")}.`);
  }
  const noStation = products.filter((product) => !product.station).map((product) => product.name);
  if (noStation.length) {
    warnings.push(`${noStation.length} item${noStation.length === 1 ? " has" : "s have"} no station; ` +
      `their tickets go to each screen's main printer: ${noStation.join(", ")}.`);
  }
  const noPhoto = products.filter((product) => !product.imageUrl).map((product) => product.name);
  if (noPhoto.length) warnings.push(`${noPhoto.length} item${noPhoto.length === 1 ? " has" : "s have"} no photo yet: ${noPhoto.join(", ")}.`);

  return {
    stations: [...stations.values()],
    categories: [...categories.values()],
    products,
    removed: { products: existing.products.length, categories: existing.categories },
    warnings,
  };
}
