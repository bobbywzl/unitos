import { headers } from "next/headers";
import { ADD_ID_HEADER, ADD_STOPPED, isAddId } from "@/lib/add-cancel";
import { db } from "@/lib/db";
import { DuplicateDocumentError } from "@/lib/documents/duplicate-answer";
import { serverT } from "@/lib/i18n/server";
import { IngestFailure } from "@/lib/parse/ingest-error";
import { ndjsonHeartbeat, ndjsonWriter } from "@/lib/ndjson";
import type { OnIngestProgress } from "@/lib/parse/ingest";

// Once validation passes, ingest is real work worth showing progress for (parse, save).
// The HTTP status is committed to 200 the moment this stream opens, so failures from here
// on are reported in-band as a final {error} line instead of a status code — same tradeoff
// the /api/derive text stream already makes. The terminal line is the run's result:
// {id, title, deduped} for ingest, {review} for the upload assistant's review.
// A repeat add learned of inside the stream (a Drive download) ends on
// {error, duplicate}, the 409's body (lib/documents/duplicates.ts).
// A heartbeat keeps the connection alive while a model pass reasons in
// silence (lib/ndjson.ts).
/** The reader pressed Stop on this add (SPEC.md §15). */
class AddStopped extends Error {}

// How often a running add reads whether the reader stopped it.
const STOP_POLL_MS = 1500;

// Stop on a running add (SPEC.md §15): the request carries the add's id
// (lib/add-cancel.ts), and the stream reads AddCancel for it every moment.
// Once the row is there, the next stage ends the add, with no document
// made: only before the first save stage, since a save stage is followed by
// the document's rows, and an add that has saved runs to its end and
// answers with the document, which the browser then deletes.
export function progressResponse<T extends Record<string, unknown>>(
  run: (onProgress: OnIngestProgress) => Promise<T>,
) {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = ndjsonWriter(controller);
      const stopHeartbeat = ndjsonHeartbeat(controller);
      const addId = await headers()
        .then((h) => h.get(ADD_ID_HEADER))
        .catch(() => null);
      let stopped = false;
      let saving = false;
      const poll = isAddId(addId)
        ? setInterval(() => {
            void db.addCancel
              .findUnique({ where: { id: addId }, select: { id: true } })
              .then((row) => {
                if (row) stopped = true;
              })
              .catch(() => {});
          }, STOP_POLL_MS)
        : null;
      try {
        const result = await run((stage, detail) => {
          if (stopped && !saving) throw new AddStopped();
          if (stage === "save") saving = true;
          send({ stage, detail });
        });
        send(result);
      } catch (err) {
        const t = await serverT();
        if (stopped && !saving) send({ error: t("common.stop"), code: ADD_STOPPED });
        else if (err instanceof DuplicateDocumentError) send({ error: err.message, duplicate: { documents: err.documents } });
        else if (err instanceof IngestFailure) send({ error: err.message, ...(err.code ? { code: err.code } : {}) });
        else send({ error: err instanceof Error ? err.message : t("common.requestFailed") });
      } finally {
        if (poll) clearInterval(poll);
        stopHeartbeat();
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
}
