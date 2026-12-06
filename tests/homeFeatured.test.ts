import assert from "node:assert/strict";
import { test } from "node:test";
import { pickFeatured } from "../src/lib/homeFeatured";
import type { FoodProduct } from "../src/lib/foodMenu";

let nextId = 1;
function product(over: Partial<FoodProduct>): FoodProduct {
  return {
    id: nextId++, categoryId: 1, stationId: null, name: `Item ${nextId}`, description: "", imageUrl: "/food/a.jpg", tag: null,
    itemType: "veg", isVeg: true, variants: [{ id: "r", name: "Regular", pricePaise: 10000 }], isAvailable: true, sortOrder: 0, ...over,
  };
}
const names = new Map([[1, "Snacks"], [2, "Desserts"], [3, "Beverages"]]);

test("home page items: tagged first, then one per category, only available items with a photo and a price", () => {
  const items = [
    product({ name: "Popcorn", categoryId: 1 }),
    product({ name: "Puff", categoryId: 1 }),
    product({ name: "Brownie", categoryId: 2, itemType: "dessert", isVeg: null }),
    product({ name: "Coffee", categoryId: 3, tag: "Bestseller" }),
    product({ name: "No photo", categoryId: 3, imageUrl: "" }),
    product({ name: "Sold out", categoryId: 2, isAvailable: false, tag: "Special" }),
    product({ name: "No price", categoryId: 2, variants: [{ id: "r", name: "Regular", pricePaise: null }] }),
  ];
  const picked = pickFeatured(items, names);
  assert.deepEqual(picked.map((dish) => dish.name), ["Coffee", "Popcorn", "Brownie", "Puff"]);
  assert.equal(picked[0].category, "Beverages");
  assert.equal(picked[2].isVeg, null); // dessert with no symbol shows none
  assert.equal(pickFeatured(items, names, 2).length, 2);
  assert.deepEqual(pickFeatured([], names), []);
});

test("home page price: one price, or 'From' the lowest when sizes differ", () => {
  const [same, sizes] = pickFeatured([
    product({ variants: [{ id: "a", name: "S", pricePaise: 13000 }, { id: "b", name: "L", pricePaise: 13000 }] }),
    product({ categoryId: 2, variants: [{ id: "a", name: "S", pricePaise: 9000 }, { id: "b", name: "L", pricePaise: 15050 }] }),
  ], names);
  assert.equal(same.price, "₹130");
  assert.equal(sizes.price, "From ₹90");
});
