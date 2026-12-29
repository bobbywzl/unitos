import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { virtualAllowance } from "@/lib/virtual";

// The middleware asks here before a virtual account's call that needs a
// model (kind=ai) or adds a document (kind=add) goes through
// (src/middleware.ts, virtualLimit; lib/virtual.ts has the limits). An add
// is counted as it is allowed. No session answers false.
export async function GET(req: Request) {
  const kind = new URL(req.url).searchParams.get("kind") === "add" ? "add" : "ai";
  const user = await currentUser();
  return NextResponse.json({ allowed: user ? await virtualAllowance(user, kind) : false });
}
