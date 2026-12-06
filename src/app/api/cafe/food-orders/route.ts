import { NextRequest, NextResponse } from "next/server";
import { authenticatedCafeUser, verifyCafeSession } from "@/lib/cafeSession";
import { jsonWithEtag, listFoodOrders, parseOrderListQuery } from "@/lib/foodOrderQueue";
import { getOrderingStatus } from "@/lib/cafeOrdering";
import { scheduleStaffPollTasks } from "@/lib/staffPollTasks";

// The POS polls this every few seconds, so it skips the history-wide status counts and the
// audit timeline, and looks up the staff account in parallel with the queue.
export async function GET(request: NextRequest) {
  const token = request.cookies.get("cafe-session")?.value;
  if (!verifyCafeSession(token, process.env.SESSION_SECRET)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const query = parseOrderListQuery(request.nextUrl.searchParams);
  if (!query) return NextResponse.json({ error: "Invalid order filter." }, { status: 400 });
  try {
    const [user, result, ordering] = await Promise.all([
      authenticatedCafeUser(token),
      listFoodOrders(query, { counts: false, logs: false }),
      getOrderingStatus(),
    ]);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    scheduleStaffPollTasks();
    return jsonWithEtag(request, { ...result, ordering });
  } catch (error) {
    console.error("Unable to load food orders for POS", error);
    return NextResponse.json({ error: "Unable to load orders." }, { status: 500 });
  }
}
