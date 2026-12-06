import { NextRequest, NextResponse } from "next/server";
import { jsonWithEtag, listFoodOrders, parseOrderListQuery } from "@/lib/foodOrderQueue";
import { getOrderingStatus } from "@/lib/cafeOrdering";
import { scheduleStaffPollTasks } from "@/lib/staffPollTasks";

export async function GET(request: NextRequest) {
  const query = parseOrderListQuery(request.nextUrl.searchParams);
  if (!query) return NextResponse.json({ error: "Invalid order filter." }, { status: 400 });
  try {
    const [result, ordering] = await Promise.all([
      listFoodOrders(query, { counts: true, logs: true }),
      getOrderingStatus(),
    ]);
    scheduleStaffPollTasks();
    return jsonWithEtag(request, { ...result, ordering });
  } catch (error) {
    console.error("Unable to load food orders", error);
    return NextResponse.json({ error: "Unable to load orders." }, { status: 500 });
  }
}
