import { messengerHomePath, recallMessengerPath } from "@/lib/messenger-routes";

export const MINI_MESSENGER_STORAGE_KEY = "redsss-mini-messenger-v1";

export type MiniMessengerBounds = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type MiniMessengerPersisted = {
  open: boolean;
  minimized: boolean;
  bounds: MiniMessengerBounds;
  path: string;
};

export const MINI_DEFAULT_SIZE = { w: 440, h: 580 } as const;
export const MINI_MIN_SIZE = { w: 320, h: 400 } as const;

export function defaultMiniBounds(
  viewportW = typeof window !== "undefined" ? window.innerWidth : 1280,
  viewportH = typeof window !== "undefined" ? window.innerHeight : 800,
): MiniMessengerBounds {
  const w = Math.min(MINI_DEFAULT_SIZE.w, Math.max(MINI_MIN_SIZE.w, viewportW - 24));
  const maxH = Math.max(160, viewportH - 80);
  const minH = Math.min(MINI_MIN_SIZE.h, maxH);
  const h = Math.min(MINI_DEFAULT_SIZE.h, Math.max(minH, viewportH - 80));
  return {
    w,
    h,
    x: Math.max(12, viewportW - w - 20),
    y: Math.max(64, Math.min(96, viewportH - h - 20)),
  };
}

export function clampMiniBounds(
  bounds: MiniMessengerBounds,
  viewportW = typeof window !== "undefined" ? window.innerWidth : 1280,
  viewportH = typeof window !== "undefined" ? window.innerHeight : 800,
): MiniMessengerBounds {
  const w = Math.min(Math.max(bounds.w, MINI_MIN_SIZE.w), Math.max(MINI_MIN_SIZE.w, viewportW - 16));
  // Keep the panel under the 56px navbar and above the bottom edge.
  const maxH = Math.max(160, viewportH - 56 - 8);
  const minH = Math.min(MINI_MIN_SIZE.h, maxH);
  const h = Math.min(Math.max(bounds.h, minH), maxH);
  const x = Math.min(Math.max(bounds.x, 0), Math.max(0, viewportW - w));
  const y = Math.min(Math.max(bounds.y, 56), Math.max(56, viewportH - h - 8));
  return { x, y, w, h };
}

export function readMiniMessengerState(): MiniMessengerPersisted {
  const fallbackPath = recallMessengerPath() || messengerHomePath();
  const fallback: MiniMessengerPersisted = {
    open: false,
    minimized: false,
    bounds: defaultMiniBounds(),
    path: fallbackPath.startsWith("/messenger") ? fallbackPath : messengerHomePath(),
  };
  try {
    const raw = localStorage.getItem(MINI_MESSENGER_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MiniMessengerPersisted>;
    const bounds = clampMiniBounds({
      ...fallback.bounds,
      ...(parsed.bounds ?? {}),
    });
    const path =
      typeof parsed.path === "string" && parsed.path.startsWith("/messenger")
        ? parsed.path
        : fallback.path;
    return {
      open: Boolean(parsed.open),
      minimized: Boolean(parsed.minimized),
      bounds,
      path,
    };
  } catch {
    return fallback;
  }
}

export function writeMiniMessengerState(state: MiniMessengerPersisted) {
  try {
    localStorage.setItem(MINI_MESSENGER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}
