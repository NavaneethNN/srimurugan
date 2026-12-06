import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveRazorpayCredentials, RazorpayConfigError } from "../src/lib/razorpay";
import { normalizeIndianMobile, formatIndianMobile } from "../src/lib/phone";
import { describeOrdering, parseOrderingSwitchInput, MAX_PAUSE_NOTE_LENGTH } from "../src/lib/cafeOrdering";
import { accountProblem, parseStaffInput, parseStaffId, weakPinProblem } from "../src/lib/cafeUsers";
import { normalizeShowtime, parseMovieInput, parseUpcomingInput, parseRecordId } from "../src/lib/movieInput";
import { detectImageType, uploadStorage } from "../src/lib/imageUpload";
import { canOptimizeImage, hostOf, optimizedImageHosts } from "../src/lib/imageHosts";
import { parseSiteContact } from "../src/lib/siteContact";
import { safeRedirectPath } from "../src/lib/safeRedirect";

// ── Razorpay keys ──
test("the live site refuses Razorpay test keys unless test mode is explicitly allowed", () => {
  const test = { RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "s" };
  assert.equal(resolveRazorpayCredentials({ ...test, VERCEL_ENV: "preview" }).mode, "test");
  assert.equal(resolveRazorpayCredentials({ ...test, NODE_ENV: "development" }).mode, "test");
  assert.throws(() => resolveRazorpayCredentials({ ...test, VERCEL_ENV: "production" }), RazorpayConfigError);
  assert.throws(() => resolveRazorpayCredentials({ ...test, NODE_ENV: "production" }), RazorpayConfigError);
  assert.equal(resolveRazorpayCredentials({ ...test, VERCEL_ENV: "production", RAZORPAY_ALLOW_TEST_MODE: "true" }).mode, "test");
  assert.equal(resolveRazorpayCredentials({ RAZORPAY_KEY_ID: " rzp_live_y ", RAZORPAY_KEY_SECRET: "s", VERCEL_ENV: "production" }).keyId, "rzp_live_y");
  assert.throws(() => resolveRazorpayCredentials({ RAZORPAY_KEY_ID: "rzp_live_y" }), RazorpayConfigError, "missing secret");
  // Quotes pasted around a value on a hosting dashboard are ignored.
  const quoted = resolveRazorpayCredentials({ RAZORPAY_KEY_ID: '"rzp_live_y"', RAZORPAY_KEY_SECRET: "'sec ret'", VERCEL_ENV: "production" });
  assert.deepEqual([quoted.keyId, quoted.keySecret], ["rzp_live_y", "sec ret"]);
});

// ── Phone ──
test("Indian mobiles accept common prefixes and reject landlines and short numbers", () => {
  for (const input of ["9876543210", "+91 98765 43210", "91 98765 43210", "09876543210", "(98765) 43210"]) {
    assert.equal(normalizeIndianMobile(input), "9876543210", input);
  }
  assert.equal(normalizeIndianMobile(""), "");
  assert.equal(normalizeIndianMobile("   "), "");
  for (const input of ["0422 2345678", "12345", "5876543210", "98765432101", "abc"]) assert.equal(normalizeIndianMobile(input), null, input);
  assert.equal(formatIndianMobile("9876543210"), "+91 98765 43210");
});

// ── Online ordering switch ──
test("ordering is open only when switched on and a staff screen is online; pausing explains why", () => {
  const on = { open: true, note: "", changedBy: null, changedAt: null };
  assert.equal(describeOrdering(on, true).open, true);
  assert.equal(describeOrdering(on, false).reason, "no_staff");
  const paused = describeOrdering({ ...on, open: false, note: "Back at 7 pm", changedBy: "Ramesh" }, true);
  assert.equal(paused.open, false);
  assert.equal(paused.reason, "paused");
  assert.equal(paused.message, "Back at 7 pm");
  assert.match(describeOrdering({ ...on, open: false }, true).message, /paused/);
});

test("ordering switch input needs a boolean and a short note", () => {
  assert.deepEqual(parseOrderingSwitchInput({ open: false, note: "Cleaning" }), { open: false, note: "Cleaning" });
  assert.deepEqual(parseOrderingSwitchInput({ open: true }), { open: true, note: "" });
  assert.equal(typeof parseOrderingSwitchInput({ open: "false" }), "string");
  assert.equal(typeof parseOrderingSwitchInput({ open: true, note: 5 }), "string");
  assert.equal(typeof parseOrderingSwitchInput({ open: false, note: "x".repeat(MAX_PAUSE_NOTE_LENGTH + 1) }), "string");
  assert.equal(typeof parseOrderingSwitchInput(null), "string");
});

// ── Cafe staff ──
test("staff input: the admin sets a name and 4-digit user name, never a PIN; update takes any subset", () => {
  assert.deepEqual(parseStaffInput({ name: "  Ramesh   Kumar ", username: "1042" }, "create"), { name: "Ramesh Kumar", username: "1042" });
  // A PIN sent by a client is ignored: staff create their own.
  assert.deepEqual(parseStaffInput({ name: "Ramesh", username: "1042", pin: "2468" }, "create"), { name: "Ramesh", username: "1042" });
  assert.equal(parseStaffInput({ name: "Ramesh" }, "create"), "Staff user name must be 4 digits.");
  assert.equal(parseStaffInput({ name: "Ramesh", username: "ramesh" }, "create"), "Staff user name must be 4 digits.");
  assert.equal(parseStaffInput({ username: "1042" }, "create"), "Name cannot be empty.");
  assert.deepEqual(parseStaffInput({ resetPin: true }, "update"), { resetPin: true });
  assert.deepEqual(parseStaffInput({ resetPin: false }, "update"), {});
  assert.equal(parseStaffInput({ resetPin: "yes" }, "update"), "Invalid request.");
  assert.equal(weakPinProblem("1234") !== null, true);
  assert.equal(weakPinProblem("4321") !== null, true);
  assert.equal(weakPinProblem("0000") !== null, true);
  assert.equal(weakPinProblem("2580"), null);
  assert.equal(weakPinProblem("1357"), null);
  assert.deepEqual(parseStaffInput({ pin: "" }, "update"), {});
  assert.deepEqual(parseStaffInput({ isActive: false }, "update"), { isActive: false });
  assert.equal(parseStaffInput({ isActive: "false" }, "update"), "Invalid active status.");
  assert.equal(parseStaffInput({ name: "x".repeat(121) }, "update"), "Name must be 120 characters or fewer.");
  assert.equal(parseStaffInput([], "update"), "Invalid request.");
  assert.equal(parseStaffId("12"), 12);
  for (const bad of ["0", "-1", "1.5", "1e3", "abc", "1234567890"]) assert.equal(parseStaffId(bad), null, bad);
});

test("users: admins need a user name and password, staff a 4-digit user name", () => {
  // An admin may be created without a PIN (back office only); user names are lower-cased.
  assert.deepEqual(parseStaffInput({ name: "Priya", role: "admin", username: " Priya.S ", password: "long enough" }, "create"),
    { name: "Priya", role: "admin", username: "priya.s", password: "long enough" });
  assert.deepEqual(parseStaffInput({ name: "Priya", role: "staff", username: "2001" }, "create"), { name: "Priya", role: "staff", username: "2001" });
  assert.equal(parseStaffInput({ name: "Priya", role: "owner" }, "create"), "Role must be staff or admin.");
  assert.match(parseStaffInput({ name: "P", role: "admin", username: "a b", password: "long enough" }, "create") as string, /User name/);
  assert.match(parseStaffInput({ name: "P", role: "admin", username: "priya", password: "short" }, "create") as string, /Password must be 8/);
  assert.deepEqual(parseStaffInput({ username: "", password: "" }, "update"), {});

  assert.equal(accountProblem({ role: "admin", username: "priya", hasPassword: true }), null);
  assert.match(accountProblem({ role: "admin", username: null, hasPassword: true })!, /user name/);
  assert.match(accountProblem({ role: "admin", username: "priya", hasPassword: false })!, /password/);
  assert.equal(accountProblem({ role: "staff", username: "2001", hasPassword: false }), null);
  assert.match(accountProblem({ role: "staff", username: "priya", hasPassword: false })!, /4-digit user name/);
  assert.match(accountProblem({ role: "staff", username: null, hasPassword: false })!, /4-digit user name/);
});

// ── Movies ──
test("show times are normalised to 24-hour HH:MM", () => {
  assert.equal(normalizeShowtime("9:05"), "09:05");
  assert.equal(normalizeShowtime("18:30:00"), "18:30");
  assert.equal(normalizeShowtime("6:30 pm"), "18:30");
  assert.equal(normalizeShowtime("12:15 AM"), "00:15");
  assert.equal(normalizeShowtime("12:15 p.m."), "12:15");
  for (const bad of ["24:00", "7", "13:00 pm", "ten", "10:60"]) assert.equal(normalizeShowtime(bad), null, bad);
});

test("movie input is trimmed, defaults applied, empty show rows skipped, duplicates merged", () => {
  const movie = parseMovieInput({
    title: "  Leo  ", language: "", posterUrl: "/uploads/posters/a.jpg", desktopBgUrl: "https://cdn.district.in/x.jpg",
    showtimes: [{ time: "21:00", format: "" }, { time: "" }, { time: "9:00 pm", format: "4K DOLBY ATMOS" }, { time: "10:00", format: "2D" }],
  });
  assert.ok(typeof movie !== "string");
  assert.equal(movie.title, "Leo");
  assert.equal(movie.language, null);
  assert.equal(movie.isNowShowing, true);
  assert.deepEqual(movie.showtimes, [{ time: "10:00", format: "2D" }, { time: "21:00", format: "4K DOLBY ATMOS" }]);
});

test("movie input rejects unsafe image links, bad times and wrong types", () => {
  for (const posterUrl of ["javascript:alert(1)", "http://example.com/a.jpg", "//evil.com/a.jpg", "data:image/png;base64,AAAA"]) {
    assert.match(String(parseMovieInput({ title: "X", posterUrl })), /https/, posterUrl);
  }
  assert.match(String(parseMovieInput({ title: "X", showtimes: [{ time: "25:00" }] })), /not a valid show time/);
  assert.match(String(parseMovieInput({ title: "X", showtimes: "10:00" })), /list/);
  assert.match(String(parseMovieInput({ title: "X", isNowShowing: "yes" })), /on or off/);
  assert.match(String(parseMovieInput({ title: "x".repeat(256) })), /at most 255/);
  assert.match(String(parseMovieInput({ title: "X", showtimes: Array.from({ length: 13 }, (_, i) => ({ time: `${10 + (i % 10)}:${10 + i}` })) })), /at most 12/);
  assert.equal(parseMovieInput(null), "Invalid request.");
});

test("Coming Soon input validates the release date", () => {
  const ok = parseUpcomingInput({ title: "Jailer 2", releaseDate: "2027-01-14" });
  assert.ok(typeof ok !== "string");
  assert.equal(ok.releaseDate?.toISOString(), "2027-01-14T00:00:00.000Z");
  assert.equal((parseUpcomingInput({ title: "TBA", releaseDate: "" }) as { releaseDate: Date | null }).releaseDate, null);
  for (const releaseDate of ["2027-02-30", "14/01/2027", "1999-01-01", 20270114]) {
    assert.equal(typeof parseUpcomingInput({ title: "X", releaseDate }), "string", String(releaseDate));
  }
  assert.equal(parseRecordId("42"), 42);
  assert.equal(parseRecordId("4e2"), null);
});

// ── Uploads ──
test("upload type comes from the file's bytes, not its name", () => {
  const pad = (bytes: number[]) => Uint8Array.from([...bytes, ...new Array(32).fill(0)]);
  assert.equal(detectImageType(pad([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(detectImageType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(detectImageType(pad([...Buffer.from("GIF89a")])), "image/gif");
  assert.equal(detectImageType(pad([...Buffer.from("RIFF"), 1, 2, 3, 4, ...Buffer.from("WEBPVP8 ")])), "image/webp");
  assert.equal(detectImageType(pad([0, 0, 0, 0x1c, ...Buffer.from("ftypavif"), 0, 0, 0, 0, ...Buffer.from("mif1miaf")])), "image/avif");
  assert.equal(detectImageType(pad([0, 0, 0, 0x18, ...Buffer.from("ftypmp42"), 0, 0, 0, 0, ...Buffer.from("isommp42")])), null, "an MP4 is not an image");
  assert.equal(detectImageType(pad([...Buffer.from("<html><script>")])), null);
  assert.equal(detectImageType(Uint8Array.from([0xff, 0xd8])), null, "too short");
});

test("uploads need R2 with a public domain on the live site; local disk only in development", () => {
  const r2 = { R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "b", R2_SECRET_ACCESS_KEY: "c", R2_BUCKET_NAME: "d" };
  assert.deepEqual(uploadStorage({ ...r2, R2_PUBLIC_DOMAIN: "https://media.example.com", VERCEL: "1" }), { ok: true, storage: "r2" });
  assert.equal(uploadStorage({ ...r2 }).ok, false, "no public domain");
  assert.equal(uploadStorage({ VERCEL: "1" }).ok, false);
  assert.equal(uploadStorage({ NODE_ENV: "production" }).ok, false);
  assert.deepEqual(uploadStorage({ NODE_ENV: "development" }), { ok: true, storage: "local" });
});

// ── Image hosts ──
test("only ticketing CDNs, our media domain and site files go through the image optimizer", () => {
  assert.equal(hostOf("https://media.example.com/"), "media.example.com");
  assert.equal(hostOf("media.example.com"), "media.example.com");
  assert.equal(hostOf("  "), null);
  assert.deepEqual(optimizedImageHosts("https://media.example.com"), ["cdn.district.in", "assets-in.bmscdn.com", "media.example.com"]);
  assert.deepEqual(optimizedImageHosts(undefined), ["cdn.district.in", "assets-in.bmscdn.com"]);
  const hosts = optimizedImageHosts("https://media.example.com");
  assert.equal(canOptimizeImage("/food/popcorn.jpg", hosts), true);
  assert.equal(canOptimizeImage("https://cdn.district.in/p.jpg", hosts), true);
  assert.equal(canOptimizeImage("https://media.example.com/posters/a.jpg", hosts), true);
  assert.equal(canOptimizeImage("https://random.site/p.jpg", hosts), false);
  assert.equal(canOptimizeImage("http://cdn.district.in/p.jpg", hosts), false);
  assert.equal(canOptimizeImage("//cdn.district.in/p.jpg", hosts), false);
});

// ── Contact details ──
test("contact details show only valid, configured values", () => {
  const contact = parseSiteContact({
    phone: "0422 2642 123",
    email: "hello@srimurugancinema.in",
    instagram: "https://www.instagram.com/srimurugancinema",
    facebook: "https://evil.example.com/facebook.com",
    youtube: "http://youtube.com/@x",
  });
  assert.deepEqual(contact.phone, { display: "0422 2642 123", href: "tel:+914222642123" });
  assert.equal(contact.email, "hello@srimurugancinema.in");
  assert.deepEqual(contact.social.map((link) => link.network), ["instagram"], "wrong host and http links are dropped");
  assert.deepEqual(parseSiteContact({}), { phone: null, email: null, social: [] });
  assert.equal(parseSiteContact({ phone: "call us", email: "not-an-email" }).phone, null);
  assert.equal(parseSiteContact({ phone: "+91 98765 43210" }).phone?.href, "tel:+919876543210");
});

// ── Sign-in redirect ──
test("after sign-in, only same-site paths are followed", () => {
  const home = "/admin/dashboard";
  assert.equal(safeRedirectPath("/admin/orders?status=all", home), "/admin/orders?status=all");
  assert.equal(safeRedirectPath("/test/food", home), "/test/food");
  for (const bad of [null, "", "https://evil.com", "//evil.com", "/\\evil.com", "/%5Cevil.com\\", "admin", "/admin/login", "javascript:alert(1)", "/\u0000x"]) {
    assert.equal(safeRedirectPath(bad, home), home, String(bad));
  }
});
