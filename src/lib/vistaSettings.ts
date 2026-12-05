import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { appSettings } from "@/lib/schema";

// Stored connection settings for the Vista POS integration. The Connect API token is kept
// encrypted (AES-256-GCM, key derived from SESSION_SECRET) and never leaves the server.

const SETTINGS_KEY = "vista";

export type VistaTestResult = { ok: boolean; message: string; at: string };

export type VistaSettings = {
  enabled: boolean;
  baseUrl: string;
  cinemaId: string;
  cinemaName: string;
  /** Only for multi-tenant Vista Connect deployments. */
  tenantId: string;
  tokenEnc: string | null;
  tokenHint: string;
  bookingEmail: string;
  /** `${productId}:${variantId}` -> Vista concession item ID */
  itemMap: Record<string, string>;
  connectedAt: string | null;
  lastTest: VistaTestResult | null;
};

/** What the admin UI may see: never the token itself. */
export type PublicVistaSettings = Omit<VistaSettings, "tokenEnc"> & { hasToken: boolean };

export const DEFAULT_VISTA_SETTINGS: VistaSettings = {
  enabled: false,
  baseUrl: "",
  cinemaId: "",
  cinemaName: "",
  tenantId: "",
  tokenEnc: null,
  tokenHint: "",
  bookingEmail: "",
  itemMap: {},
  connectedAt: null,
  lastTest: null,
};

export function vistaItemKey(productId: number, variantId: string) {
  return `${productId}:${variantId}`;
}

function encryptionKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return createHash("sha256").update(`vista-settings|${secret}`).digest();
}

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function decryptSecret(payload: string | null) {
  if (!payload) return null;
  try {
    const [version, iv, tag, data] = payload.split(".");
    if (version !== "v1") return null;
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    // Wrong/rotated SESSION_SECRET: treat as "no token" so the admin re-enters it.
    return null;
  }
}

export function tokenHint(token: string) {
  return token.length > 4 ? `••••${token.slice(-4)}` : "••••";
}

export async function getVistaSettings(): Promise<VistaSettings> {
  const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, SETTINGS_KEY)).limit(1);
  const stored = (row?.value || {}) as Partial<VistaSettings>;
  return {
    ...DEFAULT_VISTA_SETTINGS,
    ...stored,
    itemMap: stored.itemMap && typeof stored.itemMap === "object" ? stored.itemMap : {},
  };
}

export async function saveVistaSettings(next: VistaSettings) {
  const now = new Date();
  await getDb()
    .insert(appSettings)
    .values({ key: SETTINGS_KEY, value: next, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: next, updatedAt: now } });
  return next;
}

export function publicVistaSettings(settings: VistaSettings): PublicVistaSettings {
  const { tokenEnc, ...rest } = settings;
  return { ...rest, hasToken: !!tokenEnc };
}

export function isVistaReady(settings: VistaSettings) {
  return !!(settings.baseUrl && settings.cinemaId && settings.tokenEnc);
}
