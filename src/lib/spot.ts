// The highlighted part of an image or a page, as a picture: the address the
// spot route serves for a source with a region (SPEC.md §16, §30). Null for
// a source with no region, a video's (its region is on a frame), and a
// source whose document is gone.
export function spotOf(source: {
  id: string;
  documentId: string | null;
  region: unknown;
  startTime: number | null;
}): string | undefined {
  if (source.region == null || source.startTime !== null || !source.documentId) return undefined;
  return `/api/documents/${source.documentId}/spot/${source.id}`;
}
