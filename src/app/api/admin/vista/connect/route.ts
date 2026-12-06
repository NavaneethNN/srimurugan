import { NextRequest, NextResponse } from "next/server";
import { normalizeVistaBaseUrl, testVistaConnection, VistaError } from "@/lib/vista";
import {
  decryptSecret, encryptSecret, getVistaSettings, isVistaReady, publicVistaSettings, saveVistaSettings, tokenHint,
} from "@/lib/vistaSettings";

// POST { baseUrl, cinemaId, tenantId?, token?, bookingEmail?, testOnly? }
// Tests the credentials against Vista; saves them only when the test passes.
// An empty token re-uses the saved one (so the admin never has to see it again).
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as
    | { baseUrl?: unknown; cinemaId?: unknown; tenantId?: unknown; token?: unknown; bookingEmail?: unknown; testOnly?: unknown }
    | null;
  if (!body) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const settings = await getVistaSettings();
  const cinemaId = typeof body.cinemaId === "string" ? body.cinemaId.trim() : settings.cinemaId;
  const typedToken = typeof body.token === "string" ? body.token.trim() : "";
  const token = typedToken || decryptSecret(settings.tokenEnc) || "";
  const email = typeof body.bookingEmail === "string" ? body.bookingEmail.trim() : settings.bookingEmail;
  const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : settings.tenantId;

  let baseUrl: string;
  try {
    baseUrl = normalizeVistaBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : settings.baseUrl);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid Vista address." }, { status: 400 });
  }
  if (!cinemaId || cinemaId.length > 20) return NextResponse.json({ error: "Enter the Vista Cinema ID." }, { status: 400 });
  if (!token) return NextResponse.json({ error: "Enter the Vista Connect API token." }, { status: 400 });
  // The saved token is only ever sent to the address it was saved for: a new address needs the
  // token typed again, so a changed address can never be used to collect the stored token.
  if (!typedToken && settings.baseUrl && baseUrl !== settings.baseUrl) {
    return NextResponse.json({ error: "You changed the Vista address. Enter the API token again." }, { status: 400 });
  }
  if (token.length > 512) return NextResponse.json({ error: "That API token looks too long." }, { status: 400 });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Enter a valid email or leave it blank." }, { status: 400 });
  if (tenantId.length > 80) return NextResponse.json({ error: "Tenant ID is too long." }, { status: 400 });

  const at = new Date().toISOString();
  try {
    const { cinemaName, itemCount } = await testVistaConnection({ baseUrl, token, cinemaId, tenantId: tenantId || undefined });
    const message = `Connected. Vista has ${itemCount} food & drink items for cinema ${cinemaId}.`;
    if (body.testOnly === true) {
      settings.lastTest = { ok: true, message, at };
      await saveVistaSettings(settings);
      return NextResponse.json({ ok: true, message, settings: publicVistaSettings(settings), ready: isVistaReady(settings) });
    }
    settings.baseUrl = baseUrl;
    settings.cinemaId = cinemaId;
    settings.cinemaName = cinemaName;
    settings.tenantId = tenantId;
    settings.bookingEmail = email;
    if (typedToken) {
      settings.tokenEnc = encryptSecret(typedToken);
      settings.tokenHint = tokenHint(typedToken);
    }
    settings.connectedAt = settings.connectedAt || at;
    settings.lastTest = { ok: true, message, at };
    await saveVistaSettings(settings);
    return NextResponse.json({ ok: true, message, settings: publicVistaSettings(settings), ready: true });
  } catch (error) {
    const message = error instanceof VistaError ? error.message : "Could not connect to Vista.";
    if (!(error instanceof VistaError)) console.error("Vista connect failed", error instanceof Error ? error.name : "UnknownError");
    if (body.testOnly === true && isVistaReady(settings)) {
      settings.lastTest = { ok: false, message, at };
      await saveVistaSettings(settings);
    }
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
