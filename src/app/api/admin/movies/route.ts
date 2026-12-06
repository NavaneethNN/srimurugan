import { NextRequest, NextResponse } from "next/server";
import { refreshPublicPages } from "@/lib/refreshPages";
import { asc, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { movies, showtimes } from "@/lib/schema";
import { parseMovieInput } from "@/lib/movieInput";
import { readJsonBody, RequestTooLargeError } from "@/lib/requestBody";

// Now Showing movies. Admin auth is enforced by the proxy for every /api/admin route.

export async function GET() {
  try {
    const allMovies = await getDb().query.movies.findMany({
      orderBy: asc(movies.createdAt),
      with: { showtimes: { orderBy: asc(showtimes.time) } },
    });
    return NextResponse.json({ movies: allMovies }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Admin movie list failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not load movies." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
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
    const { showtimes: times, ...movie } = input;
    // Reserve the id first, so the movie and its showtimes are written in one transaction.
    const { rows } = await db.execute<{ id: number }>(sql`select nextval(pg_get_serial_sequence('movies', 'id'))::int as id`);
    const id = Number(rows[0].id);
    const insertMovie = db.insert(movies).values({ id, ...movie }).returning();
    const [created] = times.length
      ? (await db.batch([insertMovie, db.insert(showtimes).values(times.map((show) => ({ movieId: id, ...show })))]))[0]
      : await insertMovie;
    refreshPublicPages();
    return NextResponse.json({ movie: created }, { status: 201 });
  } catch (error) {
    console.error("Admin movie create failed", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Could not save the movie. Please try again." }, { status: 500 });
  }
}
