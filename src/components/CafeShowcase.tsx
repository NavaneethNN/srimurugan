import { loadPublicFoodMenu } from "@/lib/foodMenuDb";
import { pickFeatured } from "@/lib/homeFeatured";
import type { ShowcaseDish } from "@/lib/homeFeatured";
import CafeShowcaseView from "@/components/CafeShowcaseView";

/** The home page's cafe section. The snack cards come from the database; the page re-renders at most once a minute. */
export default async function CafeShowcase() {
  let dishes: ShowcaseDish[] = [];
  let totalItems = 0;
  try {
    const menu = await loadPublicFoodMenu();
    const categoryNames = new Map(menu.categories.map((category) => [category.id, category.name]));
    dishes = pickFeatured(menu.products, categoryNames);
    totalItems = menu.products.length;
  } catch (error) {
    // The rest of the section does not depend on the menu: show it without the cards.
    console.error("Home page menu load failed", error instanceof Error ? error.name : "UnknownError");
  }
  return <CafeShowcaseView dishes={dishes} totalItems={totalItems} />;
}
