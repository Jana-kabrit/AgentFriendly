import { getAgentContext, withAgentFriendly } from "@agent-friendly/next";
import { NextResponse } from "next/server";

import { agentFriendly } from "../../../agent-friendly";
import { searchProducts } from "../../../products";

/** `withAgentFriendly` makes `getAgentContext()` available in a route handler. */
export const GET = withAgentFriendly((request) => {
  const query = request.nextUrl.searchParams.get("query") ?? "";
  return NextResponse.json({
    products: searchProducts(query),
    requestedBy: getAgentContext()?.tier,
  });
}, agentFriendly);
