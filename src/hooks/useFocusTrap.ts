"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function listFocusable(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true",
  );
}

function isDismissBackdrop(el: HTMLElement) {
  if (el.tagName !== "BUTTON" && el.getAttribute("role") !== "button") {
    return false;
  }
  const cls =
    typeof el.className === "string"
      ? el.className
      : (el.getAttribute("class") ?? "");
  return /\binset-0\b/.test(cls);
}

function isSiteHeader(el: HTMLElement) {
  return el.tagName === "HEADER";
}

function isMiniHeader(el: HTMLElement) {
  return el.hasAttribute("data-mini-messenger-header");
}

function setBackgroundInert(dialog: HTMLElement) {
  const restored: Array<{ el: HTMLElement; inert: boolean }> = [];
  const miniRoot = dialog.closest("[data-mini-messenger-root]");
  const stopAt =
    miniRoot instanceof HTMLElement ? miniRoot : document.body;
  let node: HTMLElement | null = dialog;
  while (node && node !== stopAt) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const child of parent.children) {
      if (child === node || !(child instanceof HTMLElement)) continue;
      // Click-outside dismiss sits beside the trapped panel. Inerting it
      // swallows the tap, which traps phone sheets that have no Close button.
      if (isDismissBackdrop(child)) continue;
      // Phone member/voice sheets sit under the still-visible site header.
      if (isSiteHeader(child)) continue;
      // Mini voice chat must leave Close / Minimize tappable.
      if (isMiniHeader(child)) continue;
      restored.push({ el: child, inert: child.inert });
      child.inert = true;
    }
    node = parent;
  }
  return () => {
    for (const item of restored) item.el.inert = item.inert;
  };
}

/** Keep Tab inside an open dialog, restore focus on close, and inert the page behind it. */
export function useFocusTrap(
  active: boolean,
  containerRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let restoreInert: (() => void) | undefined;
    let tries = 0;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const attach = () => {
      if (cancelled) return;
      const container = containerRef.current;
      if (!container) {
        if (tries++ < 8) requestAnimationFrame(attach);
        return;
      }
      if (!container.hasAttribute("tabindex")) container.tabIndex = -1;
      restoreInert = setBackgroundInert(container);
      const nodes = listFocusable(container);
      (nodes[0] ?? container).focus();
    };
    attach();

    function onKey(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const container = containerRef.current;
      if (!container) return;
      const list = listFocusable(container);
      if (list.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const current = document.activeElement;
      if (!container.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && current === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      cancelled = true;
      document.removeEventListener("keydown", onKey);
      restoreInert?.();
      previouslyFocused?.focus();
    };
  }, [active, containerRef]);
}
