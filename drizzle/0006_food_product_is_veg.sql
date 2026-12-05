ALTER TABLE "food_products" ADD COLUMN IF NOT EXISTS "is_veg" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- One-time backfill from product text. Review non-veg flags in Admin > Cafe afterwards.
UPDATE "food_products" SET "is_veg" = false
WHERE lower("name" || ' ' || "description") ~ '(chicken|\yeggs?\y|meat|fish|nugget|mutton|prawn|beef|pork|lamb|pepperoni|bacon|sausage|shrimp|non[- ]?veg)'
  AND lower("name" || ' ' || "description") !~ '(eggless|egg-less)';
