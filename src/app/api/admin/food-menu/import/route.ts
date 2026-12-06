import { NextRequest, NextResponse } from "next/server";
import { importMenuSheet, MenuSheetError } from "@/lib/menuImportDb";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Replace the menu with an item export from the cinema POS (CSV).
// POST { csv, keepDetails?, apply: false } – preview: what would be deleted and created.
// POST { csv, keepDetails?, apply: true }  – do it, in one transaction.

const MAX_BODY_BYTES = 512 * 1024;

export async function POST(request: NextRequest) {
  let body: { csv?: unknown; keepDetails?: unknown; apply?: unknown } | null;
  try {
    body = (await readJsonBody(request, MAX_BODY_BYTES)) as typeof body;
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "The file is too large (512 KB maximum)." }, { status: 413 });
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (typeof body?.csv !== "string" || typeof body.apply !== "boolean" ||
      (body.keepDetails !== undefined && typeof body.keepDetails !== "boolean")) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  try {
    const plan = await importMenuSheet(body.csv, { keepDetails: body.keepDetails !== false, apply: body.apply });
    return NextResponse.json({ plan, applied: body.apply }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof MenuSheetError) {
      return NextResponse.json({ error: "The file has problems. Nothing was changed.", problems: error.problems }, { status: 400 });
    }
    console.error("Menu import failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "The menu could not be replaced. Nothing was changed." }, { status: 500 });
  }
}
