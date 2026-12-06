import assert from "node:assert/strict";
import { test } from "node:test";
import { nameKey, parseCsv, parseItemType, parseMenuSheet, parsePrice, planMenuImport, tidyName } from "../src/lib/menuImport";
import { parseProductInput } from "../src/lib/foodMenuValidation";
import { vegSymbol } from "../src/lib/foodMenu";

// Lines from the cinema's POS export, including its quirks: a quoted item code with commas,
// a trailing space, mixed-case names, and two items sharing the code "CC".
const EXPORT = `Item Code,Name,Station,Category,Item Type,Tax Percentage,Default
PC,POPCORN,CANTEEN,SNACKS,VEG,5.00,130.00
EP,EGG PUFF,CANTEEN,SNACKS,NONVEG,5.00,70.00
BF,BLACK FOREST,CANTEEN,DESSERTS,DESSERT,5.00,100.00
CC,COLD COFFEE,CANTEEN,BEVERAGES,BEVERAGE,5.00,120.00
CC,COKE,CANTEEN,BEVERAGES,VEG,5.00,120.00
BIC,BROWNIE WITH ICE CREAM,CANTEEN,DESSERTS,DESSERT,5.00,120.00
"CARAMEL,STRAWBERRY,BLUBERRY POPCRN",CARAMEL POPCORN,CANTEEN,SNACKS,VEG,5.00,120.00
30,CREAM FILLED DONUT ,CANTEEN,DESSERTS,DESSERT,5.00,100.00
60,Rose Milk,CANTEEN,BEVERAGES,BEVERAGE,5.00,100.00
`;

test("CSV: quoted fields keep their commas, quotes and line breaks; CRLF and a BOM are handled", () => {
  assert.deepEqual(parseCsv('a,"b,c",d\r\n"say ""hi""","x\ny",\n'), [["a", "b,c", "d"], ['say "hi"', "x\ny", ""]]);
  assert.deepEqual(parseCsv("﻿Name\nTea"), [["Name"], ["Tea"]]);
});

test("names: ALL CAPS becomes title case, mixed case is left alone", () => {
  assert.equal(tidyName("BROWNIE WITH ICE CREAM"), "Brownie with Ice Cream");
  assert.equal(tidyName("  CREAM  FILLED DONUT "), "Cream Filled Donut");
  assert.equal(tidyName("Korean Cream Cheese Bun"), "Korean Cream Cheese Bun");
  assert.equal(tidyName("Coffee Tresleches"), "Coffee Tresleches");
  assert.equal(nameKey("Black-Forest  Cake"), nameKey("blackforest cake"));
});

test("item types and prices are read the way the POS writes them", () => {
  assert.equal(parseItemType("NONVEG"), "nonveg");
  assert.equal(parseItemType("Non-Veg"), "nonveg");
  assert.equal(parseItemType("BEVERAGE"), "beverage");
  assert.equal(parseItemType("EGG"), null);
  assert.equal(parsePrice("130.00"), 13000);
  assert.equal(parsePrice("₹1,299.5"), 129950);
  assert.equal(parsePrice("0.50"), null);
  assert.equal(parsePrice("12.345"), null);
  assert.equal(parsePrice(""), null);
});

test("the POS export is read in full, with station, category, type and price", () => {
  const { rows, errors } = parseMenuSheet(EXPORT);
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 9);
  assert.deepEqual(rows[0], { line: 2, name: "Popcorn", category: "Snacks", station: "Canteen", itemType: "veg", pricePaise: 13000 });
  assert.equal(rows[6].name, "Caramel Popcorn");
  assert.equal(rows[7].name, "Cream Filled Donut");
});

test("every problem in a sheet is reported with its line, and nothing is half-read", () => {
  const { rows, errors } = parseMenuSheet(`Name,Category,Item Type,Default
Tea,Drinks,BEVERAGE,20
,Drinks,VEG,10
Samosa,Snacks,FRIED,abc
TEA,Drinks,VEG,25
`);
  assert.equal(rows.length, 1);
  assert.deepEqual(errors, [
    "Line 3: the name must be 1–120 characters.",
    'Line 4 (Samosa): unknown item type "FRIED" (use Veg, Nonveg, Dessert or Beverage); "abc" is not a price of at least ₹1.',
    "Line 5 (Tea): it is already on line 2.",
  ]);
  assert.match(parseMenuSheet("Item,Cost\nTea,10").errors[0], /Missing: Category, Item Type, Default \(price\)/);
  assert.deepEqual(parseMenuSheet("\n\n").errors, ["The file is empty."]);
});

test("the import plan replaces products and categories, reuses stations and keeps old photos", () => {
  const { rows } = parseMenuSheet(EXPORT);
  const existing = {
    stations: [{ id: 4, name: "CANTEEN" }],
    categories: 3,
    products: [
      { name: "Popcorn", imageUrl: "/food/popcorn.jpg", description: "The cinema classic.", tag: "Crowd favourite" },
      { name: "Coke", imageUrl: "/food/coke.jpg", description: "A chilled cola.", tag: null },
      { name: "Bottled water", imageUrl: "/food/water.jpg", description: "", tag: null },
    ],
  };
  const plan = planMenuImport(rows, existing);
  assert.deepEqual(plan.removed, { products: 3, categories: 3 });
  // The existing station is matched ignoring case and kept as it is spelled.
  assert.deepEqual(plan.stations, [{ name: "CANTEEN", isNew: false }]);
  assert.deepEqual(plan.categories, [
    { name: "Snacks", sortOrder: 0 }, { name: "Desserts", sortOrder: 1 }, { name: "Beverages", sortOrder: 2 },
  ]);
  const popcorn = plan.products[0];
  assert.equal(popcorn.station, "CANTEEN");
  assert.equal(popcorn.imageUrl, "/food/popcorn.jpg");
  assert.equal(popcorn.tag, "Crowd favourite");
  assert.equal(popcorn.keptDetails, true);
  assert.equal(plan.products.find((product) => product.name === "Egg Puff")!.keptDetails, false);

  // Veg symbols: from the type, beverages veg, desserts none until someone checks them for egg.
  const symbol = (name: string) => plan.products.find((product) => product.name === name)!.isVeg;
  assert.equal(symbol("Popcorn"), true);
  assert.equal(symbol("Egg Puff"), false);
  assert.equal(symbol("Cold Coffee"), true);
  assert.equal(symbol("Black Forest"), null);
  assert.match(plan.warnings[0], /3 desserts will show no veg \/ non-veg symbol.*Black Forest, Brownie with Ice Cream, Cream Filled Donut/);

  const fresh = planMenuImport(rows, { stations: [], categories: 0, products: existing.products }, { keepDetails: false });
  assert.deepEqual(fresh.stations, [{ name: "Canteen", isNew: true }]);
  assert.ok(fresh.products.every((product) => !product.keptDetails && product.imageUrl === ""));
});

test("products: veg and non-veg items carry their own symbol; desserts may have none", () => {
  const base = { categoryId: 1, name: "Brownie", variants: [{ name: "Regular", pricePaise: 12000 }] };
  assert.equal(parseProductInput({ ...base, itemType: "dessert", isVeg: null }).isVeg, null);
  assert.equal(parseProductInput({ ...base, itemType: "dessert", isVeg: false }).isVeg, false);
  assert.equal(parseProductInput({ ...base, itemType: "nonveg", isVeg: true }).isVeg, false);
  assert.equal(parseProductInput({ ...base, itemType: "veg", isVeg: null }).isVeg, true);
  // A product saved by the old form (no item type) keeps what its symbol said.
  assert.equal(parseProductInput({ ...base, isVeg: false }).itemType, "nonveg");
  assert.equal(parseProductInput({ ...base }).stationId, null);
  assert.equal(parseProductInput({ ...base, stationId: 3 }).stationId, 3);
  assert.throws(() => parseProductInput({ ...base, itemType: "snack" }), /item type/);
  assert.throws(() => parseProductInput({ ...base, stationId: "3" }), /station/);
  assert.equal(vegSymbol("beverage", null), null);
});
