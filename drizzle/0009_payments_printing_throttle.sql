-- Run before deploying the code that uses these columns. Safe to run more than once.

-- Shared rate limiting for logins and checkout (works across all server instances).
CREATE TABLE IF NOT EXISTS "request_throttle" (
  "key" varchar(160) PRIMARY KEY NOT NULL,
  "hits" integer NOT NULL,
  "window_started_at" timestamp NOT NULL,
  "blocked_until" timestamp
);
--> statement-breakpoint
-- Optional customer mobile number, so staff can reach the customer about a problem or refund.
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "customer_phone" varchar(20);
--> statement-breakpoint
-- Payment safety net: when Razorpay was last asked about an unpaid checkout.
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "payment_checked_at" timestamp;
--> statement-breakpoint
-- Refunds issued from the admin board.
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "refund_status" varchar(20);
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "razorpay_refund_id" varchar(80);
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "refunded_at" timestamp;
--> statement-breakpoint
ALTER TABLE "food_orders" ADD COLUMN IF NOT EXISTS "refund_error" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "food_orders_unpaid_idx" ON "food_orders" ("created_at") WHERE "payment_status" <> 'paid';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "food_orders_refund_pending_idx" ON "food_orders" ("updated_at") WHERE "refund_status" = 'pending';
