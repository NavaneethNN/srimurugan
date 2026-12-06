import type { FoodVariant } from "./schema";

/** Item types, as in the cinema's POS export (Item Type column). */
export const ITEM_TYPES = ["veg", "nonveg", "dessert", "beverage"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  veg: "Veg",
  nonveg: "Non-veg",
  dessert: "Dessert",
  beverage: "Beverage",
};

export function isItemType(value: unknown): value is ItemType {
  return typeof value === "string" && (ITEM_TYPES as readonly string[]).includes(value);
}

/**
 * The veg symbol shown on the menu. Veg and non-veg items always show their own; desserts and
 * beverages show whatever was chosen for them, or none (`null`).
 */
export function vegSymbol(itemType: ItemType, isVeg: boolean | null): boolean | null {
  if (itemType === "veg") return true;
  if (itemType === "nonveg") return false;
  return isVeg;
}

export type FoodStation = {
  id: number;
  name: string;
  sortOrder: number;
};

export type FoodCategory = {
  id: number;
  name: string;
  sortOrder: number;
};

export type FoodProduct = {
  id: number;
  categoryId: number;
  stationId: number | null;
  name: string;
  description: string;
  imageUrl: string;
  tag: string | null;
  itemType: ItemType;
  /** The menu's veg symbol: true veg, false non-veg, null none. See vegSymbol(). */
  isVeg: boolean | null;
  variants: FoodVariant[];
  isAvailable: boolean;
  sortOrder: number;
};

export type FoodOrderItem = {
  productId: number;
  variantId: string;
  name: string;
  variantName: string;
  unitPricePaise: number | null;
  quantity: number;
  /** The station that makes it, as it was when the order was placed (older orders have none). */
  stationId?: number | null;
  stationName?: string | null;
};

export function formatPrice(pricePaise: number | null) {
  return pricePaise === null || pricePaise <= 0 ? "Price coming soon" : `₹${(pricePaise / 100).toFixed(2).replace(/\.00$/, "")}`;
}
