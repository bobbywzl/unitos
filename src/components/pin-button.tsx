"use client";

import { PinIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";

// The pin on a note and on an annotation (SPEC.md §6): one press pins, one
// more unpins. Pinned, it is filled in the Unitos orange. A viewer sees the
// pin of a pinned one and cannot press it.
export function PinButton({
  pinned,
  canEdit,
  onChange,
  track,
  size = 14,
  className = "",
}: {
  pinned: boolean;
  canEdit: boolean;
  onChange: (pinned: boolean) => void;
  /** The click's name (lib/clicks.ts): "note" or "annotation". */
  track: "note" | "annotation";
  size?: number;
  className?: string;
}) {
  const t = useT();
  if (!canEdit && !pinned) return null;
  const label = !canEdit ? t("outline.pinnedLabel") : pinned ? t("outline.unpin") : t("outline.pin");
  return (
    <button
      type="button"
      disabled={!canEdit}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!pinned);
      }}
      data-no-drag
      data-pin={pinned ? "on" : "off"}
      data-track={`${track}-${pinned ? "unpin" : "pin"}`}
      aria-pressed={pinned}
      aria-label={label}
      data-tip={label}
      className={`flex size-6 shrink-0 items-center justify-center rounded-full ${
        pinned ? "text-clay" : "text-sand-500"
      } ${canEdit ? "hover:bg-clay-100 hover:text-clay-800" : ""} ${className}`}
    >
      <PinIcon size={size} filled={pinned} />
    </button>
  );
}
