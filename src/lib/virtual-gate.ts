import { AI_ROUTE } from "@/lib/offline/ai-routes";

// Which calls of a virtual account (lib/virtual.ts) the middleware asks the
// allowance route about before it lets them through. No server imports: the
// middleware runs at the edge.
//
// "ai": a call that needs a model. "add": a call that adds a document (the
// parse runs models whose cost is recorded with no account). Reads, and the
// routes that only keep a conversation, are never asked about: nothing the
// account wrote is refused.

const KEEPS_ONLY = /^\/api\/assistant\/(kept|conversation(\/pin|\/title)?)$/;
const MORE_AI = /^\/api\/(grammar|speech(\/clean)?|documents\/[^/]+\/(suggest|contents))$/;
const ADD = /^\/api\/(documents|uploads\/complete|drive\/import)$/;

export function virtualGate(pathname: string, method: string): "ai" | "add" | null {
  if (method !== "POST") return null;
  if (ADD.test(pathname)) return "add";
  if (KEEPS_ONLY.test(pathname)) return null;
  return AI_ROUTE.test(pathname) || MORE_AI.test(pathname) ? "ai" : null;
}
