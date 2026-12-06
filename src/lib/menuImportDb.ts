import { count, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { getDb } from "./db";
import { invalidatePublicFoodMenu } from "./foodMenuDb";
import { parseMenuSheet, planMenuImport, type ImportPlan } from "./menuImport";
import { foodCategories, foodProducts, foodStations } from "./schema";

export class MenuSheetError extends Error {
  override name = "MenuSheetError";
  constructor(readonly problems: string[]) {
    super(problems.join("\n"));
  }
}

async function readExistingMenu() {
  const db = getDb();
  const [stations, [categories], products] = await db.batch([
    db.select({ id: foodStations.id, name: foodStations.name }).from(foodStations),
    db.select({ total: count() }).from(foodCategories),
    db.select({ name: foodProducts.name, imageUrl: foodProducts.imageUrl, description: foodProducts.description, tag: foodProducts.tag })
      .from(foodProducts),
  ]);
  return { stations, categories: categories.total, products };
}

/**
 * Replaces the whole menu with the plan in one transaction: all products and categories are
 * deleted, missing stations added, and the sheet's categories and products created. If any step
 * fails, nothing changes. Orders already placed keep their own copy of their items.
 */
async function applyPlan(plan: ImportPlan) {
  const db = getDb();
  const newStations = plan.stations.filter((station) => station.isNew);
  const statements: BatchItem<"pg">[] = [
    db.delete(foodProducts),
    db.delete(foodCategories),
  ];
  if (newStations.length) {
    statements.push(db.insert(foodStations)
      .values(newStations.map((station, index) => ({
        name: station.name,
        // After the stations that already exist.
        sortOrder: sql`(SELECT coalesce(max(${foodStations.sortOrder}) + 1, 0) FROM ${foodStations}) + ${index}::integer`,
      })))
      .onConflictDoNothing({ target: foodStations.name }));
  }
  statements.push(
    db.insert(foodCategories).values(plan.categories),
    // Ids are looked up by name inside the same transaction, so no round trip is needed for them.
    db.insert(foodProducts).values(plan.products.map((product) => ({
      categoryId: sql`(SELECT ${foodCategories.id} FROM ${foodCategories} WHERE ${foodCategories.name} = ${product.category})`,
      stationId: product.station
        ? sql`(SELECT ${foodStations.id} FROM ${foodStations} WHERE ${foodStations.name} = ${product.station})`
        : null,
      name: product.name,
      description: product.description,
      imageUrl: product.imageUrl,
      tag: product.tag,
      itemType: product.itemType,
      isVeg: product.isVeg,
      variants: [{ id: crypto.randomUUID(), name: "Regular", pricePaise: product.pricePaise }],
      isAvailable: true,
      sortOrder: product.sortOrder,
    }))),
  );
  await db.batch(statements as [BatchItem<"pg">, ...BatchItem<"pg">[]]);
  invalidatePublicFoodMenu();
}

/**
 * Reads a POS export and plans replacing the menu with it; with `apply`, also does it.
 * Throws MenuSheetError listing every problem in the file.
 */
export async function importMenuSheet(csv: string, { keepDetails = true, apply = false } = {}) {
  const sheet = parseMenuSheet(csv);
  if (sheet.errors.length) throw new MenuSheetError(sheet.errors);
  const plan = planMenuImport(sheet.rows, await readExistingMenu(), { keepDetails });
  if (apply) await applyPlan(plan);
  return plan;
}
