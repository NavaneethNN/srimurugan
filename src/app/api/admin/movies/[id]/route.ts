import { NextRequest, NextResponse } from "next/server";
import { refreshPublicPages } from "@/lib/refreshPages";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { movies, showtimes } from "@/lib/schema";
import { parseMovieInput, parseRecordId } from "@/lib/movieInput";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// One Now Showing movie. Admin auth is enforced by the proxy for every /api/admin route.

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, { params }: Context) {
  const movieId = parseRecordId((await params).id);
  if (!movieId) return NextResponse.json({ error: "Invalid movie ID." }, { status: 400 });
  let body: unknown;
  try {
    body = await readJsonBody(request, 32_768);
  } catch (error) {
    if (error instanceof RequestTooLargeError) return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    throw error;
  }
  const input = parseMovieInput(body);
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });

  try {
    const db = getDb();
    const [existing] = await db.select({ id: movies.id }).from(movies).where(eq(movies.id, movieId)).limit(1);
    if (!existing) return NextResponse.json({ error: "Movie not found." }, { status: 404 });

    const { showtimes: times, ...movie } = input;
    // The movie and its full set of showtimes change together, in one transaction.
    const update = db.update(movies).set({ ...movie, updatedAt: new Date() }).where(eq(movies.id, movieId)).returning();
    const clear = db.delete(showtimes).where(eq(showtimes.movieId, movieId));
    const [[updated]] = times.length
      ? await db.batch([update, clear, db.insert(showtimes).values(times.map((show) => ({ movieId, ...show })))])
      : await db.batch([update, clear]);
    refreshPublicPages();
    return NextResponse.json({ movie: updated });
  } catch (error) {
    console.error("Admin movie update failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not save the movie. Please try again." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const movieId = parseRecordId((await params).id);
  if (!movieId) return NextResponse.json({ error: "Invalid movie ID." }, { status: 400 });
  try {
    // Showtimes go with it (ON DELETE CASCADE).
    const [deleted] = await getDb().delete(movies).where(eq(movies.id, movieId)).returning({ id: movies.id });
    if (!deleted) return NextResponse.json({ error: "Movie not found." }, { status: 404 });
    refreshPublicPages();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin movie delete failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not delete the movie. Please try again." }, { status: 500 });
  }
}
