import Link from "next/link";
import { ArrowLeftIcon } from "@/components/icons";
import { serverT } from "@/lib/i18n/server";

// The one way out of the notes full page and the annotations full page: back
// to the reader, where the page was opened from — at the document that was
// open, when the link carried it.
export async function BackToReader({ notebookId, documentId }: { notebookId: string; documentId: string | null }) {
  const t = await serverT();
  return (
    <Link
      href={`/n/${notebookId}${documentId ? `?doc=${encodeURIComponent(documentId)}` : ""}`}
      data-track="back-to-reader"
      aria-label={t("common.back")}
      data-tip={t("outline.reader")}
      className="flex items-center gap-2 rounded-full bg-sand-100 py-[7px] pr-4 pl-3 text-[13px] text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
    >
      <ArrowLeftIcon size={15} />
      {t("common.back")}
    </Link>
  );
}
