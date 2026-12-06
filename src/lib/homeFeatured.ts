import { formatPrice, vegSymbol, type FoodProduct } from "./foodMenu";
import { canOptimizeImage } from "./imageHosts";

export const FEATURED_COUNT = 4;

/** One snack card on the home page, prepared from a menu item. */
export type ShowcaseDish = {
  id: number;
  name: string;
  category: string;
  price: string;
  image: string;
  /** Whether next/image may optimise the photo (else it is served as it is). */
  optimize: boolean;
  tag: string | null;
  /** Veg symbol: true veg, false non-veg, null none. */
  isVeg: boolean | null;
};

/** "₹130", or "From ₹90" when the sizes are priced differently. */
function priceLabel(product: FoodProduct) {
  const prices = product.variants.map((variant) => variant.pricePaise).filter((price): price is number => typeof price === "number" && price > 0);
  if (!prices.length) return null;
  const lowest = Math.min(...prices);
  return prices.some((price) => price !== lowest) ? `From ${formatPrice(lowest)}` : formatPrice(lowest);
}

/**
 * A few items for the home page, from the live menu: only available items with a photo and a
 * price. Items the cafe has tagged (Bestseller, ...) come first, then one item per category, so
 * the row shows variety instead of four kinds of popcorn.
 */
export function pickFeatured(products: FoodProduct[], categoryNames: Map<number, string>, count = FEATURED_COUNT): ShowcaseDish[] {
  const usable = products.filter((product) => product.isAvailable && product.imageUrl && priceLabel(product));
  const chosen: FoodProduct[] = [];
  const take = (product: FoodProduct) => {
    if (chosen.length < count && !chosen.includes(product)) chosen.push(product);
  };
  usable.filter((product) => product.tag).forEach(take);
  const seenCategories = new Set(chosen.map((product) => product.categoryId));
  for (const product of usable) {
    if (!seenCategories.has(product.categoryId)) {
      seenCategories.add(product.categoryId);
      take(product);
    }
  }
  usable.forEach(take);
  return chosen.map((product) => ({
    id: product.id,
    name: product.name,
    category: categoryNames.get(product.categoryId) ?? "",
    price: priceLabel(product)!,
    image: product.imageUrl,
    optimize: canOptimizeImage(product.imageUrl),
    tag: product.tag,
    isVeg: vegSymbol(product.itemType, product.isVeg),
  }));
}

