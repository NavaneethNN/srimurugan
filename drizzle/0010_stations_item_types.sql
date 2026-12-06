-- Kitchen stations, item types and per-station kitchen tickets. Run after 0009 and before
-- deploying the code that uses them. Safe to run more than once.

-- Where an item is made. Each station gets its own kitchen ticket and printer.
CREATE TABLE IF NOT EXISTS "food_stations" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" varchar(60) NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "food_stations_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "food_products" ADD COLUMN IF NOT EXISTS "station_id" integer;
--> statement-breakpoint
-- A station cannot be deleted while products use it.
DO $$ BEGIN
  ALTER TABLE "food_products" ADD CONSTRAINT "food_products_station_id_food_stations_id_fk"
    FOREIGN KEY ("station_id") REFERENCES "public"."food_stations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
-- Veg, non-veg, dessert or beverage. Existing products keep what their veg symbol said.
ALTER TABLE "food_products" ADD COLUMN IF NOT EXISTS "item_type" varchar(20) DEFAULT 'veg' NOT NULL;
--> statement-breakpoint
UPDATE "food_products" SET "item_type" = 'nonveg' WHERE "is_veg" = false AND "item_type" = 'veg';
--> statement-breakpoint
-- The veg symbol may now be left off (a dessert whose recipe has not been checked for egg).
ALTER TABLE "food_products" ALTER COLUMN "is_veg" DROP NOT NULL;
--> statement-breakpoint
-- Kitchen tickets printed, one entry per station: {"<station id or none>": {"at": ..., "by": ...}}.
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "kot_prints" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
-- Orders accepted before this change were already printed: no terminal prints them again.
UPDATE "food_orders"
SET "kot_prints" = jsonb_build_object('none', jsonb_build_object(
  'at', coalesce("accepted_at", "paid_at", "created_at"),
  'by', coalesce("accepted_by", '')))
WHERE "kot_prints" = '{}'::jsonb AND "status" <> 'pending' AND "payment_status" = 'paid';
--> statement-breakpoint
-- Replaced by kot_prints (only present if an earlier copy of 0009 added them).
ALTER TABLE "food_orders" DROP COLUMN IF EXISTS "kot_printed_at";
--> statement-breakpoint
ALTER TABLE "food_orders" DROP COLUMN IF EXISTS "kot_printed_by";
