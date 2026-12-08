// Download's one choice (SPEC.md §15): with the document's annotations and
// notes, or the document alone. Kept per browser; on until the reader turns
// it off. The header's Download menu shows it, and File > Download in the
// page editor follows it.
const KEY = "unitos-download-notes";

export function downloadWithNotes(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setDownloadWithNotes(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // For this download only.
  }
}

/** The part a file made in the browser ends with: the document's annotations
    and the project's notes on it, as the server writes them; "" when there
    are none, or the read fails (the document still downloads). */
export async function notesPart(documentId: string, notebookId: string, as: "md" | "txt" | "html"): Promise<string> {
  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/export?format=notes&as=${as}&notes=${encodeURIComponent(notebookId)}`);
    if (!res.ok) return "";
    return ((await res.json()) as { part?: string }).part ?? "";
  } catch {
    return "";
  }
}
