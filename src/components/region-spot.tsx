"use client";

import { useState } from "react";
import { useT } from "@/components/lang-provider";

/** The highlighted part of an image or a page, as a picture (lib/spot.ts):
    what an annotation or a note with a region is about. A press jumps to the
    region where there is one to jump to. Nothing draws when the picture
    cannot be made (the image is gone). */
export function RegionSpot({
  src,
  onJump,
  small = false,
  className = "",
}: {
  src: string;
  onJump?: () => void;
  // The picture on a collapsed row: low.
  small?: boolean;
  className?: string;
}) {
  const t = useT();
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const picture = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setGone(true)}
      className={`block ${small ? "max-h-16" : "max-h-44"} max-w-full rounded-lg border border-line bg-white object-contain`}
    />
  );
  if (!onJump) return <div className={className} data-region-spot>{picture}</div>;
  return (
    <button
      type="button"
      data-region-spot
      data-no-drag
      data-track="region-spot-jump"
      data-tip={t("outline.quoteJump")}
      aria-label={t("outline.quoteJump")}
      onClick={(e) => {
        e.stopPropagation();
        onJump();
      }}
      className={`block max-w-full text-left ${className}`}
    >
      {picture}
    </button>
  );
}
