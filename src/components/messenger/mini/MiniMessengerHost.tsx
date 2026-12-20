"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef } from "react";
import { useMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import { FloatingMessengerPanel } from "@/components/messenger/mini/FloatingMessengerPanel";
import { useOptionalVoiceSession } from "@/components/messenger/voice/voiceSessionContext";
import { useOptionalCallSession } from "@/components/messenger/voice/callSessionContext";
import { MESSENGER_ME } from "@/lib/messenger-routes";

const MessengerShell = dynamic(
  () =>
    import("@/components/messenger/MessengerShell").then((m) => ({
      default: m.MessengerShell,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center bg-[var(--ms-chat)] text-sm text-[var(--ms-text-muted)]">
        Loading messenger…
      </div>
    ),
  },
);

function titleFromPath(path: string): string {
  const [pathname] = path.split("?");
  const parts = (pathname ?? "").split("/").filter(Boolean);
  if (parts[0] !== "messenger") return "Messenger";
  if (parts[1] === "discover") return "Discover";
  if (parts[1] === "channels") {
    const serverId = parts[2] ? decodeURIComponent(parts[2]) : null;
    const channelId = parts[3] ? decodeURIComponent(parts[3]) : null;
    if (serverId === MESSENGER_ME) {
      return channelId ? "Direct Messages" : "Home";
    }
    if (serverId && channelId) return "Channel";
    if (serverId) return "Server";
  }
  return "Messenger";
}

/**
 * Site-wide floating messenger. Mount once in the app shell.
 * Skips rendering on /messenger routes (provider sets open=false / allowed=false).
 */
export function MiniMessengerHost() {
  const mini = useMiniMessenger();
  const voice = useOptionalVoiceSession();
  const call = useOptionalCallSession();
  const wasOnMessenger = useRef(!mini.allowed);

  // Leaving full messenger during a call or voice session should keep the
  // stage available. An explicit close on the host page stays closed.
  useEffect(() => {
    const leftMessenger = wasOnMessenger.current && mini.allowed;
    wasOnMessenger.current = !mini.allowed;
    if (!leftMessenger) return;
    if (call?.connection || call?.outgoing || call?.incoming || voice?.connection) {
      mini.openPanel();
    }
  }, [mini, call?.connection, call?.outgoing, call?.incoming, voice?.connection]);

  const title = useMemo(() => {
    if (call?.connection) {
      return call.connection.label || "Call";
    }
    if (voice?.connection) {
      return `${voice.connection.channelName} · ${voice.connection.serverName}`;
    }
    return titleFromPath(mini.path);
  }, [mini.path, voice?.connection, call?.connection]);

  const shellReady = mini.allowed && mini.open && !mini.minimized && !!voice;
  const setShellMounted = mini.setShellMounted;
  useEffect(() => {
    setShellMounted(shellReady);
    return () => setShellMounted(false);
  }, [setShellMounted, shellReady]);

  if (!mini.allowed || !mini.open) return null;

  // Voice stack may still be loading on first open outside /messenger.
  if (!voice) {
    return (
      <FloatingMessengerPanel title="Messenger">
        <div className="flex h-full items-center justify-center bg-[var(--ms-chat)] px-4 text-center text-sm text-[var(--ms-text-muted)]">
          Starting voice services…
        </div>
      </FloatingMessengerPanel>
    );
  }

  return (
    <FloatingMessengerPanel title={title}>
      <MessengerShell
        variant="mini"
        controlledPath={mini.path}
        onPathChange={mini.setPath}
      />
    </FloatingMessengerPanel>
  );
}
