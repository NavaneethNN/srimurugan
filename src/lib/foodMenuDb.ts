import { asc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "./db";
import { foodCategories, foodProducts, foodStations } from "./schema";
import { isItemType, type FoodCategory, type FoodProduct, type FoodStation } from "./foodMenu";

export type FoodMenu = { categories: FoodCategory[]; products: FoodProduct[] };
export type AdminFoodMenu = FoodMenu & { stations: FoodStation[] };

const categoryColumns = { id: foodCategories.id, name: foodCategories.name, sortOrder: foodCategories.sortOrder };
const stationColumns = { id: foodStations.id, name: foodStations.name, sortOrder: foodStations.sortOrder };
const productColumns = {
  id: foodProducts.id,
  categoryId: foodProducts.categoryId,
  stationId: foodProducts.stationId,
  name: foodProducts.name,
  description: foodProducts.description,
  imageUrl: foodProducts.imageUrl,
  tag: foodProducts.tag,
  itemType: foodProducts.itemType,
  isVeg: foodProducts.isVeg,
  variants: foodProducts.variants,
  isAvailable: foodProducts.isAvailable,
  sortOrder: foodProducts.sortOrder,
};

type ProductRow = Omit<FoodProduct, "itemType"> & { itemType: string };
const toProduct = (row: ProductRow): FoodProduct => ({ ...row, itemType: isItemType(row.itemType) ? row.itemType : "veg" });

const categoriesQuery = () => getDb().select(categoryColumns).from(foodCategories).orderBy(asc(foodCategories.sortOrder), asc(foodCategories.id));
export const stationsQuery = () => getDb().select(stationColumns).from(foodStations).orderBy(asc(foodStations.sortOrder), asc(foodStations.id));
const productsQuery = (includeUnavailable: boolean) => getDb().select(productColumns).from(foodProducts)
  .where(includeUnavailable ? undefined : eq(foodProducts.isAvailable, true))
  .orderBy(asc(foodProducts.sortOrder), asc(foodProducts.id));

export async function loadFoodMenu(includeUnavailable = false): Promise<FoodMenu> {
  // Both reads go to Neon in one HTTP round trip.
  const [categories, products] = await getDb().batch([categoriesQuery(), productsQuery(includeUnavailable)]);
  return { categories, products: products.map(toProduct) };
}

/** Everything the menu editor shows, hidden products and kitchen stations included. */
export async function loadAdminFoodMenu(): Promise<AdminFoodMenu> {
  const [categories, products, stations] = await getDb().batch([categoriesQuery(), productsQuery(true), stationsQuery()]);
  return { categories, products: products.map(toProduct), stations };
}

// Per-instance cache for the public menu. Admin edits on this instance clear it at once; other
// instances (and the CDN, see /api/food-menu) catch up within the TTL. Stale prices can never be
// charged: checkout re-reads products from the database and rejects a changed cart.
const PUBLIC_MENU_TTL_MS = 30_000;
let publicMenu: FoodMenu | null = null;
let publicMenuExpiresAt = 0;
let publicMenuInflight: Promise<FoodMenu> | null = null;
let publicMenuVersion = 0;

export async function loadPublicFoodMenu() {
  if (publicMenu && Date.now() < publicMenuExpiresAt) return publicMenu;
  if (publicMenuInflight) return publicMenuInflight;
  const version = publicMenuVersion;
  const pending = loadFoodMenu().then((menu) => {
    if (version === publicMenuVersion) {
      publicMenu = menu;
      publicMenuExpiresAt = Date.now() + PUBLIC_MENU_TTL_MS;
    }
    return menu;
  }).finally(() => { if (publicMenuInflight === pending) publicMenuInflight = null; });
  publicMenuInflight = pending;
  return pending;
}

export function invalidatePublicFoodMenu() {
  publicMenuVersion += 1;
  publicMenu = null;
  publicMenuExpiresAt = 0;
  // An in-flight load started before the edit is not cached (version check above). Drop it too,
  // so a request after the edit never receives the pre-edit menu.
  publicMenuInflight = null;
  // The home page shows a few menu items: have it rebuild with the edit instead of within a minute.
  try {
    revalidatePath("/");
  } catch {
    // Not inside a Next.js request (scripts and tests): nothing to refresh.
  }
}
