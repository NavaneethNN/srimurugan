import { NextResponse } from "next/server";
import { asc, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { upcomingMovies } from "@/lib/schema";

// Public Coming Soon list. A film drops off the day after its release date (India time), so the
// section never advertises something already released; films without a date stay listed.
export async function GET() {
  try {
    const upcoming = await getDb().select().from(upcomingMovies)
      .where(or(
        isNull(upcomingMovies.releaseDate),
        sql`${upcomingMovies.releaseDate}::date >= (now() at time zone 'Asia/Kolkata')::date`,
      ))
      .orderBy(asc(upcomingMovies.releaseDate), asc(upcomingMovies.id));
    return NextResponse.json({ upcoming }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
  } catch (error) {
    console.error("Unable to load upcoming movies", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Unable to load upcoming movies." }, { status: 500 });
  }
}
