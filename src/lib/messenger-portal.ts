import type { CSSProperties } from "react";

const MINI_ROOT = "[data-mini-messenger-root]";

/** Keep mini-messenger overlays inside the floating panel. */
export function messengerPortalRoot(from?: Element | null): HTMLElement {
  const mini = document.querySelector(MINI_ROOT);
  if (mini instanceof HTMLElement && from && mini.contains(from)) {
    return mini;
  }
  return document.body;
}

/** `position: fixed` is relative to the transformed mini panel, not the viewport. */
export function containFixedStyle(
  style: CSSProperties,
  root: HTMLElement,
): CSSProperties {
  if (root === document.body) return style;
  const box = root.getBoundingClientRect();
  const next: CSSProperties = { ...style };
  if (typeof style.top === "number") next.top = style.top - box.top;
  if (typeof style.left === "number") next.left = style.left - box.left;
  if (typeof style.right === "number") {
    next.right = style.right - (window.innerWidth - box.right);
  }
  if (typeof style.bottom === "number") {
    next.bottom = style.bottom - (window.innerHeight - box.bottom);
  }
  return next;
}
