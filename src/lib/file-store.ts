import { AwsClient } from "aws4fetch";

// The file store (SPEC.md §11): a bucket on any S3-compatible service
// (Cloudflare R2, Supabase Storage, AWS S3) that holds the bytes of large
// files, so they stay out of Postgres, where a gigabyte costs many times
// more. Set, a new recording's bytes go to the bucket as one object; unset,
// or when the bucket refuses, they go to Postgres as before, so an upload
// never fails for the store. The addresses are path-style
// (endpoint/bucket/key), which all three services answer.
//
// STORAGE_ENDPOINT: the service's S3 address, with no bucket in it.
// STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY.
// STORAGE_REGION: "auto" when unset (R2's region).

type Store = { client: AwsClient; base: string };

let cached: Store | null | undefined;

function store(): Store | null {
  if (cached !== undefined) return cached;
  const endpoint = process.env.STORAGE_ENDPOINT;
  const bucket = process.env.STORAGE_BUCKET;
  const accessKeyId = process.env.STORAGE_ACCESS_KEY_ID;
  const secretAccessKey = process.env.STORAGE_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return (cached = null);
  cached = {
    client: new AwsClient({
      accessKeyId,
      secretAccessKey,
      service: "s3",
      region: process.env.STORAGE_REGION || "auto",
      // Two more tries on a busy answer, then the caller falls back to Postgres.
      retries: 2,
    }),
    base: `${endpoint.replace(/\/+$/, "")}/${bucket}`,
  };
  return cached;
}

/** The file store is set: new large files go to the bucket. */
export function fileStoreOn(): boolean {
  return store() !== null;
}

function objectUrl(s: Store, key: string, query = ""): string {
  return `${s.base}/${key.split("/").map(encodeURIComponent).join("/")}${query}`;
}

async function refused(res: Response, what: string): Promise<Error> {
  const body = await res.text().catch(() => "");
  return new Error(`File store: ${what} answered ${res.status} ${body.slice(0, 200)}`);
}

const xmlValue = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1] ?? null;

// A part of a multipart upload is 5 MB at least, but the last; every part
// here is one size, which R2 asks for.
export const MIN_PART_BYTES = 5 * 1024 * 1024;

/** Write one object from parts the caller yields in order. Every part but
    the last must be the same size, MIN_PART_BYTES at least. One part is a
    plain put. Throws when the store refuses; nothing is left half-written
    under the key. */
export async function putObjectParts(
  key: string,
  contentType: string,
  parts: AsyncIterable<Uint8Array>,
): Promise<void> {
  const s = store();
  if (!s) throw new Error("File store: not set");
  const iterator = parts[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done) throw new Error("File store: no bytes to write");
  const second = await iterator.next();
  if (second.done) {
    const res = await s.client.fetch(objectUrl(s, key), {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: Buffer.from(first.value),
    });
    if (!res.ok) throw await refused(res, "put");
    return;
  }
  const created = await s.client.fetch(objectUrl(s, key, "?uploads="), {
    method: "POST",
    headers: { "Content-Type": contentType },
  });
  if (!created.ok) throw await refused(created, "start of upload");
  const uploadId = xmlValue(await created.text(), "UploadId");
  if (!uploadId) throw new Error("File store: the upload has no id");
  const id = encodeURIComponent(uploadId);
  try {
    const etags: string[] = [];
    const send = async (body: Uint8Array) => {
      const res = await s.client.fetch(objectUrl(s, key, `?partNumber=${etags.length + 1}&uploadId=${id}`), {
        method: "PUT",
        body: Buffer.from(body),
      });
      if (!res.ok) throw await refused(res, `part ${etags.length + 1}`);
      const etag = res.headers.get("etag");
      if (!etag) throw new Error("File store: a part has no ETag");
      etags.push(etag);
    };
    await send(first.value);
    await send(second.value);
    for (;;) {
      const next = await iterator.next();
      if (next.done) break;
      await send(next.value);
    }
    const done = await s.client.fetch(objectUrl(s, key, `?uploadId=${id}`), {
      method: "POST",
      headers: { "Content-Type": "application/xml" },
      body: `<CompleteMultipartUpload>${etags
        .map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${etag}</ETag></Part>`)
        .join("")}</CompleteMultipartUpload>`,
    });
    const answer = await done.text();
    // S3 can answer 200 with an error in the body.
    if (!done.ok || /<Error>/.test(answer)) {
      throw new Error(`File store: end of upload answered ${done.status} ${answer.slice(0, 200)}`);
    }
  } catch (err) {
    await s.client.fetch(objectUrl(s, key, `?uploadId=${id}`), { method: "DELETE" }).catch(() => {});
    throw err;
  }
}

/** The object's size in bytes, or null when the store has no such object. */
export async function objectSize(key: string): Promise<number | null> {
  const s = store();
  if (!s) throw new Error("File store: not set");
  const res = await s.client.fetch(objectUrl(s, key), { method: "HEAD" });
  if (res.status === 404) return null;
  if (!res.ok) throw await refused(res, "head");
  const length = res.headers.get("content-length");
  return length === null ? null : Number(length);
}

/** Bytes [start, end] (inclusive) of an object, as the store streams them. */
export async function getObjectRange(key: string, start: number, end: number): Promise<ReadableStream<Uint8Array>> {
  const s = store();
  if (!s) throw new Error("File store: not set");
  const res = await s.client.fetch(objectUrl(s, key), { headers: { Range: `bytes=${start}-${end}` } });
  if (!res.ok || !res.body) throw await refused(res, "read");
  return res.body;
}

/** An object whole, in memory. */
export async function getObject(key: string): Promise<Uint8Array<ArrayBuffer>> {
  const s = store();
  if (!s) throw new Error("File store: not set");
  const res = await s.client.fetch(objectUrl(s, key));
  if (!res.ok) throw await refused(res, "read");
  return new Uint8Array(await res.arrayBuffer());
}

/** Remove an object. Gone already is not an error. */
export async function deleteObject(key: string): Promise<void> {
  const s = store();
  if (!s) throw new Error("File store: not set");
  const res = await s.client.fetch(objectUrl(s, key), { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw await refused(res, "delete");
}
