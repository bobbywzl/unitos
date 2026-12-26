"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { fileTypeLabel } from "@/lib/assistant/attachments";
import { imageUrl, uploadImage } from "@/lib/images";
import { useT } from "@/components/lang-provider";
import { LoadingDots } from "@/components/thinking";

// One attachment of an assistant message as a tile (SPEC.md §7): an image
// draws itself; a file with a preview (a PDF's first page, a video's first
// frame) draws the preview with its type on it; any other file draws its
// name and its type. A click on a picture opens it large. The same tile in
// the composer, in the thread, in the queue, and on the history page.
export type TileAttachment =
  | { kind: "image"; name: string; url: string }
  | { kind: "file"; name: string; preview?: string }
  | { kind: "pending"; name: string };

export function AttachmentTile({
  attachment,
  onRemove,
  small = false,
}: {
  attachment: TileAttachment;
  // The composer's tile: ✕ takes the attachment off the message.
  onRemove?: () => void;
  // The queue's tile.
  small?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const picture =
    attachment.kind === "image"
      ? attachment.url
      : attachment.kind === "file" && attachment.preview
        ? imageUrl(attachment.preview)
        : null;
  const type = attachment.kind === "image" ? null : fileTypeLabel(attachment.name);
  const box = `relative block shrink-0 overflow-hidden rounded-xl border border-line bg-card text-left ${
    small ? "size-16" : "size-22"
  }`;
  const badge = type && (
    <span className="absolute bottom-1.5 left-1.5 rounded-md border border-line bg-card px-1.5 py-px text-[11px] font-semibold tracking-wide text-sand-700">
      {type}
    </span>
  );
  return (
    <span className="group/tile relative inline-block" data-attachment-tile={attachment.kind}>
      {picture ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-track="assistant-attachment-open"
          aria-label={attachment.name}
          data-tip={attachment.name}
          className={`${box} cursor-zoom-in`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a stored image, its own size */}
          <img
            src={picture}
            alt={attachment.name}
            className={`size-full object-cover ${attachment.kind === "file" ? "object-top" : ""}`}
          />
          {badge}
        </button>
      ) : (
        <span className={box} data-tip={attachment.name}>
          <span
            className={`block px-2 pt-2 font-medium break-words text-ink ${
              small ? "line-clamp-2 text-[10px] leading-tight" : "line-clamp-3 text-[13px] leading-snug"
            }`}
          >
            {attachment.name}
          </span>
          {attachment.kind === "pending" ? (
            <span className="absolute bottom-2 left-2">
              <LoadingDots label={t("assistant.reading", { name: attachment.name })} />
            </span>
          ) : (
            badge
          )}
        </span>
      )}
      {onRemove && attachment.kind !== "pending" && (
        <button
          type="button"
          onClick={onRemove}
          data-track="assistant-attachment-remove"
          aria-label={t("assistant.removeAttachment", { name: attachment.name })}
          className="absolute -top-1.5 -left-1.5 flex size-5 items-center justify-center rounded-full border border-line bg-card text-[11px] text-sand-700 shadow-soft hover:text-ink md:opacity-0 md:group-hover/tile:opacity-100 md:focus-visible:opacity-100"
        >
          ✕
        </button>
      )}
      {open && picture && <Large src={picture} name={attachment.name} onClose={() => setOpen(false)} />}
    </span>
  );
}

// The picture large, over the window. A click anywhere or Escape closes it.
function Large({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  const t = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onClick={onClose}
      data-attachment-large
      className="fixed inset-0 z-[2000] flex cursor-zoom-out items-center justify-center bg-black/70 p-6"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a stored image, its own size */}
      <img src={src} alt={name} className="max-h-full max-w-full rounded-lg bg-white object-contain shadow-soft" />
      <button
        type="button"
        onClick={onClose}
        aria-label={t("common.close")}
        className="absolute top-4 right-4 flex size-9 items-center justify-center rounded-full bg-card text-ink shadow-soft"
      >
        ✕
      </button>
    </div>,
    document.body,
  );
}

/** A video's first frame, stored as an image: the id its tile draws, or null
    when the browser cannot draw the file (an audio file, a format it does
    not play). Never throws: the attachment sends without a preview. */
export async function storeVideoFrame(file: File): Promise<string | null> {
  if (!file.type.startsWith("video/")) return null;
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    const wait = (event: string) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout")), 8000);
        video.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
        video.addEventListener("error", () => (clearTimeout(timer), reject(new Error("error"))), { once: true });
      });
    await wait("loadeddata");
    // A little in: many videos open on a black frame.
    video.currentTime = Math.min(1, (video.duration || 0) / 2);
    await wait("seeked");
    if (!video.videoWidth) return null;
    const scale = Math.min(1, 900 / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (!blob) return null;
    return (await uploadImage(new File([blob], "frame.jpg", { type: "image/jpeg" }))).id;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
