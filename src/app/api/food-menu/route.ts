import { NextResponse } from "next/server";
import { loadPublicFoodMenu } from "@/lib/foodMenuDb";
import { getOrderingStatus } from "@/lib/cafeOrdering";

export async function GET() {
  try {
    const [menu, status] = await Promise.all([loadPublicFoodMenu(), getOrderingStatus()]);
    return NextResponse.json({ ...menu, ordering: { open: status.open, message: status.message } }, {
      // Short CDN cache: the ordering switch should reach customers quickly. Checkout re-checks it
      // on the server, so a briefly stale "open" can never take a payment while closed.
      headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=60" },
    });
  } catch (error) {
    console.error("Unable to load food menu", error);
    return NextResponse.json({ error: "The cafe menu is temporarily unavailable." }, { status: 500 });
  }
}
