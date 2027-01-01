"use client";

import { useEffect, useRef, type RefObject } from "react";
import { pushOverlayEscape } from "@/lib/overlay-escape";

type EscapeAnchor = HTMLElement | null | RefObject<HTMLElement | null>;

function resolveAnchor(anchor: EscapeAnchor | undefined) {
  if (!anchor) return anchor ?? undefined;
  if (typeof anchor === "object" && "current" in anchor) {
    return anchor.current ?? undefined;
  }
  return anchor;
}

/** Close `onClose` on Escape while `open`, respecting the overlay Escape stack. */
export function useEscapeToClose(
  open: boolean,
  onClose: () => void,
  anchor?: EscapeAnchor,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  useEffect(() => {
    if (!open) return;
    return pushOverlayEscape(
      () => onCloseRef.current(),
      resolveAnchor(anchorRef.current),
    );
  }, [open]);
}
