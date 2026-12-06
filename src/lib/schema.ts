import { pgTable, serial, varchar, text, boolean, timestamp, integer, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

export const movies = pgTable("movies", {
  id: serial("id").primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  language: varchar("language", { length: 100 }),
  certification: varchar("certification", { length: 50 }),
  dimension: varchar("dimension", { length: 50 }),
  posterUrl: text("poster_url"),
  mobileBgUrl: text("mobile_bg_url"),
  desktopBgUrl: text("desktop_bg_url"),
  isNowShowing: boolean("is_now_showing").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const showtimes = pgTable("showtimes", {
  id: serial("id").primaryKey(),
  movieId: integer("movie_id")
    .notNull()
    .references(() => movies.id, { onDelete: "cascade" }),
  time: varchar("time", { length: 50 }).notNull(),
  format: varchar("format", { length: 100 }).default("DOLBY ATMOS").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const upcomingMovies = pgTable("upcoming_movies", {
  id: serial("id").primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  language: varchar("language", { length: 100 }),
  releaseDate: timestamp("release_date"),
  posterUrl: text("poster_url"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type OrderStatusLog = {
  action: "placed" | "accepted" | "completed" | "cancelled" | "seat_updated" | "refunded" | "note";
  status: string;
  actorType: "customer" | "staff" | "admin" | "system";
  actorName: string;
  actorId?: number;
  timestamp: string;
  note?: string;
};

export const foodOrders = pgTable("food_orders", {
  id: serial("id").primaryKey(),
  customerName: varchar("customer_name", { length: 120 }),
  // Optional 10-digit Indian mobile, so staff can reach the customer about a problem or refund.
  customerPhone: varchar("customer_phone", { length: 20 }),
  seat: varchar("seat", { length: 120 }).notNull(),
  items: jsonb("items").notNull(),
  status: varchar("status", { length: 30 }).default("pending").notNull(),
  paymentStatus: varchar("payment_status", { length: 20 }).default("awaiting_payment").notNull(),
  amountPaise: integer("amount_paise"),
  razorpayOrderId: varchar("razorpay_order_id", { length: 80 }),
  razorpayPaymentId: varchar("razorpay_payment_id", { length: 80 }),
  checkoutKey: varchar("checkout_key", { length: 36 }),
  requestHash: varchar("request_hash", { length: 64 }),
  paidAt: timestamp("paid_at"),
  acceptedBy: varchar("accepted_by", { length: 120 }),
  acceptedAt: timestamp("accepted_at"),
  completedBy: varchar("completed_by", { length: 120 }),
  completedAt: timestamp("completed_at"),
  cancelledBy: varchar("cancelled_by", { length: 120 }),
  cancelledAt: timestamp("cancelled_at"),
  statusLogs: jsonb("status_logs").$type<OrderStatusLog[]>().default([]),
  // Vista POS integration: null = not sent (integration off when paid).
  vistaStatus: varchar("vista_status", { length: 20 }),
  vistaBookingId: varchar("vista_booking_id", { length: 80 }),
  vistaBookingNumber: varchar("vista_booking_number", { length: 80 }),
  vistaError: text("vista_error"),
  vistaAttempts: integer("vista_attempts").default(0).notNull(),
  vistaLastAttemptAt: timestamp("vista_last_attempt_at"),
  // Last time the payment safety net asked Razorpay about this unpaid checkout.
  paymentCheckedAt: timestamp("payment_checked_at"),
  // Razorpay refund: null = none, "pending" = being sent, "refunded", or "failed" (retryable).
  refundStatus: varchar("refund_status", { length: 20 }),
  razorpayRefundId: varchar("razorpay_refund_id", { length: 80 }),
  refundedAt: timestamp("refunded_at"),
  refundError: text("refund_error"),
  // Kitchen tickets printed so far, one per station (see kitchenStations.ts). Each is claimed by
  // exactly one terminal, so a ticket is printed once however many screens are open.
  kotPrints: jsonb("kot_prints").$type<KotPrints>().default({}).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("food_orders_razorpay_order_id_unique").on(table.razorpayOrderId),
  uniqueIndex("food_orders_razorpay_payment_id_unique").on(table.razorpayPaymentId),
  uniqueIndex("food_orders_checkout_key_unique").on(table.checkoutKey),
  index("food_orders_queue_idx").on(table.paymentStatus, table.status, table.id),
  // Unpaid checkouts, for the payment safety net and the clean-up of abandoned ones.
  index("food_orders_unpaid_idx").on(table.createdAt).where(sql`${table.paymentStatus} <> 'paid'`),
  index("food_orders_refund_pending_idx").on(table.updatedAt).where(sql`${table.refundStatus} = 'pending'`),
]);

/** Station key ("none" for items without a station) -> who printed that station's ticket, and when. */
export type KotPrints = Record<string, { at: string; by: string }>;

export type FoodVariant = {
  id: string;
  name: string;
  pricePaise: number | null;
};

// Where an item is made (canteen, kitchen, bar...). Each station gets its own kitchen ticket, and
// each POS screen chooses which of its printers prints which station.
export const foodStations = pgTable("food_stations", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 60 }).notNull().unique(),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const foodCategories = pgTable("food_categories", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 80 }).notNull().unique(),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const foodProducts = pgTable("food_products", {
  id: serial("id").primaryKey(),
  categoryId: integer("category_id").notNull().references(() => foodCategories.id, { onDelete: "restrict" }),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description").default("").notNull(),
  imageUrl: text("image_url").notNull(),
  tag: varchar("tag", { length: 80 }),
  stationId: integer("station_id").references(() => foodStations.id, { onDelete: "restrict" }),
  // "veg" | "nonveg" | "dessert" | "beverage" (ITEM_TYPES in foodMenu.ts).
  itemType: varchar("item_type", { length: 20 }).default("veg").notNull(),
  // The veg / non-veg symbol on the menu; null shows no symbol (a dessert not yet checked for egg).
  isVeg: boolean("is_veg").default(true),
  variants: jsonb("variants").$type<FoodVariant[]>().notNull(),
  isAvailable: boolean("is_available").default(true).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Rate-limit counters (login attempts, checkout creation). They live in the database so every
// server instance sees the same counts; in-memory counters reset on each serverless cold start.
export const requestThrottle = pgTable("request_throttle", {
  key: varchar("key", { length: 160 }).primaryKey(),
  hits: integer("hits").notNull(),
  windowStartedAt: timestamp("window_started_at").notNull(),
  blockedUntil: timestamp("blocked_until"),
});

// Small key/value store for back-office settings (e.g. the Vista POS connection).
export const appSettings = pgTable("app_settings", {
  key: varchar("key", { length: 60 }).primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const cafeUsers = pgTable("cafe_users", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  /** Hashed POS PIN. Null for an admin who only uses the back office. */
  pin: varchar("pin", { length: 255 }),
  /** "staff" (POS only) or "admin" (POS and back office). */
  role: varchar("role", { length: 20 }).default("staff").notNull(),
  /** Back-office sign-in, admins only. */
  username: varchar("username", { length: 40 }).unique(),
  passwordHash: varchar("password_hash", { length: 255 }),
  isActive: boolean("is_active").default(true).notNull(),
  lastLoginAt: timestamp("last_login_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const moviesRelations = relations(movies, ({ many }) => ({
  showtimes: many(showtimes),
}));

export const showtimesRelations = relations(showtimes, ({ one }) => ({
  movie: one(movies, { fields: [showtimes.movieId], references: [movies.id] }),
}));
