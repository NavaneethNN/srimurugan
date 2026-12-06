-- Admin becomes a role on cafe_users instead of one shared ADMIN_PASSWORD. Run after 0010 and
-- before deploying the code that uses it. Safe to run more than once.
-- The first admin account is created by scripts/create-admin.ts (or by the first back-office
-- sign-in with user name "admin" and the old ADMIN_PASSWORD, while no admin account exists).

ALTER TABLE "cafe_users" ADD COLUMN IF NOT EXISTS "role" varchar(20) DEFAULT 'staff' NOT NULL;
--> statement-breakpoint
ALTER TABLE "cafe_users" ADD COLUMN IF NOT EXISTS "username" varchar(40);
--> statement-breakpoint
ALTER TABLE "cafe_users" ADD COLUMN IF NOT EXISTS "password_hash" varchar(255);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "cafe_users" ADD CONSTRAINT "cafe_users_username_unique" UNIQUE("username");
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
-- An admin who only uses the back office has no POS PIN.
ALTER TABLE "cafe_users" ALTER COLUMN "pin" DROP NOT NULL;
