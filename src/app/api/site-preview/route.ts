import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { serverT } from "@/lib/i18n/server";
import { sitePreview } from "@/lib/site-preview";

export const maxDuration = 15;

// The site preview (SPEC.md §6): what the page at `url` says about itself,
// for the card a hover on a web link shows. A signed-in account only.
// Nothing is stored. `preview` is null when the page cannot be read: the
// card then shows the link's own text and its host.
export async function GET(req: Request) {
  const t = await serverT();
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  const url = new URL(req.url).searchParams.get("url") ?? "";
  if (!/^https?:\/\//i.test(url) || url.length > 2000) return NextResponse.json({ preview: null }, { status: 400 });
  const preview = await sitePreview(url);
  return NextResponse.json(
    { preview },
    { headers: { "Cache-Control": preview ? "private, max-age=86400" : "private, max-age=600" } },
  );
}
