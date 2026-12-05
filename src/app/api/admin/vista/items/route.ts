import { NextResponse } from "next/server";
import { listVistaItems, VistaError } from "@/lib/vista";
import { decryptSecret, getVistaSettings, isVistaReady } from "@/lib/vistaSettings";

// Concession items from Vista, to help the admin link menu items to Vista item IDs.
export async function GET() {
  const settings = await getVistaSettings();
  const token = decryptSecret(settings.tokenEnc);
  if (!isVistaReady(settings) || !token) return NextResponse.json({ error: "Connect to Vista first." }, { status: 409 });
  try {
    const items = await listVistaItems({ baseUrl: settings.baseUrl, token, cinemaId: settings.cinemaId, tenantId: settings.tenantId || undefined });
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof VistaError ? error.message : "Could not load items from Vista.";
    return NextResponse.json({ error: `${message} You can still type Vista item IDs by hand.` }, { status: 502 });
  }
}
