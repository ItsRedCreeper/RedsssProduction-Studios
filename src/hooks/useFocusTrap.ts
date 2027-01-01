"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type TrapController = {
  id: number;
  activate: () => void;
  deactivate: () => void;
};

const trapStack: TrapController[] = [];
let trapSeq = 0;

function isUnfocusable(el: HTMLElement) {
  if (el.closest("[hidden], [aria-hidden='true']")) return true;
  let node: HTMLElement | null = el;
  while (node) {
    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return true;
    node = node.parentElement;
  }
  if (el.getClientRects().length === 0) {
    return window.getComputedStyle(el).position !== "fixed";
  }
  return false;
}

function listFocusable(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true" &&
      !isDismissBackdrop(el) &&
      !isUnfocusable(el),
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
  return el.hasAttribute("data-site-header");
}

function isMiniHeader(el: HTMLElement) {
  return el.hasAttribute("data-mini-messenger-header");
}

function isMiniControls(el: HTMLElement) {
  return el.hasAttribute("data-mini-messenger-controls");
}

function classNameOf(el: HTMLElement) {
  return typeof el.className === "string"
    ? el.className
    : (el.getAttribute("class") ?? "");
}

function overlayCover(dialog: HTMLElement) {
  let cover = dialog;
  let node: HTMLElement | null = dialog;
  while (node && node !== document.body) {
    if (/\binset-0\b/.test(classNameOf(node))) cover = node;
    node = node.parentElement;
  }
  return cover;
}

function overlaySitsBelowHeader(dialog: HTMLElement, header: HTMLElement) {
  const headerBox = header.getBoundingClientRect();
  const dialogBox = overlayCover(dialog).getBoundingClientRect();
  return dialogBox.top >= headerBox.bottom - 1;
}

function isHiddenTree(el: HTMLElement) {
  return !!el.closest("[hidden], [aria-hidden='true']");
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
      if (isSiteHeader(child) && overlaySitsBelowHeader(dialog, child)) continue;
      // Mini voice chat must leave Close / Minimize tappable.
      if (isMiniHeader(child)) continue;
      // Mini voice/call controls stay tappable while a mini overlay is open.
      if (isMiniControls(child)) continue;
      restored.push({ el: child, inert: child.inert });
      child.inert = true;
    }
    node = parent;
  }
  return () => {
    for (const item of restored) item.el.inert = item.inert;
  };
}

function isTopTrap(id: number) {
  return trapStack[trapStack.length - 1]?.id === id;
}

function hiddenWatchRoot(container: HTMLElement | null) {
  if (!container) return null;
  const miniRoot = container.closest("[data-mini-messenger-root]");
  return miniRoot instanceof HTMLElement ? miniRoot : container;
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
    let attached = false;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const id = ++trapSeq;

    const deactivate = () => {
      restoreInert?.();
      restoreInert = undefined;
    };

    const attach = () => {
      if (cancelled || !isTopTrap(id)) return;
      const container = containerRef.current;
      if (!container) {
        if (tries++ < 8) requestAnimationFrame(attach);
        return;
      }
      if (isHiddenTree(container)) {
        deactivate();
        if (container.contains(document.activeElement)) {
          (document.activeElement as HTMLElement).blur();
        }
        return;
      }
      if (!container.hasAttribute("tabindex")) container.tabIndex = -1;
      if (!restoreInert) restoreInert = setBackgroundInert(container);
      if (!attached) {
        const nodes = listFocusable(container);
        (nodes[0] ?? container).focus();
        attached = true;
      }
    };

    const controller: TrapController = {
      id,
      activate: attach,
      deactivate,
    };
    const previous = trapStack[trapStack.length - 1];
    previous?.deactivate();
    trapStack.push(controller);
    attach();

    const observer = new MutationObserver(() => {
      if (cancelled || !isTopTrap(id)) return;
      attach();
    });
    let watchTries = 0;
    const watch = () => {
      const root = hiddenWatchRoot(containerRef.current);
      if (!root) {
        if (watchTries++ < 8) requestAnimationFrame(watch);
        return;
      }
      observer.observe(root, {
        attributes: true,
        attributeFilter: ["hidden", "aria-hidden"],
      });
    };
    watch();

    function onKey(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      if (!isTopTrap(id)) return;
      const container = containerRef.current;
      if (!container || isHiddenTree(container)) return;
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
      observer.disconnect();
      document.removeEventListener("keydown", onKey);
      deactivate();
      const index = trapStack.lastIndexOf(controller);
      if (index >= 0) trapStack.splice(index, 1);
      trapStack[trapStack.length - 1]?.activate();
      previouslyFocused?.focus();
    };
  }, [active, containerRef]);
}
