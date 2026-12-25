"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  Camera,
  Headphones,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  PhoneOff,
  X,
} from "lucide-react";
import { useMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import {
  clampMiniBounds,
  MINI_MIN_SIZE,
  type MiniMessengerBounds,
} from "@/components/messenger/mini/miniMessengerStorage";
import { useOptionalVoiceSession } from "@/components/messenger/voice/voiceSessionContext";
import { useOptionalCallSession } from "@/components/messenger/voice/callSessionContext";
import { HoverTip } from "@/components/ui/HoverTip";

type ResizeEdge =
  | "n"
  | "s"
  | "e"
  | "w"
  | "ne"
  | "nw"
  | "se"
  | "sw";

type FloatingMessengerPanelProps = {
  title: string;
  children: ReactNode;
};

export function FloatingMessengerPanel({
  title,
  children,
}: FloatingMessengerPanelProps) {
  const mini = useMiniMessenger();
  const voice = useOptionalVoiceSession();
  const call = useOptionalCallSession();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origin: MiniMessengerBounds;
    edge: ResizeEdge | "move" | null;
  } | null>(null);
  const setBoundsRef = useRef(mini.setBounds);
  setBoundsRef.current = mini.setBounds;
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px), (max-height: 480px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const inVoice = !!voice?.connection;
  const inCall = !!call?.connection;
  const connected = inVoice || inCall;

  const onPointerMove = useCallback(
    (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const o = drag.origin;
      let next: MiniMessengerBounds = { ...o };

      if (drag.edge === "move") {
        next = { ...o, x: o.x + dx, y: o.y + dy };
      } else if (drag.edge) {
        const edge = drag.edge;
        if (edge.includes("e")) next.w = o.w + dx;
        if (edge.includes("s")) next.h = o.h + dy;
        if (edge.includes("w")) {
          next.w = o.w - dx;
          next.x = o.x + dx;
        }
        if (edge.includes("n")) {
          next.h = o.h - dy;
          next.y = o.y + dy;
        }
        if (next.w < MINI_MIN_SIZE.w) {
          if (edge.includes("w")) next.x = o.x + o.w - MINI_MIN_SIZE.w;
          next.w = MINI_MIN_SIZE.w;
        }
        if (next.h < MINI_MIN_SIZE.h) {
          if (edge.includes("n")) next.y = o.y + o.h - MINI_MIN_SIZE.h;
          next.h = MINI_MIN_SIZE.h;
        }
      }
      setBoundsRef.current(clampMiniBounds(next));
    },
    [],
  );

  const endDrag = useCallback((event: PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", endDrag);
    window.removeEventListener("pointercancel", endDrag);
    window.removeEventListener("lostpointercapture", endDrag);
  }, [onPointerMove]);

  // Panel can unmount/minimize mid-drag — drop window listeners.
  useEffect(() => {
    return () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      window.removeEventListener("lostpointercapture", endDrag);
    };
  }, [onPointerMove, endDrag]);

  function beginDrag(
    event: ReactPointerEvent,
    edge: ResizeEdge | "move",
  ) {
    if (isMobile) return;
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...mini.bounds },
      edge,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("lostpointercapture", endDrag);
  }

  if (!mini.open) return null;

  const style = isMobile
    ? {
        left: 0,
        right: 0,
        top: 56,
        bottom: 0,
        width: "100%",
        height: "auto",
      }
    : {
        left: mini.bounds.x,
        top: mini.bounds.y,
        width: mini.bounds.w,
        height: mini.bounds.h,
      };

  const muted = inCall ? !!call?.muted : !!voice?.muted;
  const deafened = inCall ? !!call?.deafened : !!voice?.deafened;
  const cameraOn = inCall ? !!call?.cameraOn : !!voice?.cameraOn;
  const screenSharing = inCall
    ? !!call?.screenSharing
    : !!voice?.screenSharing;

  return (
    <>
      {mini.minimized ? (
        <button
          type="button"
          onClick={() => mini.setMinimized(false)}
          className="fixed z-[85] flex max-w-[min(90vw,20rem)] items-center gap-2 rounded-full border border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-3 py-2 text-left shadow-2xl shadow-black/50"
          style={{
            bottom: "max(1rem, env(safe-area-inset-bottom))",
            right: "max(1rem, env(safe-area-inset-right))",
          }}
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              connected ? "bg-[var(--ms-connected,#23a559)]" : "bg-[#4e5058]"
            }`}
          />
          <span className="min-w-0 truncate text-xs font-semibold text-white">
            {title}
          </span>
          <span className="text-[10px] text-[var(--ms-text-muted)]">Restore</span>
        </button>
      ) : null}
    <div
      ref={panelRef}
      data-mini-messenger-root=""
      role="dialog"
      aria-label="Messenger"
      aria-hidden={mini.minimized}
      hidden={mini.minimized}
      className={`fixed z-[85] flex-col overflow-hidden rounded-xl border border-[var(--ms-border)] bg-[var(--ms-chat)] shadow-2xl shadow-black/60 ${
        mini.minimized ? "hidden" : "flex"
      }`}
      style={{ ...style, transform: "translateZ(0)" }}
    >
      {!isMobile ? (
        <>
          <ResizeHandle edge="n" onPointerDown={beginDrag} />
          <ResizeHandle edge="s" onPointerDown={beginDrag} />
          <ResizeHandle edge="e" onPointerDown={beginDrag} />
          <ResizeHandle edge="w" onPointerDown={beginDrag} />
          <ResizeHandle edge="ne" onPointerDown={beginDrag} />
          <ResizeHandle edge="nw" onPointerDown={beginDrag} />
          <ResizeHandle edge="se" onPointerDown={beginDrag} />
          <ResizeHandle edge="sw" onPointerDown={beginDrag} />
        </>
      ) : null}

      <div
        data-mini-messenger-header=""
        className={`flex shrink-0 items-center gap-2 border-b border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-2.5 py-2 ${
          isMobile ? "" : "cursor-grab active:cursor-grabbing"
        }`}
        onPointerDown={(event) => beginDrag(event, "move")}
      >
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            connected ? "bg-[var(--ms-connected,#23a559)]" : "bg-[#4e5058]"
          }`}
          aria-hidden
        />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
          {title}
        </p>
        <HoverTip label="Minimize">
          <button
            type="button"
            className="rounded-md p-1.5 text-[var(--ms-text-muted)] hover:bg-white/10 hover:text-white"
            aria-label="Minimize"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => mini.setMinimized(true)}
          >
            <Minimize2 className="h-4 w-4" strokeWidth={2} />
          </button>
        </HoverTip>
        <HoverTip label="Close">
          <button
            type="button"
            className="rounded-md p-1.5 text-[var(--ms-text-muted)] hover:bg-white/10 hover:text-white"
            aria-label="Close"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => mini.closePanel()}
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </HoverTip>
      </div>

      {connected ? (
        <div
          data-mini-messenger-controls=""
          className="flex shrink-0 items-center gap-1 border-b border-[var(--ms-border)] bg-[var(--ms-elevated,#2b2d31)] px-2 py-1.5"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span className="mr-1 min-w-0 flex-1 truncate text-[11px] text-[var(--ms-text-muted)]">
            {inCall
              ? `Call · ${call?.connection?.label ?? "Direct"}`
              : `Voice · ${voice?.connection?.channelName ?? "Channel"}`}
          </span>
          <IconBtn
            label={muted ? "Unmute" : "Mute"}
            danger={muted}
            onClick={() =>
              inCall ? call?.toggleMute() : voice?.toggleMute()
            }
          >
            {muted ? (
              <MicOff className="h-3.5 w-3.5" strokeWidth={2} />
            ) : (
              <Mic className="h-3.5 w-3.5" strokeWidth={2} />
            )}
          </IconBtn>
          <IconBtn
            label={deafened ? "Undeafen" : "Deafen"}
            danger={deafened}
            onClick={() =>
              inCall ? call?.toggleDeafen() : voice?.toggleDeafen()
            }
          >
            <Headphones className="h-3.5 w-3.5" strokeWidth={2} />
          </IconBtn>
          <IconBtn
            label={cameraOn ? "Camera off" : "Camera on"}
            active={cameraOn}
            onClick={() =>
              void (inCall ? call?.toggleCamera() : voice?.toggleCamera())
            }
          >
            <Camera className="h-3.5 w-3.5" strokeWidth={2} />
          </IconBtn>
          <IconBtn
            label={screenSharing ? "Stop sharing" : "Share screen"}
            active={screenSharing}
            onClick={() =>
              void (inCall
                ? call?.toggleScreenShare()
                : voice?.toggleScreenShare())
            }
          >
            <MonitorUp className="h-3.5 w-3.5" strokeWidth={2} />
          </IconBtn>
          <IconBtn
            label="Disconnect"
            danger
            onClick={() =>
              void (inCall ? call?.leaveCall() : voice?.leaveVoice())
            }
          >
            <PhoneOff className="h-3.5 w-3.5" strokeWidth={2} />
          </IconBtn>
        </div>
      ) : null}

      <div className="messenger-shell--mini relative min-h-0 flex-1 overflow-hidden">
        {children}
      </div>
    </div>
    </>
  );
}

function IconBtn({
  label,
  onClick,
  children,
  danger,
  active,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  danger?: boolean;
  active?: boolean;
}) {
  return (
    <HoverTip label={label} delayMs={40}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={`rounded-md p-1.5 transition-colors ${
          danger
            ? "text-[#ed4245] hover:bg-[#ed4245]/15"
            : active
              ? "bg-accent-muted text-accent"
              : "text-[var(--ms-text-muted)] hover:bg-white/10 hover:text-white"
        }`}
      >
        {children}
      </button>
    </HoverTip>
  );
}

function ResizeHandle({
  edge,
  onPointerDown,
}: {
  edge: ResizeEdge;
  onPointerDown: (
    event: ReactPointerEvent,
    edge: ResizeEdge | "move",
  ) => void;
}) {
  const cursor =
    edge === "n" || edge === "s"
      ? "ns-resize"
      : edge === "e" || edge === "w"
        ? "ew-resize"
        : edge === "ne" || edge === "sw"
          ? "nesw-resize"
          : "nwse-resize";
  const pos: Record<string, string> = {
    n: "left-2 right-2 top-0 h-1.5",
    s: "left-2 right-2 bottom-0 h-1.5",
    e: "top-2 bottom-2 right-0 w-1.5",
    w: "top-2 bottom-2 left-0 w-1.5",
    ne: "right-0 top-0 h-3 w-3",
    nw: "left-0 top-0 h-3 w-3",
    se: "right-0 bottom-0 h-3 w-3",
    sw: "left-0 bottom-0 h-3 w-3",
  };
  return (
    <div
      role="presentation"
      className={`absolute z-20 ${pos[edge]}`}
      style={{ cursor }}
      onPointerDown={(event) => onPointerDown(event, edge)}
    />
  );
}
