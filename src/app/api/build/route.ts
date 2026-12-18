import { NextResponse } from "next/server";
import { BUILD } from "@/lib/build";

// The server's build and nothing else: a tab the reader left asks for it to
// learn that a deploy replaced the tab's build (components/fresh-tab.tsx).
// No database read, and no presence stamp, unlike the sync route.
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ build: BUILD }, { headers: { "Cache-Control": "no-store" } });
}
