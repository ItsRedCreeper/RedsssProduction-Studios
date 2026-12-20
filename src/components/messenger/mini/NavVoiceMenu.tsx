"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import {
  Camera,
  Headphones,
  MessagesSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
} from "lucide-react";
import { useOptionalVoiceSession } from "@/components/messenger/voice/voiceSessionContext";
import { useOptionalCallSession } from "@/components/messenger/voice/callSessionContext";

type NavVoiceMenuProps = {
  open: boolean;
  onClose: () => void;
  onOpenMessenger: () => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
};

export function NavVoiceMenu({
  open,
  onClose,
  onOpenMessenger,
  anchorRef,
}: NavVoiceMenuProps) {
  const voice = useOptionalVoiceSession();
  const call = useOptionalCallSession();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const inCall = !!call?.connection;
  const inVoice = !!voice?.connection;
  const connected = inCall || inVoice;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, anchorRef]);

  if (!open || !connected) return null;

  const muted = inCall ? !!call?.muted : !!voice?.muted;
  const deafened = inCall ? !!call?.deafened : !!voice?.deafened;
  const cameraOn = inCall ? !!call?.cameraOn : !!voice?.cameraOn;
  const screenSharing = inCall
    ? !!call?.screenSharing
    : !!voice?.screenSharing;

  const label = inCall
    ? call?.connection?.label?.trim()
      ? call.connection.isGroup
        ? `Group call · ${call.connection.label}`
        : `DM Call · ${call.connection.label}`
      : call?.connection?.isGroup
        ? "Group call"
        : "Direct Call"
    : voice?.connection
      ? `${voice.connection.channelName}${
          voice.connection.serverName
            ? ` · ${voice.connection.serverName}`
            : ""
        }`
      : "Voice";

  function run(action: () => void) {
    action();
    onClose();
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Voice controls"
      className="absolute right-0 top-full z-[90] mt-1.5 w-[min(18rem,calc(100vw-1.5rem))] overflow-hidden rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[#111214] py-1 shadow-2xl shadow-black/50"
    >
      <div className="border-b border-white/[0.06] px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]">
          {inCall ? "In call" : "Voice connected"}
        </p>
        <p className="mt-0.5 truncate text-sm font-semibold text-white">
          {label}
        </p>
      </div>

      <MenuRow
        icon={
          muted ? (
            <MicOff className="h-4 w-4" strokeWidth={2} />
          ) : (
            <Mic className="h-4 w-4" strokeWidth={2} />
          )
        }
        label={muted ? "Unmute" : "Mute"}
        danger={muted}
        onClick={() =>
          run(() => (inCall ? call?.toggleMute() : voice?.toggleMute()))
        }
      />
      <MenuRow
        icon={<Headphones className="h-4 w-4" strokeWidth={2} />}
        label={deafened ? "Undeafen" : "Deafen"}
        danger={deafened}
        onClick={() =>
          run(() => (inCall ? call?.toggleDeafen() : voice?.toggleDeafen()))
        }
      />
      <MenuRow
        icon={<Camera className="h-4 w-4" strokeWidth={2} />}
        label={cameraOn ? "Turn camera off" : "Turn camera on"}
        active={cameraOn}
        onClick={() =>
          run(() =>
            void (inCall ? call?.toggleCamera() : voice?.toggleCamera()),
          )
        }
      />
      <MenuRow
        icon={<MonitorUp className="h-4 w-4" strokeWidth={2} />}
        label={screenSharing ? "Stop screen share" : "Share screen"}
        active={screenSharing}
        onClick={() =>
          run(() =>
            void (inCall
              ? call?.toggleScreenShare()
              : voice?.toggleScreenShare()),
          )
        }
      />
      <MenuRow
        icon={<PhoneOff className="h-4 w-4" strokeWidth={2} />}
        label="Disconnect"
        danger
        onClick={() =>
          run(() =>
            void (inCall ? call?.leaveCall() : voice?.leaveVoice()),
          )
        }
      />

      <div className="my-1 border-t border-white/[0.06]" />
      <MenuRow
        icon={<MessagesSquare className="h-4 w-4" strokeWidth={1.75} />}
        label="Open Messenger"
        onClick={() => {
          onClose();
          onOpenMessenger();
        }}
      />
    </div>
  );
}

function MenuRow({
  icon,
  label,
  onClick,
  danger,
  active,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-white/5 ${
        danger
          ? "text-[#ed4245]"
          : active
            ? "text-accent"
            : "text-[#dbdee1]"
      }`}
    >
      <span className="shrink-0 opacity-90">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
    </button>
  );
}
