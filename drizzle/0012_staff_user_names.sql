-- Staff sign in to the POS with a 4-digit user name and a 4-digit PIN. Give each existing staff
-- member a user name (1000 + their id) so nobody is locked out; the admin can change them in
-- Admin > Users & Roles. Run after 0011, before deploying the code that uses it. Safe to repeat.
UPDATE "cafe_users" AS u
SET "username" = ((1000 + (u."id" % 9000))::text)
WHERE u."username" IS NULL
  AND u."role" = 'staff'
  AND NOT EXISTS (SELECT 1 FROM "cafe_users" o WHERE o."username" = ((1000 + (u."id" % 9000))::text));
