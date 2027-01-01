"use client";

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { pushOverlayEscape } from "@/lib/overlay-escape";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";

type ResizableSidebarProps = {
  width: number;
  onResizeStart: (event: PointerEvent<HTMLElement>) => void;
  children: ReactNode;
  className?: string;
  /** Which side of the main content this panel sits on (resize handle faces inward). */
  side?: "left" | "right";
  minWidth?: number;
  maxWidth?: number;
  label?: string;
  /** Phone sheet. Desktop sidebar stays hidden below `sm`. */
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  /** Keep the phone sheet inside the parent instead of the viewport. */
  contained?: boolean;
};

export function ResizableSidebar({
  width,
  onResizeStart,
  children,
  className = "",
  side = "left",
  minWidth = 180,
  maxWidth = 420,
  label = "Resize sidebar",
  mobileOpen = false,
  onMobileClose,
  contained = false,
}: ResizableSidebarProps) {
  const handleSide = side === "left" ? "right" : "left";
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const onMobileCloseRef = useRef(onMobileClose);
  onMobileCloseRef.current = onMobileClose;
  const [phoneSheet, setPhoneSheet] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 639px)").matches,
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const sync = () => setPhoneSheet(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const mini = useOptionalMiniMessenger();
  const trapPhoneSheet =
    mobileOpen && phoneSheet && !!onMobileClose && !mini?.minimized;
  useFocusTrap(trapPhoneSheet, sheetRef);

  useEffect(() => {
    if (!trapPhoneSheet) return;
    const miniRoot =
      sheetRef.current?.closest("[data-mini-messenger-root]") ?? null;
    return pushOverlayEscape(
      () => {
        onMobileCloseRef.current?.();
      },
      miniRoot instanceof HTMLElement ? miniRoot : null,
    );
  }, [trapPhoneSheet]);

  return (
    <>
      <div
        className={`relative hidden h-full shrink-0 sm:block ${className}`}
        style={{ width }}
      >
        <div className="flex h-full w-full flex-col overflow-hidden border-r border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)]">
          {children}
        </div>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={label}
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          aria-valuenow={width}
          onPointerDown={onResizeStart}
          className={`group absolute inset-y-0 z-30 w-2 cursor-ew-resize touch-none ${
            handleSide === "right" ? "-right-1" : "-left-1"
          }`}
        >
          <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-accent group-active:bg-accent" />
        </div>
      </div>
      {mobileOpen ? (
        <div
          className={`${
            contained
              ? "absolute inset-0"
              : "fixed inset-x-0 bottom-0 top-14"
          } z-40 sm:hidden`}
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/65 backdrop-blur-[2px]"
            aria-label="Close channel list"
            onClick={onMobileClose}
          />
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label="Channel list"
            className="absolute bottom-0 left-0 top-0 flex w-[min(100%,19rem)] flex-col overflow-hidden rounded-r-2xl border-r border-white/[0.06] bg-[var(--ms-sidebar,#2b2d31)] shadow-2xl shadow-black/60"
          >
            <div className="pointer-events-none absolute inset-y-0 right-0 w-px bg-gradient-to-b from-accent/50 via-transparent to-transparent" />
            {children}
          </div>
        </div>
      ) : null}
    </>
  );
}
