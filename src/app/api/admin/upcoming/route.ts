import { NextRequest, NextResponse } from "next/server";
import { refreshPublicPages } from "@/lib/refreshPages";
import { asc } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { upcomingMovies } from "@/lib/schema";
import { parseUpcomingInput } from "@/lib/movieInput";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Coming Soon movies. Admin auth is enforced by the proxy for every /api/admin route.

export async function GET() {
  try {
    const upcoming = await getDb().query.upcomingMovies.findMany({ orderBy: asc(upcomingMovies.releaseDate) });
    return NextResponse.json({ upcoming }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Admin upcoming list failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not load upcoming movies." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await readJsonBody(request, 16_384);
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const input = parseUpcomingInput(body);
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
  try {
    const [movie] = await getDb().insert(upcomingMovies).values(input).returning();
    refreshPublicPages();
    return NextResponse.json({ movie }, { status: 201 });
  } catch (error) {
    console.error("Admin upcoming create failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not save the movie. Please try again." }, { status: 500 });
  }
}
