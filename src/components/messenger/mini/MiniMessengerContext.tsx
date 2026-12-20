"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  clampMiniBounds,
  defaultMiniBounds,
  readMiniMessengerState,
  writeMiniMessengerState,
  type MiniMessengerBounds,
} from "@/components/messenger/mini/miniMessengerStorage";
import {
  messengerHomePath,
  recallMessengerPath,
  rememberMessengerPath,
} from "@/lib/messenger-routes";

type MiniMessengerContextValue = {
  /** True when the floating panel may show (not on /messenger routes). */
  allowed: boolean;
  open: boolean;
  minimized: boolean;
  bounds: MiniMessengerBounds;
  path: string;
  /** True only while MiniMessengerHost has actually rendered MessengerShell. */
  shellMounted: boolean;
  setShellMounted: (value: boolean) => void;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  setMinimized: (value: boolean) => void;
  setBounds: (bounds: MiniMessengerBounds) => void;
  setPath: (path: string, mode?: "push" | "replace") => void;
};

const MiniMessengerContext = createContext<MiniMessengerContextValue | null>(
  null,
);

function isMessengerRoute(pathname: string | null) {
  return !!pathname && (pathname === "/messenger" || pathname.startsWith("/messenger/"));
}

export function MiniMessengerProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const allowed = !isMessengerRoute(pathname);

  const [hydrated, setHydrated] = useState(false);
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [bounds, setBoundsState] = useState<MiniMessengerBounds>(() =>
    defaultMiniBounds(),
  );
  const [path, setPathState] = useState(messengerHomePath());
  const [shellMounted, setShellMounted] = useState(false);

  useEffect(() => {
    const saved = readMiniMessengerState();
    setOpen(saved.open);
    setMinimized(saved.minimized);
    setBoundsState(saved.bounds);
    setPathState(saved.path);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeMiniMessengerState({ open, minimized, bounds, path });
  }, [hydrated, open, minimized, bounds, path]);

  // Leaving /messenger: keep last page path for the floating panel.
  useEffect(() => {
    if (isMessengerRoute(pathname) && pathname) {
      const isPreview = searchParams.get("preview") === "1";
      if (!isPreview) {
        const query = searchParams.toString();
        rememberMessengerPath(query ? `${pathname}?${query}` : pathname);
        // Bare /messenger is only an entry hop. Keep the last real channel so
        // opening mini before the replace finishes does not land on Home.
        if (pathname === "/messenger" || pathname === "/messenger/") {
          const recalled = recallMessengerPath();
          if (recalled) setPathState(recalled);
        } else {
          setPathState(query ? `${pathname}?${query}` : pathname);
        }
      }
      // Full messenger owns the experience — hide floating shell to avoid
      // double realtime subscriptions.
      setOpen(false);
    }
  }, [pathname, searchParams]);

  useEffect(() => {
    function onResize() {
      setBoundsState((prev) => clampMiniBounds(prev));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const openPanel = useCallback(() => {
    if (!allowed) return;
    setOpen(true);
    setMinimized(false);
  }, [allowed]);

  const closePanel = useCallback(() => {
    setOpen(false);
    setMinimized(false);
  }, []);

  const togglePanel = useCallback(() => {
    if (!allowed) return;
    setOpen((prev) => {
      if (prev) {
        setMinimized(false);
        return false;
      }
      setMinimized(false);
      return true;
    });
  }, [allowed]);

  const setBounds = useCallback((next: MiniMessengerBounds) => {
    setBoundsState(clampMiniBounds(next));
  }, []);

  const setPath = useCallback((next: string, _mode: "push" | "replace" = "push") => {
    const normalized =
      next.startsWith("/messenger") ? next : messengerHomePath();
    setPathState(normalized);
    const [base, query] = normalized.split("?");
    if (query && new URLSearchParams(query).get("preview") === "1") return;
    rememberMessengerPath(normalized);
  }, []);

  const value = useMemo<MiniMessengerContextValue>(
    () => ({
      allowed,
      open: allowed && open,
      minimized,
      bounds,
      path,
      shellMounted,
      setShellMounted,
      openPanel,
      closePanel,
      togglePanel,
      setMinimized,
      setBounds,
      setPath,
    }),
    [
      allowed,
      open,
      minimized,
      bounds,
      path,
      shellMounted,
      openPanel,
      closePanel,
      togglePanel,
      setBounds,
      setPath,
    ],
  );

  return (
    <MiniMessengerContext.Provider value={value}>
      {children}
    </MiniMessengerContext.Provider>
  );
}

export function useMiniMessenger() {
  const value = useContext(MiniMessengerContext);
  if (!value) {
    throw new Error("useMiniMessenger must be used within MiniMessengerProvider");
  }
  return value;
}

export function useOptionalMiniMessenger() {
  return useContext(MiniMessengerContext);
}
