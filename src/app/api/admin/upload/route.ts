import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { uploadImage } from "@/lib/r2";
import { detectImageType, MAX_UPLOAD_BYTES, UPLOAD_TYPES, uploadStorage } from "@/lib/imageUpload";

// Admin image upload (posters and menu photos). Admin auth is enforced by the proxy for every
// /api/admin route.

const FORM_OVERHEAD_BYTES = 16 * 1024;
const tooLarge = () => NextResponse.json({ error: `The image is too large. The limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` }, { status: 413 });

export async function POST(request: NextRequest) {
  const storage = uploadStorage(process.env);
  if (!storage.ok) {
    console.error(`Image upload unavailable: ${storage.reason}`);
    return NextResponse.json({ error: "Image uploads are not set up on this server. Paste an image URL instead." }, { status: 503 });
  }
  // Refuse oversized uploads before reading the body.
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES + FORM_OVERHEAD_BYTES) return tooLarge();

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "No image file provided." }, { status: 400 });
  }
  const file = form.get("file");
  const folder = form.get("folder") === "menu" ? "menu" : "posters";
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "No image file provided." }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return tooLarge();

  const buffer = Buffer.from(await file.arrayBuffer());
  const mimeType = detectImageType(buffer);
  if (!mimeType) {
    return NextResponse.json({ error: "This file is not a supported image. Use JPEG, PNG, WebP, AVIF or GIF." }, { status: 415 });
  }

  const filename = `${folder === "menu" ? "menu" : "poster"}_${Date.now()}_${randomBytes(4).toString("hex")}.${UPLOAD_TYPES[mimeType]}`;
  try {
    const result = await uploadImage({ buffer, filename, mimeType, folder });
    return NextResponse.json({ url: result.url, filename, size: buffer.length, mimeType, storage: result.storage });
  } catch (error) {
    console.error("Image upload failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "The image could not be saved. Please try again." }, { status: 502 });
  }
}
