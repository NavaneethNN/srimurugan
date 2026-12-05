CREATE TABLE IF NOT EXISTS "app_settings" (
  "key" varchar(60) PRIMARY KEY NOT NULL,
  "value" jsonb NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "vista_status" varchar(20);
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "vista_booking_id" varchar(80);
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "vista_booking_number" varchar(80);
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "vista_error" text;
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "vista_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "vista_last_attempt_at" timestamp;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "food_orders_vista_status_idx" ON "food_orders" ("vista_status");
