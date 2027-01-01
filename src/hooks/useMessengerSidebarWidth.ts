"use client";

import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";

const STORAGE_KEY = "redsss-messenger-sidebar-width";
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 240;
const SERVER_RAIL = 64;
const MIN_CHAT = 280;

function clampPreferred(width: number) {
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width)));
}

function viewportSidebarMax(reservedRight = 0) {
  if (typeof window === "undefined") return SIDEBAR_MAX;
  return Math.max(
    SIDEBAR_MIN,
    Math.min(
      SIDEBAR_MAX,
      window.innerWidth - SERVER_RAIL - MIN_CHAT - Math.max(0, reservedRight),
    ),
  );
}

export function useMessengerSidebarWidth(reservedRight = 0) {
  const [preferred, setPreferred] = useState(SIDEBAR_DEFAULT);
  const [viewportMax, setViewportMax] = useState(SIDEBAR_MAX);
  const [ready, setReady] = useState(false);
  const width = Math.min(preferred, viewportMax);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? Number(raw) : SIDEBAR_DEFAULT;
      setPreferred(Number.isFinite(parsed) ? clampPreferred(parsed) : SIDEBAR_DEFAULT);
    } catch {
      setPreferred(SIDEBAR_DEFAULT);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    function onResize() {
      setViewportMax(viewportSidebarMax(reservedRight));
    }
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [reservedRight]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORAGE_KEY, String(preferred));
    } catch {
      /* ignore */
    }
  }, [preferred, ready]);

  const beginResize = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = Math.min(preferred, viewportSidebarMax(reservedRight));
    handle.setPointerCapture(event.pointerId);
    document.body.style.cursor = "ew-resize";
    document.body.style.userSelect = "none";

    function onMove(moveEvent: PointerEvent) {
      const next = clampPreferred(startWidth + (moveEvent.clientX - startX));
      setPreferred(Math.min(next, viewportSidebarMax(reservedRight)));
    }

    function onUp(upEvent: PointerEvent) {
      handle.releasePointerCapture(upEvent.pointerId);
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  }, [preferred, reservedRight]);

  return { width, beginResize };
}
