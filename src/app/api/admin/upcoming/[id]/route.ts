import { NextRequest, NextResponse } from "next/server";
import { refreshPublicPages } from "@/lib/refreshPages";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { upcomingMovies } from "@/lib/schema";
import { parseRecordId, parseUpcomingInput } from "@/lib/movieInput";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// One Coming Soon movie. Admin auth is enforced by the proxy for every /api/admin route.

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, { params }: Context) {
  const movieId = parseRecordId((await params).id);
  if (!movieId) return NextResponse.json({ error: "Invalid movie ID." }, { status: 400 });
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
    const [updated] = await getDb().update(upcomingMovies).set(input).where(eq(upcomingMovies.id, movieId)).returning();
    if (!updated) return NextResponse.json({ error: "Movie not found." }, { status: 404 });
    refreshPublicPages();
    return NextResponse.json({ movie: updated });
  } catch (error) {
    console.error("Admin upcoming update failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not save the movie. Please try again." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const movieId = parseRecordId((await params).id);
  if (!movieId) return NextResponse.json({ error: "Invalid movie ID." }, { status: 400 });
  try {
    const [deleted] = await getDb().delete(upcomingMovies).where(eq(upcomingMovies.id, movieId)).returning({ id: upcomingMovies.id });
    if (!deleted) return NextResponse.json({ error: "Movie not found." }, { status: 404 });
    refreshPublicPages();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin upcoming delete failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not delete the movie. Please try again." }, { status: 500 });
  }
}
