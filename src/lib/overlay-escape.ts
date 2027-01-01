/**
 * LIFO Escape handling so stacked overlays (notifications → modal → lightbox)
 * close one layer at a time instead of racing multiple window listeners.
 */

type EscapeHandler = () => void;
type EscapeEntry = {
  handler: EscapeHandler;
  miniRoot: HTMLElement | null;
};

const stack: EscapeEntry[] = [];
let listening = false;

function miniRootFromNode(node: Element | null | undefined): HTMLElement | null {
  if (!node) return null;
  const root = node.closest("[data-mini-messenger-root]");
  return root instanceof HTMLElement ? root : null;
}

function miniRootFromActive(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof Element ? miniRootFromNode(active) : null;
}

function entryIsPaused(entry: EscapeEntry) {
  const root = entry.miniRoot;
  if (!root || !root.isConnected) return false;
  return root.hasAttribute("hidden") || root.getAttribute("aria-hidden") === "true";
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const entry = stack[index];
    if (!entry || entryIsPaused(entry)) continue;
    event.preventDefault();
    event.stopImmediatePropagation();
    entry.handler();
    return;
  }
}

function ensureListener() {
  if (listening) return;
  listening = true;
  window.addEventListener("keydown", onKeyDown, true);
}

/** Phone channel/member sheets and the site menu must not stack. */
export const CLOSE_SITE_NAV_EVENT = "redsss-close-site-nav";
export const CLOSE_PHONE_SHEET_EVENT = "redsss-close-phone-sheet";

/** Register a close handler while an overlay is open. Returns unregister. */
export function pushOverlayEscape(
  handler: EscapeHandler,
  miniRoot?: HTMLElement | null,
) {
  ensureListener();
  const entry: EscapeEntry = {
    handler,
    miniRoot:
      miniRoot === undefined ? miniRootFromActive() : miniRootFromNode(miniRoot) ?? miniRoot,
  };
  stack.push(entry);
  return () => {
    const index = stack.lastIndexOf(entry);
    if (index >= 0) stack.splice(index, 1);
  };
}
