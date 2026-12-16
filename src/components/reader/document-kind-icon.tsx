import type { DocumentKind } from "@/lib/document-order";

// The icon at the left of a document's row in the document list (SPEC.md §6):
// one per kind, what the document was made from. A tile in the kind's own
// color with the kind's sign in white, so a kind is told by its color before
// its shape. The colors are the same in light and dark: white reads on each.
const COLORS: Record<DocumentKind, string> = {
  pdf: "#d9463d",
  page: "#2f7fd6",
  word: "#3f5fc4",
  markdown: "#5b6b7a",
  slides: "#e08a1e",
  sheets: "#2f9a5b",
  media: "#8a55d6",
  handwritten: "#1f9a9a",
  blank: "#c67139",
  generated: "#c2408f",
  text: "#8a8172",
};

// The signs, line icons on the 24×24 grid.
const PATHS: Record<DocumentKind, React.ReactNode> = {
  // A page with a folded corner.
  pdf: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z" />
      <path d="M14 3v6h6" />
    </>
  ),
  // A globe: a web page.
  page: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
    </>
  ),
  // A page with lines of text.
  word: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z" />
      <path d="M14 3v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h5" />
    </>
  ),
  // A hash: Markdown's heading sign.
  markdown: (
    <>
      <path d="M9.5 4 7.5 20" />
      <path d="m16.5 4-2 16" />
      <path d="M4.5 9h16" />
      <path d="M3.5 15h16" />
    </>
  ),
  // A screen on a stand.
  slides: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M12 16v4" />
      <path d="M8 20h8" />
    </>
  ),
  // A grid of cells.
  sheets: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M3 10h18" />
      <path d="M10 10v10" />
    </>
  ),
  // A play button in a frame.
  media: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="m10 9 5 3-5 3Z" />
    </>
  ),
  // A line drawn by hand.
  handwritten: <path d="M3 16c2.5-8 5-9 6-4s2.5 6 4.5 0 3.5-3 4 0 1.5 3 3.5 1" />,
  // A pencil: a page written in Unitos.
  blank: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.500a2.120 2.120 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  // The assistant's sparkle: Stitch wrote it.
  generated: (
    <path d="M12 3l1.9 5.800a2 2 0 0 0 1.3 1.300L21 12l-5.8 1.900a2 2 0 0 0-1.3 1.300L12 21l-1.9-5.800a2 2 0 0 0-1.3-1.300L3 12l5.8-1.900a2 2 0 0 0 1.3-1.300Z" />
  ),
  // Lines of text.
  text: (
    <>
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h10" />
    </>
  ),
};

export function DocumentKindIcon({ kind, size = 18, className }: { kind: DocumentKind; size?: number; className?: string }) {
  return (
    <svg
      aria-hidden
      data-kind-icon={kind}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
    >
      <rect width="24" height="24" rx="6.5" fill={COLORS[kind]} />
      {/* The sign at 58% of the tile, centered. */}
      <g
        transform="translate(5.04 5.04) scale(0.58)"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {PATHS[kind]}
      </g>
    </svg>
  );
}
