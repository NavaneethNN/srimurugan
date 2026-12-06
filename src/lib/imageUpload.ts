// Checks for admin image uploads (posters, menu photos). Pure, so it is unit tested.

export const UPLOAD_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
} as const;

export type UploadMimeType = keyof typeof UPLOAD_TYPES;

/** Vercel rejects request bodies over 4.5 MB, so larger files could never arrive anyway. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));

/**
 * The image type from the file's first bytes, or null if it is not a supported image. The type
 * the browser declares is ignored: it comes from the file name and can be anything.
 */
export function detectImageType(bytes: Uint8Array): UploadMimeType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)) return "image/png";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 8) === "ftyp") {
    // ISO media: the major brand, then compatible brands, inside the first box.
    const boxEnd = Math.min(bytes.length, new DataView(bytes.buffer, bytes.byteOffset).getUint32(0));
    for (let offset = 8; offset + 4 <= boxEnd; offset += 4) {
      const brand = ascii(bytes, offset, offset + 4);
      if (brand === "avif" || brand === "avis") return "image/avif";
    }
  }
  return null;
}

/** Where uploads may be stored, or why they cannot be. */
export function uploadStorage(env: Partial<Record<string, string>>):
  { ok: true; storage: "r2" | "local" } | { ok: false; reason: string } {
  const r2 = Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME);
  if (r2 && !env.R2_PUBLIC_DOMAIN?.trim()) {
    return { ok: false, reason: "R2_PUBLIC_DOMAIN is not set, so uploaded images would not be publicly visible." };
  }
  if (r2) return { ok: true, storage: "r2" };
  // A server's own disk only works where it is permanent: never on Vercel or other production hosts.
  if (env.VERCEL || env.NODE_ENV === "production") {
    return { ok: false, reason: "Cloudflare R2 is not configured (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_PUBLIC_DOMAIN)." };
  }
  return { ok: true, storage: "local" };
}
