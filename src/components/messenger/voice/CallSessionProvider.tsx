"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { useAudioDevices } from "@/hooks/useAudioDevices";
import { useVoiceConnectionQuality } from "@/hooks/useVoiceConnectionQuality";
import { useMediaQualityPrefs } from "@/hooks/useMediaQualityPrefs";
import { useOptionalVoiceSession } from "@/components/messenger/voice/voiceSessionContext";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useIgnoredUsers } from "@/hooks/useIgnoredUsers";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import { useInboundIgnoredUsers } from "@/hooks/useInboundIgnoredUsers";
import type { VoiceConnectionQuality } from "@/hooks/useVoiceConnectionQuality";
import { loadIsBlockedBy } from "@/lib/blocking";
import { registerLeaveDmCall } from "@/lib/dm-call-leave";
import { messengerDmPath } from "@/lib/messenger-routes";
import { closeVoiceMenu } from "@/components/messenger/voice/voiceMenuStore";
import { encodeMissedCallMessage } from "@/lib/missed-call";
import {
  playSound,
  startSoundLoop,
  stopSoundLoop,
} from "@/lib/ui-sounds";
import {
  fetchLiveKitToken,
  LiveKitMediaSession,
} from "@/lib/livekit/LiveKitMediaSession";
import { callRoomName } from "@/lib/livekit/rooms";
import { disconnectLiveKitRoom } from "@/lib/livekit/LiveKitMediaSession";
import type {
  CameraQualityId,
  ScreenQualityId,
} from "@/lib/livekit/mediaQualityPrefs";
import {
  CallSessionContext,
  type CallConnection,
  type CallRemoteMedia,
  type CallSessionContextValue,
  type IncomingCall,
  type OpenCallInfo,
  type OutgoingRing,
} from "@/components/messenger/voice/callSessionContext";

export type { CallConnection, OpenCallInfo };
export {
  useCallSession,
  useOptionalCallSession,
} from "@/components/messenger/voice/callSessionContext";

/** Discord-style: ~30s ring, then missed-call notice. Decline ends earlier with no chat message. */
const RING_TIMEOUT_MS = 30_000;
const CALL_SEAT_FRESH_MS = 50_000;
const CALL_LIVE_SEAT_FRESH_MS = 90_000;
/** Keep a local decline sticky through resends and recover for the callee timeout window. */
const DECLINED_RING_TTL_MS = 45_000 + 8_000;

async function reclaimGhostCall(conversationId: string) {
  try {
    await fetch("/api/livekit/reclaim-call-ghost", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId }),
    });
  } catch {
    /* Best-effort: stale cleanup still runs on the next Start/Join. */
  }
}

function callSeatIsFresh(
  row:
    | { updated_at?: string | null; joined_at?: string | null }
    | null
    | undefined,
  maxAgeMs = CALL_SEAT_FRESH_MS,
) {
  const stamped = Date.parse(row?.updated_at || row?.joined_at || "");
  return !Number.isNaN(stamped) && stamped >= Date.now() - maxAgeMs;
}

type RemoteMedia = CallRemoteMedia;

type CtrlPayload =
  | {
      kind: "invite";
      from: string;
      fromUsername: string;
      conversationId: string;
      withVideo: boolean;
      label: string;
    }
  | { kind: "decline"; from: string; conversationId: string }
  | { kind: "cancel"; from: string; conversationId: string }
  | { kind: "end"; from: string; conversationId: string }
  | { kind: "left"; from: string; conversationId: string }
  | {
      kind: "joined";
      from: string;
      conversationId: string;
      peerUserIds: string[];
    };

async function broadcastOnTopic(topic: string, payload: CtrlPayload) {
  const supabase = createClient();
  // Inbox SELECT is owner-only, so the caller cannot join the peer topic.
  // HTTP send writes without subscribing and does not expose the inbox.
  const topicMatch = (ch: { topic: string }) =>
    ch.topic === topic ||
    ch.topic === `realtime:${topic}` ||
    ch.topic.endsWith(`:${topic}`);
  const existing = supabase.getChannels().find(topicMatch);
  const channel =
    existing ??
    supabase.channel(topic, {
      config: { private: true, broadcast: { self: false } },
    });
  const created = !existing;
  try {
    const sent = await channel.httpSend("ctrl", payload);
    if (sent.success) return;
  } catch {
    /* Retry HTTP once before touching a live subscription. */
  }
  try {
    const retried = await channel.httpSend("ctrl", payload);
    if (retried.success) return;
  } catch {
    /* Fall through to a subscribed send only for a channel we created. */
  }
  if (!created) {
    await channel.send({ type: "broadcast", event: "ctrl", payload });
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error("Call signal timed out"));
    }, 4000);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        window.clearTimeout(timer);
        resolve();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        window.clearTimeout(timer);
        reject(new Error("Call signal failed"));
      }
    });
  });
  await channel.send({ type: "broadcast", event: "ctrl", payload });
  void supabase.removeChannel(channel);
}

const CALL_TAB_KEY = "redsss-call-tab";

function callTabId() {
  try {
    const existing = sessionStorage.getItem(CALL_TAB_KEY);
    if (existing) return existing;
    const next =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `tab-${Date.now().toString(36)}`;
    sessionStorage.setItem(CALL_TAB_KEY, next);
    return next;
  } catch {
    return "tab";
  }
}

function callLockKey(userId: string) {
  return `redsss-call-live:${userId}`;
}

function writeCallLock(userId: string, conversationId: string | null) {
  try {
    if (!conversationId) {
      const raw = localStorage.getItem(callLockKey(userId));
      const parsed = raw ? (JSON.parse(raw) as { tabId?: string }) : null;
      if (!parsed || parsed.tabId === callTabId()) {
        localStorage.removeItem(callLockKey(userId));
      }
      return;
    }
    localStorage.setItem(
      callLockKey(userId),
      JSON.stringify({
        tabId: callTabId(),
        conversationId,
        at: Date.now(),
      }),
    );
  } catch {
    /* ignore */
  }
}

function otherTabHoldsCall(userId: string) {
  try {
    const raw = localStorage.getItem(callLockKey(userId));
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { tabId?: string; at?: number };
    if (!parsed?.tabId || parsed.tabId === callTabId()) return false;
    return typeof parsed.at === "number" && Date.now() - parsed.at < 20_000;
  } catch {
    return false;
  }
}

async function broadcastCtrl(conversationId: string, payload: CtrlPayload) {
  await broadcastOnTopic(`call-ctrl:${conversationId}`, payload);
}

async function broadcastInbox(userId: string, payload: CtrlPayload) {
  await broadcastOnTopic(`call-inbox:${userId}`, payload);
}

type RingtoneHandle = {
  stop: () => void;
};

export function CallSessionProvider({ children }: { children: ReactNode }) {
  const { user, profile } = useCurrentProfile();
  const voice = useOptionalVoiceSession();
  const mini = useOptionalMiniMessenger();
  const { isBlocked, blockedIds, loading: blockedLoading } = useBlockedUsers();
  const { isIgnored, ignoredIds, loading: ignoredLoading } = useIgnoredUsers();
  const { inboundBlockedIds: inboundBlockedFromStore, inboundReady } =
    useInboundBlockedUsers();
  const { inboundIgnoredIds, inboundIgnoreReady } = useInboundIgnoredUsers();
  const listsReady =
    !blockedLoading && !ignoredLoading && inboundReady && inboundIgnoreReady;
  const listsReadyRef = useRef(listsReady);
  listsReadyRef.current = listsReady;
  const waitForCallLists = useCallback(async () => {
    const started = Date.now();
    while (!listsReadyRef.current) {
      if (Date.now() - started > 15_000) return false;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    return true;
  }, []);
  const devices = useAudioDevices();
  const mediaQuality = useMediaQualityPrefs();
  const mediaQualityRef = useRef(mediaQuality.prefs);
  mediaQualityRef.current = mediaQuality.prefs;
  const isBlockedRef = useRef(isBlocked);
  const isIgnoredRef = useRef(isIgnored);
  isBlockedRef.current = isBlocked;
  isIgnoredRef.current = isIgnored;
  const [connection, setConnection] = useState<CallConnection | null>(null);
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const [outgoing, setOutgoing] = useState<OutgoingRing | null>(null);
  const [openCalls, setOpenCalls] = useState<Record<string, OpenCallInfo>>({});
  const [stageExpanded, setStageExpanded] = useState(true);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [watchingPeerId, setWatchingPeerId] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [localVideoStream, setLocalVideoStream] = useState<MediaStream | null>(
    null,
  );
  const [localScreenStream, setLocalScreenStream] =
    useState<MediaStream | null>(null);
  const [remoteMedia, setRemoteMedia] = useState<Record<string, RemoteMedia>>(
    {},
  );
  const [speakingPeerIds, setSpeakingPeerIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [watchId, setWatchId] = useState<string | null>(null);

  const sessionRef = useRef<LiveKitMediaSession | null>(null);
  const sessionGenRef = useRef(0);
  const cameraOnRef = useRef(false);
  const screenSharingRef = useRef(false);
  const cameraQualityPendingRef = useRef(false);
  const screenQualityPendingRef = useRef(false);
  const setCameraQualityRef = useRef<(quality: CameraQualityId) => Promise<void>>(
    async () => {},
  );
  const setScreenQualityRef = useRef<(quality: ScreenQualityId) => Promise<void>>(
    async () => {},
  );
  const micLostRef = useRef(false);
  const persistMediaFlagsRef = useRef<
    ((camera: boolean, screen: boolean) => Promise<void>) | null
  >(null);
  const voiceBusyRef = useRef(!!voice?.connection);
  const connectionRef = useRef(connection);
  const outgoingRef = useRef(outgoing);
  const joiningConversationIdRef = useRef<string | null>(null);
  const joiningIsGroupRef = useRef(false);
  const joiningPeerIdsRef = useRef<string[]>([]);
  const ghostJoinIdsRef = useRef<Set<string>>(new Set());
  const declinedRingsRef = useRef<
    Map<
      string,
      { expiresAt: number; declinedAt: number; sessionCreatedAt: string | null }
    >
  >(new Map());
  const callOpBusyRef = useRef(false);
  const leaveInflightRef = useRef<Promise<void> | null>(null);
  const lastCallSignalResubAtRef = useRef(0);
  const callSignalResubTimerRef = useRef<number | null>(null);
  const mutedRef = useRef(muted);
  /** True when deafen forced mute so undeafen can restore prior mute. */
  const muteLinkedRef = useRef(false);
  const userIdRef = useRef(user?.id ?? null);
  const ringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ringtoneRef = useRef<RingtoneHandle | null>(null);
  const desktopNotifRef = useRef<Notification | null>(null);
  const incomingRef = useRef<IncomingCall | null>(null);
  const pendingIncomingRef = useRef<string | null>(null);
  const inviteResendRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const deafenedRef = useRef(deafened);
  const blockedIdsRef = useRef(blockedIds);
  const ignoredIdsRef = useRef(ignoredIds);
  const inboundBlockedRef = useRef<string[]>([]);
  const tempMutedPeerIdsRef = useRef<Set<string>>(new Set());

  const pruneDeclinedRings = useCallback(() => {
    const now = Date.now();
    for (const [conversationId, row] of declinedRingsRef.current) {
      if (row.expiresAt <= now) declinedRingsRef.current.delete(conversationId);
    }
  }, []);

  const isRingDeclined = useCallback(
    (conversationId: string, sessionCreatedAt?: string | null) => {
      pruneDeclinedRings();
      const row = declinedRingsRef.current.get(conversationId);
      if (!row || row.expiresAt <= Date.now()) return false;
      if (sessionCreatedAt) {
        if (
          row.sessionCreatedAt &&
          sessionCreatedAt !== row.sessionCreatedAt
        ) {
          return false;
        }
        const created = Date.parse(sessionCreatedAt);
        // A later Start is a new ring, even if the previous Decline TTL is open.
        if (!Number.isNaN(created) && created > row.declinedAt) return false;
      }
      return true;
    },
    [pruneDeclinedRings],
  );

  const markRingDeclined = useCallback(
    (conversationId: string) => {
      pruneDeclinedRings();
      const now = Date.now();
      declinedRingsRef.current.set(conversationId, {
        expiresAt: now + DECLINED_RING_TTL_MS,
        declinedAt: now,
        sessionCreatedAt: null,
      });
      void createClient()
        .from("dm_call_sessions")
        .select("created_at")
        .eq("conversation_id", conversationId)
        .maybeSingle()
        .then(({ data }) => {
          const current = declinedRingsRef.current.get(conversationId);
          if (!current || current.declinedAt !== now) return;
          current.sessionCreatedAt = data?.created_at ?? null;
        });
      if (incomingRef.current?.conversationId === conversationId) {
        incomingRef.current = null;
      }
      if (pendingIncomingRef.current === conversationId) {
        pendingIncomingRef.current = null;
      }
    },
    [pruneDeclinedRings],
  );

  const clearDeclinedRing = useCallback((conversationId: string) => {
    declinedRingsRef.current.delete(conversationId);
  }, []);

  const applyEffectiveCallMutes = useCallback(() => {
    sessionRef.current?.setFailClosedRemoteMute(!listsReadyRef.current);
    sessionRef.current?.setBlockedPeerIds([
      ...new Set([
        ...blockedIdsRef.current,
        ...ignoredIdsRef.current,
        ...inboundBlockedRef.current,
        ...inboundBlockedFromStore,
        ...inboundIgnoredIds,
        ...tempMutedPeerIdsRef.current,
      ]),
    ]);
  }, [inboundBlockedFromStore, inboundIgnoredIds]);

  connectionRef.current = connection;
  useEffect(() => {
    applyEffectiveCallMutes();
  }, [
    applyEffectiveCallMutes,
    blockedIds,
    ignoredIds,
    inboundBlockedFromStore,
    inboundIgnoredIds,
    inboundReady,
    inboundIgnoreReady,
    blockedLoading,
    ignoredLoading,
  ]);
  useEffect(() => {
    const uid = user?.id;
    if (!uid) return;
    const conversationId =
      connection?.conversationId ?? outgoing?.conversationId ?? null;
    writeCallLock(uid, conversationId);
    if (!conversationId) return;
    const timer = window.setInterval(() => {
      writeCallLock(uid, conversationId);
    }, 5_000);
    const clear = () => writeCallLock(uid, null);
    window.addEventListener("pagehide", clear);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", clear);
    };
  }, [user?.id, connection?.conversationId, outgoing?.conversationId]);
  outgoingRef.current = outgoing;
  {
    const declinedUntil = incoming
      ? declinedRingsRef.current.get(incoming.conversationId)
      : undefined;
    incomingRef.current =
      incoming && !(declinedUntil && declinedUntil.expiresAt > Date.now())
        ? incoming
        : null;
  }
  mutedRef.current = muted;
  deafenedRef.current = deafened;
  blockedIdsRef.current = blockedIds;
  ignoredIdsRef.current = ignoredIds;
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  if (prevUserIdRef.current !== (user?.id ?? null)) {
    prevUserIdRef.current = user?.id ?? null;
    inboundBlockedRef.current = [];
    tempMutedPeerIdsRef.current.clear();
  }
  userIdRef.current = user?.id ?? null;
  voiceBusyRef.current = !!voice?.connection;

  const quality = useVoiceConnectionQuality(!!connection || !!outgoing);

  const cleanupMedia = useCallback(() => {
    setLocalVideoStream(null);
    setLocalScreenStream(null);
    setCameraOn(false);
    setScreenSharing(false);
    cameraOnRef.current = false;
    screenSharingRef.current = false;
    cameraStartPendingRef.current = false;
    cameraQualityPendingRef.current = false;
    screenSharePendingRef.current = false;
    screenQualityPendingRef.current = false;
    setRemoteMedia({});
    setSpeakingPeerIds(new Set());
    setMicLevel(0);
    setWatchingPeerId(null);
  }, []);

  const clearRingTimer = useCallback(() => {
    if (ringTimerRef.current != null) {
      clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (inviteResendRef.current != null) {
      clearInterval(inviteResendRef.current);
      inviteResendRef.current = null;
    }
  }, []);

  const stopIncomingAlerts = useCallback(() => {
    ringtoneRef.current?.stop();
    ringtoneRef.current = null;
    stopSoundLoop();
    desktopNotifRef.current?.close();
    desktopNotifRef.current = null;
  }, []);

  const startIncomingAlerts = useCallback((fromUsername: string) => {
    stopIncomingAlerts();
    ringtoneRef.current = startSoundLoop("incoming-call");
    try {
      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        desktopNotifRef.current = new Notification(
          `${fromUsername} is calling`,
          {
            body: "Incoming call on Redsss Messenger",
            tag: "redsss-incoming-call",
            requireInteraction: true,
          },
        );
      }
    } catch {
      /* Notifications unavailable */
    }
  }, [stopIncomingAlerts]);

  // Drop a pending ring modal if the user seats into server voice instead.
  // Notify the caller with decline so they are not left ringing until timeout.
  useEffect(() => {
    if (!voice?.connection) return;
    const invite = incomingRef.current;
    if (!invite) return;
    stopIncomingAlerts();
    markRingDeclined(invite.conversationId);
    if (user) {
      const declinePayload: CtrlPayload = {
        kind: "decline",
        from: user.id,
        conversationId: invite.conversationId,
      };
      void broadcastCtrl(invite.conversationId, declinePayload);
      void broadcastInbox(invite.fromUserId, declinePayload);
    }
    setIncoming(null);
  }, [voice?.connection, stopIncomingAlerts, user, markRingDeclined]);

  const upsertPresence = useCallback(
    async (
      conversationId: string,
      opts: {
        withVideo: boolean;
        cameraOn: boolean;
        screenOn: boolean;
        createSession?: boolean;
        forceReclaim?: boolean;
      },
    ) => {
      if (!user) return;
      const supabase = createClient();
      if (opts.createSession !== false) {
        // Definer RPC checks hidden/block/ignore; client INSERT on sessions revoked.
        const { error: sessionError } = await supabase.rpc(
          "ensure_dm_call_session",
          {
            p_conversation_id: conversationId,
            p_with_video: opts.withVideo,
            p_force_reclaim: opts.forceReclaim === true,
          },
        );
        if (sessionError) throw new Error(sessionError.message);
      }
      const { error: seatError } = await supabase
        .from("dm_call_participants")
        .upsert({
          conversation_id: conversationId,
          user_id: user.id,
          camera_on: opts.cameraOn,
          screen_on: opts.screenOn,
          updated_at: new Date().toISOString(),
        } as never);
      if (seatError) throw new Error(seatError.message);
    },
    [user],
  );

  const removeSelfPresence = useCallback(async (conversationId: string) => {
    const uid = userIdRef.current;
    if (!uid) return;
    const supabase = createClient();
    await supabase
      .from("dm_call_participants")
      .delete()
      .eq("conversation_id", conversationId)
      .eq("user_id", uid);
    const { count } = await supabase
      .from("dm_call_participants")
      .select("*", { count: "exact", head: true })
      .eq("conversation_id", conversationId);
    if (!count) {
      await supabase
        .from("dm_call_sessions")
        .delete()
        .eq("conversation_id", conversationId);
    }
  }, []);

  const leaveCall = useCallback(async () => {
    if (leaveInflightRef.current) {
      await leaveInflightRef.current;
      return;
    }
    let finishLeave: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      finishLeave = resolve;
    });
    leaveInflightRef.current = gate;
    try {
    // Sound before ringtone teardown / presence cleanup.
    if (
      connectionRef.current ||
      outgoingRef.current ||
      joiningConversationIdRef.current
    ) {
      playSound("voice-leave");
    }
    clearRingTimer();
    stopIncomingAlerts();
    const conn = connectionRef.current;
    const outgoingRing = outgoingRef.current;
    const joiningId = joiningConversationIdRef.current;
    const joiningPeers = [...joiningPeerIdsRef.current];
    const conversationId =
      conn?.conversationId ??
      outgoingRing?.conversationId ??
      joiningId;
    const isGroup = conn
      ? conn.isGroup
      : outgoingRing
        ? false
        : joiningIsGroupRef.current;
    const leaveGen = ++sessionGenRef.current;
    const sessionToDispose = sessionRef.current;
    sessionRef.current = null;
    const uid = userIdRef.current;
    const outgoingPeer = outgoingRing?.peerUserId;
    // Drop ownership immediately so a cancelled joinMesh cannot keep the seat.
    if (conversationId) {
      if (connectionRef.current?.conversationId === conversationId) {
        connectionRef.current = null;
      }
      if (outgoingRef.current?.conversationId === conversationId) {
        outgoingRef.current = null;
      }
      if (joiningConversationIdRef.current === conversationId) {
        joiningConversationIdRef.current = null;
      }
      joiningIsGroupRef.current = false;
      joiningPeerIdsRef.current = [];
      if (incomingRef.current?.conversationId === conversationId) {
        incomingRef.current = null;
      }
    }
    // Always dispose media first so a racing join/leave cannot orphan the mic.
    if (sessionToDispose) {
      try {
        await sessionToDispose.dispose();
      } catch {
        /* ignore teardown errors */
      }
    }
    if (conversationId && uid) {
      // Remove seat BEFORE broadcasting so peer verification sees the seat gone.
      // Disconnect after the seat is gone so the fresh-seat skip cannot keep the token alive.
      if (leaveGen === sessionGenRef.current) {
        await removeSelfPresence(conversationId);
      }
      if (leaveGen === sessionGenRef.current) {
        await disconnectLiveKitRoom(callRoomName(conversationId));
      }
      // Group: announce self-left only. 1:1: cancel while still connecting/ringing,
      // otherwise end tears down the call for both.
      const leavePayload: CtrlPayload = isGroup
        ? {
            kind: "left",
            from: uid,
            conversationId,
          }
        : outgoingRing && !conn
          ? {
              kind: "cancel",
              from: uid,
              conversationId,
            }
          : {
              kind: "end",
              from: uid,
              conversationId,
            };
      void broadcastCtrl(conversationId, leavePayload);
      if (!isGroup) {
        const peers = [
          ...new Set([
            ...(conn?.peerUserIds ?? []),
            ...(outgoingPeer ? [outgoingPeer] : []),
            ...joiningPeers,
          ]),
        ].filter((id) => id !== uid);
        for (const peerId of peers) {
          void broadcastInbox(peerId, leavePayload);
        }
      }
      if (leaveGen === sessionGenRef.current) {
        openCallsRequestRef.current += 1;
        setOpenCalls((prev) => {
          const cur = prev[conversationId];
          if (!cur) return prev;
          if (isGroup) {
            const nextCount = Math.max(0, (cur.participantCount ?? 1) - 1);
            if (nextCount > 0) {
              return {
                ...prev,
                [conversationId]: { ...cur, participantCount: nextCount },
              };
            }
          }
          const next = { ...prev };
          delete next[conversationId];
          return next;
        });
      }
    }
    if (leaveGen === sessionGenRef.current) {
      cleanupMedia();
      if (
        !conversationId ||
        joiningConversationIdRef.current === conversationId
      ) {
        joiningConversationIdRef.current = null;
      }
      inboundBlockedRef.current = [];
      tempMutedPeerIdsRef.current.clear();
    }
    if (leaveGen !== sessionGenRef.current) return;
    if (
      !conversationId ||
      connectionRef.current?.conversationId === conversationId
    ) {
      setConnection(null);
    }
    setOutgoing(null);
    setIncoming(null);
    setMuted(false);
    setDeafened(false);
    mutedRef.current = false;
    deafenedRef.current = false;
    muteLinkedRef.current = false;
    setMicError(null);
    setStageExpanded(true);
    } finally {
      finishLeave();
      if (leaveInflightRef.current === gate) leaveInflightRef.current = null;
    }
  }, [cleanupMedia, clearRingTimer, removeSelfPresence, stopIncomingAlerts]);

  const ensureLeftOtherSessions = useCallback(async () => {
    // Always leave server voice when starting a DM call — even if the React
    // connection object was lost, leaveVoice still clears voice_states.
    if (voice?.leaveVoice) {
      await voice.leaveVoice();
    }
    if (leaveInflightRef.current) {
      await leaveInflightRef.current;
    }
    if (
      connectionRef.current ||
      outgoingRef.current ||
      joiningConversationIdRef.current
    ) {
      await leaveCall();
    }
  }, [leaveCall, voice]);

  useEffect(() => {
    if (!connection) return;
    if (devices.inputDeviceId) {
      void sessionRef.current?.setInputDeviceId(devices.inputDeviceId);
    }
  }, [connection, devices.inputDeviceId]);

  useEffect(() => {
    if (!connection) return;
    sessionRef.current?.setOutputDeviceId(devices.outputDeviceId);
  }, [devices.outputDeviceId, connection]);

  useEffect(() => {
    if (!connection) return;
    sessionRef.current?.setOutputVolume(devices.outputVolume);
  }, [devices.outputVolume, connection]);

  useEffect(() => {
    if (!connection) return;
    sessionRef.current?.setInputVolume(devices.inputVolume);
  }, [devices.inputVolume, connection]);

  useEffect(() => {
    if (!connection) return;
    function unlock() {
      sessionRef.current?.unlockRemoteAudio();
    }
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [connection]);

  const joinMesh = useCallback(
    async (args: {
      conversationId: string;
      label: string;
      withVideo: boolean;
      isGroup: boolean;
      peerUserIds: string[];
      peerNames?: Record<string, string>;
      /** Skip leave when caller already cleaned sessions (1:1 ring). */
      skipEnsure?: boolean;
      /** False when accepting/joining an existing call so a cancelled session is never recreated. */
      createSession?: boolean;
    }): Promise<boolean> => {
      if (!user) return false;
      {
        const supabase = createClient();
        const { data: part } = await supabase
          .from("dm_participants")
          .select("hidden")
          .eq("conversation_id", args.conversationId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (!part || part.hidden === true) {
          setMicError("This DM is closed.");
          return false;
        }
      }
      playSound("voice-join");
      if (!args.skipEnsure) await ensureLeftOtherSessions();
      else {
        sessionGenRef.current += 1;
        if (sessionRef.current) {
          await sessionRef.current.dispose();
          sessionRef.current = null;
        }
        cleanupMedia();
      }

      const gen = ++sessionGenRef.current;
      joiningConversationIdRef.current = args.conversationId;
      joiningIsGroupRef.current = args.isGroup;
      joiningPeerIdsRef.current = args.peerUserIds;
      callJoinedPeersRef.current = new Set();
      const joinStillOwns = () =>
        connectionRef.current?.conversationId === args.conversationId ||
        joiningConversationIdRef.current === args.conversationId;
      const dropAbandonedCallJoin = async () => {
        if (joinStillOwns()) return;
        await removeSelfPresence(args.conversationId);
        await disconnectLiveKitRoom(callRoomName(args.conversationId));
      };
      let peersLive = false;
      const session = new LiveKitMediaSession({
        onPeerJoined: (peerId) => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          if (peersLive) playSound("voice-user-join");
          // Clear "Ringing…" only when the intended callee joins — not a
          // pre-joined stranger already in the LiveKit room.
          const ring = outgoingRef.current;
          if (
            ring &&
            peerId &&
            peerId !== userIdRef.current &&
            peerId === ring.peerUserId
          ) {
            clearRingTimerRef.current();
            setOutgoing(null);
          }
          if (!peerId || peerId === userIdRef.current) return;
          tempMutedPeerIdsRef.current.add(peerId);
          applyEffectiveCallMutes();
          callJoinedPeersRef.current.add(peerId);
          setConnection((prev) => {
            if (!prev || prev.peerUserIds.includes(peerId)) {
              return prev;
            }
            // 1:1 and group: re-attach after LiveKit reconnect drops peerUserIds.
            return {
              ...prev,
              peerUserIds: [...prev.peerUserIds, peerId],
              participantIds: [...new Set([...prev.participantIds, peerId])],
            };
          });
        },
        onPeerLeft: (peerId) => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          if (peersLive) playSound("voice-user-leave");
          if (!peerId) return;
          const hadJoined = callJoinedPeersRef.current.has(peerId);
          callJoinedPeersRef.current.delete(peerId);
          setConnection((prev) =>
            prev
              ? {
                  ...prev,
                  peerUserIds: prev.peerUserIds.filter((id) => id !== peerId),
                  participantIds: prev.participantIds.filter(
                    (id) => id !== peerId,
                  ),
                }
              : prev,
          );
          // 1:1 crash/tab-kill sends no end broadcast. Once the peer had joined,
          // their LiveKit departure ends the call for the survivor.
          const active = connectionRef.current;
          if (hadJoined && active && !active.isGroup) {
            void leaveCallRef.current();
          }
        },
        onRemoteMedia: (peerId, media) => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          setRemoteMedia((prev) => {
            if (!media || (!media.camera && !media.screen)) {
              if (!prev[peerId]) return prev;
              const copy = { ...prev };
              delete copy[peerId];
              return copy;
            }
            return { ...prev, [peerId]: media };
          });
        },
        onSpeaking: (peerId, speaking) => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          setSpeakingPeerIds((prev) => {
            const has = prev.has(peerId);
            if (speaking === has) return prev;
            const next = new Set(prev);
            if (speaking) next.add(peerId);
            else next.delete(peerId);
            return next;
          });
        },
        onLocalStreams: ({ camera, screen }) => {
          if (gen !== sessionGenRef.current) return;
          const wasCamera = cameraOnRef.current;
          const wasScreen = screenSharingRef.current;
          setLocalVideoStream(camera);
          setLocalScreenStream(screen);
          const keepCamera =
            !!camera || cameraQualityPendingRef.current;
          const keepScreen =
            !!screen || screenQualityPendingRef.current;
          setCameraOn(keepCamera);
          setScreenSharing(keepScreen);
          cameraOnRef.current = keepCamera;
          screenSharingRef.current = keepScreen;
          if (!connectionRef.current) return;
          if (
            (wasScreen && !screen && !screenQualityPendingRef.current) ||
            (wasCamera && !camera && !cameraQualityPendingRef.current)
          ) {
            void persistMediaFlagsRef.current?.(keepCamera, keepScreen);
          }
        },
        onMicLevel: (level) => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          setMicLevel(level);
        },
        onLocalMicLost: () => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          micLostRef.current = true;
          if (mutedRef.current) {
            setMicError("Microphone disconnected. Check permissions and try again.");
            return;
          }
          mutedRef.current = true;
          setMuted(true);
          session.setMuted(true);
          setMicError("Microphone disconnected. Check permissions and try again.");
        },
        onAudioPlaybackBlocked: (blocked) => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          if (blocked) {
            setMicError("Click anywhere to enable voice audio.");
          } else {
            setMicError((prev) =>
              prev === "Click anywhere to enable voice audio." ? null : prev,
            );
          }
        },
        onError: (message) => {
          if (gen !== sessionGenRef.current || sessionRef.current !== session) return;
          setMicError(message);
        },
        onReconnected: () => {
          if (gen !== sessionGenRef.current) return;
          setMicError((prev) =>
            prev === "Disconnected from call — hang up and retry." ||
            prev === "Disconnected from call."
              ? null
              : prev,
          );
        },
        onDisconnected: (info) => {
          if (gen !== sessionGenRef.current) return;
          if (info?.duplicateIdentity) {
            // Second tab took over LiveKit — tear down locally without deleting the shared seat.
            clearRingTimerRef.current();
            stopIncomingAlerts();
            outgoingRef.current = null;
            connectionRef.current = null;
            void session.dispose();
            if (sessionRef.current === session) sessionRef.current = null;
            cleanupMedia();
            inboundBlockedRef.current = [];
            tempMutedPeerIdsRef.current.clear();
            setConnection(null);
            setOutgoing(null);
            setMicError("Call connected in another tab.");
            return;
          }
          // Full hangup — avoid zombie call UI with a dead LiveKit room.
          void leaveCallRef.current();
        },
      });
      session.setMuted(mutedRef.current);
      session.setDeafened(deafenedRef.current);
      session.setOutputDeviceId(devices.outputDeviceId);
      session.setOutputVolume(devices.outputVolume);
      session.setInputVolume(devices.inputVolume);
      session.setMediaQualityPrefs(mediaQualityRef.current);
      sessionRef.current = session;
      applyEffectiveCallMutes();

      try {
        setMicError(null);
        // Seat before LiveKit — token route requires dm_call_participants.
        await upsertPresence(args.conversationId, {
          withVideo: args.withVideo,
          cameraOn: cameraOnRef.current,
          screenOn: false,
          createSession: args.createSession,
          forceReclaim: ghostJoinIdsRef.current.has(args.conversationId),
        });
        if (ghostJoinIdsRef.current.has(args.conversationId)) {
          ghostJoinIdsRef.current.delete(args.conversationId);
        }
        if (gen !== sessionGenRef.current) {
          // Only keep the seat if a newer join is targeting this exact same conversation.
          await dropAbandonedCallJoin();
          await session.dispose();
          if (sessionRef.current === session) sessionRef.current = null;
          return false;
        }
        const { token, url } = await fetchLiveKitToken(
          callRoomName(args.conversationId),
        );
        if (gen !== sessionGenRef.current) {
          // Only keep the seat if a newer join is targeting this exact same conversation.
          await dropAbandonedCallJoin();
          await session.dispose();
          if (sessionRef.current === session) sessionRef.current = null;
          return false;
        }
        await session.connect({ url, token, identity: user.id });
        if (gen !== sessionGenRef.current) {
          // Only keep the seat if a newer join is targeting this exact same conversation.
          await dropAbandonedCallJoin();
          await session.dispose();
          if (sessionRef.current === session) sessionRef.current = null;
          return false;
        }
        peersLive = true;
        if (devices.inputDeviceId) {
          void session.setInputDeviceId(devices.inputDeviceId);
        }
        session.setInputVolume(devices.inputVolume);
        if (args.withVideo) {
          const cameraStream = await session.setCameraEnabled(true, {
            quality: mediaQualityRef.current.cameraQuality,
          });
          if (cameraStream) {
            cameraOnRef.current = true;
            setCameraOn(true);
          }
        }
        if (gen !== sessionGenRef.current) {
          // Only keep the seat if a newer join is targeting this exact same conversation.
          await dropAbandonedCallJoin();
          await session.dispose();
          if (sessionRef.current === session) sessionRef.current = null;
          return false;
        }
      } catch (error) {
        if (gen === sessionGenRef.current) {
          setMicError(
            error instanceof Error ? error.message : "Could not join call.",
          );
        }
        if (gen === sessionGenRef.current && joiningConversationIdRef.current === args.conversationId) {
          joiningConversationIdRef.current = null;
        }
        if (gen === sessionGenRef.current || !joinStillOwns()) {
          await removeSelfPresence(args.conversationId);
          await disconnectLiveKitRoom(callRoomName(args.conversationId));
        }
        await session.dispose();
        if (sessionRef.current === session) sessionRef.current = null;
        // Clear stuck 1:1 ring when token/connect fails after setOutgoing.
        if (outgoingRef.current?.conversationId === args.conversationId) {
          clearRingTimer();
          setOutgoing(null);
        }
        return false;
      }

      if (gen !== sessionGenRef.current) {
        await dropAbandonedCallJoin();
        await session.dispose();
        if (sessionRef.current === session) sessionRef.current = null;
        return false;
      }

      applyEffectiveCallMutes();
      let seatedPeerIds = args.peerUserIds.filter((id) => id !== user.id);
      if (args.isGroup) {
        const supabase = createClient();
        const { data: seated } = await supabase
          .from("dm_call_participants")
          .select("user_id")
          .eq("conversation_id", args.conversationId);
        if (gen !== sessionGenRef.current) {
          // Only keep the seat if a newer join is targeting this exact same conversation.
          await dropAbandonedCallJoin();
          await session.dispose();
          if (sessionRef.current === session) sessionRef.current = null;
          return false;
        }
        seatedPeerIds = [
          ...new Set([
            ...(seated ?? []).map((row) => row.user_id),
            ...callJoinedPeersRef.current,
          ]),
        ].filter((id) => id !== user.id);
      }
      if (joiningConversationIdRef.current === args.conversationId) {
        joiningConversationIdRef.current = null;
      }
      const nextConnection = {
        conversationId: args.conversationId,
        label: args.label,
        withVideo: args.withVideo,
        isGroup: args.isGroup,
        peerUserIds: seatedPeerIds,
        participantIds: [user.id, ...seatedPeerIds],
        peerNames: args.peerNames ?? {},
      };
      // startCall / accept read this ref before React re-renders.
      connectionRef.current = nextConnection;
      setConnection(nextConnection);
      if (args.withVideo && cameraOnRef.current) {
        void persistMediaFlagsRef.current?.(true, screenSharingRef.current);
      }
      setStageExpanded(true);
      openCallsRequestRef.current += 1;
      setOpenCalls((prev) => ({
        ...prev,
        [args.conversationId]: {
          conversationId: args.conversationId,
          withVideo: args.withVideo,
          participantCount: 1 + seatedPeerIds.length,
          startedBy: prev[args.conversationId]?.startedBy ?? user.id,
        },
      }));
      void broadcastCtrl(args.conversationId, {
        kind: "joined",
        from: user.id,
        conversationId: args.conversationId,
        peerUserIds: args.peerUserIds,
      });
      return true;
    },
    [
      blockedIds,
      ignoredIds,
      cleanupMedia,
      clearRingTimer,
      deafened,
      devices.inputDeviceId,
      devices.inputVolume,
      devices.outputDeviceId,
      devices.outputVolume,
      ensureLeftOtherSessions,
      removeSelfPresence,
      upsertPresence,
      user,
    ],
  );

  const startCall = useCallback(
    async (args: {
      conversationId: string;
      label: string;
      peerUserIds: string[];
      peerNames?: Record<string, string>;
      isGroup?: boolean;
      withVideo?: boolean;
    }) => {
      if (!user || callOpBusyRef.current) return false;
      callOpBusyRef.current = true;
      let started = false;
      try {
      if (leaveInflightRef.current) await leaveInflightRef.current;
      if (!(await waitForCallLists())) {
        setMicError("Could not load block and ignore lists. Try again.");
        return false;
      }
      const opGen = sessionGenRef.current;
      const withVideo = !!args.withVideo;
      const isGroup = !!args.isGroup;
      if (!isGroup && isRingDeclined(args.conversationId)) {
        const { data: liveSession } = await createClient()
          .from("dm_call_sessions")
          .select("conversation_id, created_at")
          .eq("conversation_id", args.conversationId)
          .maybeSingle();
        if (
          liveSession &&
          isRingDeclined(args.conversationId, liveSession.created_at)
        ) {
          return false;
        }
        clearDeclinedRing(args.conversationId);
      }
      // 1:1 defense: never ring someone you've blocked/ignored (UI should hide,
      // but FriendsPanel / hotkeys can still call through).
      if (!isGroup) {
        const peerId = args.peerUserIds[0];
        if (
          peerId &&
          (isBlockedRef.current?.(peerId) || isIgnoredRef.current?.(peerId))
        ) {
          return false;
        }
        if (peerId) {
          const { blockedByThem, error: blockErr } = await loadIsBlockedBy(peerId);
          if (opGen !== sessionGenRef.current) return false;
          if (blockErr) {
            setMicError("Could not verify block status. Try again.");
            return false;
          }
          if (blockedByThem) return false;
          const { data: ignoredEither, error: ignoreErr } = await createClient().rpc(
            "are_users_ignored",
            { a: user.id, b: peerId },
          );
          if (opGen !== sessionGenRef.current) return false;
          if (ignoreErr || ignoredEither) return false;
        }
      }

      const supabase = createClient();
      // Sweep stale DM call seats/sessions so crashed calls don't block ringing.
      const { error: cleanupErr } = await supabase.rpc("cleanup_stale_dm_calls" as never);
      if (opGen !== sessionGenRef.current) return false;
      if (cleanupErr) {
        setMicError("Could not start call. Try again.");
        return false;
      }
      const { data: existing, error: existingError } = await supabase
        .from("dm_call_sessions")
        .select("conversation_id, with_video, started_by")
        .eq("conversation_id", args.conversationId)
        .maybeSingle();
      if (opGen !== sessionGenRef.current) return false;
      if (existingError) {
        setMicError("Could not start call. Try again.");
        return false;
      }

      if (existing) {
        const { data: seated, error: seatedError } = await supabase
          .from("dm_call_participants")
          .select("user_id, updated_at, joined_at")
          .eq("conversation_id", args.conversationId);
        if (opGen !== sessionGenRef.current) return false;
        if (seatedError) {
          setMicError("Could not start call. Try again.");
          return false;
        }
        // A crashed peer can leave a seat until the 90s sweep. Only a recently
        // heartbeating seat means the call was actually answered.
        const freshAfter = Date.now() - CALL_LIVE_SEAT_FRESH_MS;
        const otherSeated = (seated ?? []).some((row) => {
          if (row.user_id === user.id) return false;
          const stamped = Date.parse(row.updated_at || row.joined_at || "");
          return !Number.isNaN(stamped) && stamped >= freshAfter;
        });
        // A leftover 1:1 session with nobody else seated is not an answered call.
        // Joining it silently skips the ring. A ghost seat that never appeared
        // in LiveKit must not keep Start on the join path.
        if (
          (isGroup || otherSeated) &&
          !ghostJoinIdsRef.current.has(args.conversationId)
        ) {
          const joined = await joinMesh({
            conversationId: args.conversationId,
            label: args.label,
            withVideo: existing.with_video || withVideo,
            isGroup,
            peerUserIds: args.peerUserIds,
            peerNames: args.peerNames,
            createSession: false,
          });
          // A fresh-looking ghost seat can still skip the ring. If the peer
          // never appears in LiveKit, leave instead of sitting alone.
          if (joined && !isGroup) {
            const peerUserId = args.peerUserIds[0];
            const joinGen = sessionGenRef.current;
            window.setTimeout(() => {
              if (joinGen !== sessionGenRef.current) return;
              if (
                peerUserId &&
                connectionRef.current?.conversationId === args.conversationId &&
                !callJoinedPeersRef.current.has(peerUserId)
              ) {
                ghostJoinIdsRef.current.add(args.conversationId);
                void (async () => {
                  await leaveCall();
                  await reclaimGhostCall(args.conversationId);
                  await startCallRef.current?.(args);
                })();
              }
            }, 15_000);
          }
          started = joined;
          return started;
        }
      }

      if (isGroup) {
        started = await joinMesh({
          conversationId: args.conversationId,
          label: args.label,
          withVideo,
          isGroup: true,
          peerUserIds: args.peerUserIds,
          peerNames: args.peerNames,
        });
        return started;
      }

      // 1:1 — ring then connect locally while waiting
      clearRingTimer();
      await ensureLeftOtherSessions();
      const peerUserId = args.peerUserIds[0];
      if (!peerUserId) return false;
      const nextOutgoing = {
        conversationId: args.conversationId,
        label: args.label,
        withVideo,
        peerUserId,
      };
      outgoingRef.current = nextOutgoing;
      setOutgoing(nextOutgoing);
      const joined = await joinMesh({
        conversationId: args.conversationId,
        label: args.label,
        withVideo,
        isGroup: false,
        peerUserIds: [peerUserId],
        peerNames: args.peerNames,
        skipEnsure: true,
      });
      // Failed/cancelled connect must not ring the peer or leave outgoing stuck busy.
      if (
        !joined ||
        outgoingRef.current?.conversationId !== args.conversationId ||
        connectionRef.current?.conversationId !== args.conversationId
      ) {
        if (outgoingRef.current?.conversationId === args.conversationId) {
          outgoingRef.current = null;
          setOutgoing(null);
        }
        if (joined) await leaveCall();
        else {
          await removeSelfPresence(args.conversationId);
          await disconnectLiveKitRoom(callRoomName(args.conversationId));
        }
        return false;
      }
      // Re-check block after connect latency (peer may have blocked mid-join).
      if (
        isBlockedRef.current?.(peerUserId) ||
        isIgnoredRef.current?.(peerUserId)
      ) {
        await leaveCall();
        return false;
      }
      {
        const { blockedByThem, error: blockErr } = await loadIsBlockedBy(peerUserId);
        if (blockErr) {
          setMicError("Could not verify block status. Try again.");
          await leaveCall();
          return false;
        }
        if (blockedByThem) {
          await leaveCall();
          return false;
        }
      }
      const invitePayload: CtrlPayload = {
        kind: "invite",
        from: user.id,
        fromUsername: profile?.username ?? "Someone",
        conversationId: args.conversationId,
        withVideo,
        label: profile?.username ?? "Someone",
      };
      const sendInvite = () => {
        void broadcastCtrl(args.conversationId, invitePayload);
        void broadcastInbox(peerUserId, invitePayload);
      };
      sendInvite();
      // Background tabs often drop the first broadcast — keep pinging while ringing.
      if (inviteResendRef.current != null) clearInterval(inviteResendRef.current);
      inviteResendRef.current = setInterval(() => {
        if (outgoingRef.current?.conversationId !== args.conversationId) {
          if (inviteResendRef.current != null) {
            clearInterval(inviteResendRef.current);
            inviteResendRef.current = null;
          }
          return;
        }
        sendInvite();
      }, 2500);
      ringTimerRef.current = setTimeout(() => {
        void (async () => {
          const stillOutgoing =
            outgoingRef.current?.conversationId === args.conversationId;
          if (!stillOutgoing) return;
          // Peer answered while the timer fired — do not post missed / hang up.
          // Caller already has connection for this convo during ring; only peer join counts.
          if (callJoinedPeersRef.current.has(peerUserId)) {
            return;
          }
          const callerName = profile?.username ?? "Someone";
          const peerName =
            args.peerNames?.[peerUserId] ?? args.label ?? "Someone";
          const { error: missedError } = await supabase.rpc(
            "insert_missed_call_dm",
            {
              p_conversation_id: args.conversationId,
              p_content: encodeMissedCallMessage({
                withVideo,
                callerName,
                peerName,
                durationSec: Math.round(RING_TIMEOUT_MS / 1000),
              }),
            },
          );
          // Callee seated between the timer and the RPC. Keep the live call.
          if (missedError) {
            if (/already answered/i.test(missedError.message)) {
              // Callee is seated. A missed LiveKit join must not leave the caller
              // stuck on Ringing… after the timer has already fired.
              const { data: peerSeat, error: peerSeatError } = await supabase
                .from("dm_call_participants")
                .select("user_id, updated_at, joined_at")
                .eq("conversation_id", args.conversationId)
                .eq("user_id", peerUserId)
                .maybeSingle();
              const peerStamp = Date.parse(
                peerSeat?.updated_at || peerSeat?.joined_at || "",
              );
              const peerFresh =
                !!peerSeat &&
                !Number.isNaN(peerStamp) &&
                peerStamp >= Date.now() - 50_000;
              if (
                !peerSeatError &&
                peerFresh &&
                outgoingRef.current?.conversationId === args.conversationId
              ) {
                callJoinedPeersRef.current.add(peerUserId);
                clearRingTimer();
                setOutgoing(null);
                return;
              }
              clearRingTimer();
              setOutgoing(null);
              await leaveCall();
              return;
            }
            clearRingTimer();
            setOutgoing(null);
            await leaveCall();
            return;
          }
          if (
            outgoingRef.current?.conversationId !== args.conversationId ||
            callJoinedPeersRef.current.has(peerUserId)
          ) {
            return;
          }
          await leaveCall();
        })();
      }, RING_TIMEOUT_MS);
      started = true;
      } finally {
        callOpBusyRef.current = false;
      }
      return started;
    },
    [
      clearRingTimer,
      ensureLeftOtherSessions,
      joinMesh,
      leaveCall,
      profile?.username,
      removeSelfPresence,
      user,
      waitForCallLists,
      isRingDeclined,
      clearDeclinedRing,
    ],
  );

  const joinCall = useCallback(
    async (args: {
      conversationId: string;
      label: string;
      peerUserIds: string[];
      peerNames?: Record<string, string>;
      isGroup?: boolean;
    }) => {
      if (callOpBusyRef.current) return;
      callOpBusyRef.current = true;
      try {
      if (leaveInflightRef.current) await leaveInflightRef.current;
      if (!(await waitForCallLists())) {
        setMicError("Could not load block and ignore lists. Try again.");
        return;
      }
      const opGen = sessionGenRef.current;
      const isGroup = !!args.isGroup;
      if (!isGroup && isRingDeclined(args.conversationId)) {
        const { data: liveSession } = await createClient()
          .from("dm_call_sessions")
          .select("created_at")
          .eq("conversation_id", args.conversationId)
          .maybeSingle();
        if (
          liveSession &&
          isRingDeclined(args.conversationId, liveSession.created_at)
        ) {
          return;
        }
        clearDeclinedRing(args.conversationId);
      }
      // Match startCall — never join a 1:1 with a blocked/ignored peer.
      if (!isGroup) {
        const peerId = args.peerUserIds[0];
        if (
          peerId &&
          (isBlockedRef.current?.(peerId) || isIgnoredRef.current?.(peerId))
        ) {
          return;
        }
        if (peerId) {
          const { blockedByThem, error: blockErr } = await loadIsBlockedBy(peerId);
          if (opGen !== sessionGenRef.current) return;
          if (blockErr) {
            setMicError("Could not verify block status. Try again.");
            return;
          }
          if (blockedByThem) return;
          const uid = userIdRef.current;
          if (uid) {
            const { data: ignoredEither, error: ignoreErr } = await createClient().rpc(
              "are_users_ignored",
              { a: uid, b: peerId },
            );
            if (opGen !== sessionGenRef.current) return;
            if (ignoreErr || ignoredEither) return;
          }
        }
      }
      const supabase = createClient();
      const { error: cleanupErr } = await supabase.rpc("cleanup_stale_dm_calls" as never);
      if (opGen !== sessionGenRef.current) return;
      if (cleanupErr) {
        setMicError("Could not join call. Try again.");
        return;
      }
      const { data: existing, error: existingError } = await supabase
        .from("dm_call_sessions")
        .select("with_video")
        .eq("conversation_id", args.conversationId)
        .maybeSingle();
      if (opGen !== sessionGenRef.current) return;
      if (existingError) {
        setMicError("Could not join call. Try again.");
        return;
      }
      if (!existing) {
        openCallsRequestRef.current += 1;
        setOpenCalls((prev) => {
          if (!(args.conversationId in prev)) return prev;
          const next = { ...prev };
          delete next[args.conversationId];
          return next;
        });
        setMicError("This call has already ended.");
        return;
      }
      if (!isGroup) {
        const { data: seated, error: seatedError } = await supabase
          .from("dm_call_participants")
          .select("user_id, updated_at, joined_at")
          .eq("conversation_id", args.conversationId);
        if (opGen !== sessionGenRef.current) return;
        if (seatedError) {
          setMicError("Could not join call. Try again.");
          return;
        }
        const freshAfter = Date.now() - CALL_LIVE_SEAT_FRESH_MS;
        const peerFresh = (seated ?? []).some((row) => {
          if (row.user_id === userIdRef.current) return false;
          const stamped = Date.parse(row.updated_at || row.joined_at || "");
          return !Number.isNaN(stamped) && stamped >= freshAfter;
        });
        if (!peerFresh) {
          setMicError("This call has already ended.");
          return;
        }
      }
      const joined = await joinMesh({
        conversationId: args.conversationId,
        label: args.label,
        withVideo: !!existing?.with_video,
        isGroup,
        peerUserIds: args.peerUserIds,
        peerNames: args.peerNames,
        createSession: false,
      });
      if (joined && mini?.allowed) {
        mini.setPath(messengerDmPath(args.conversationId));
        mini.openPanel();
      }
      if (joined && !isGroup) {
        const peerUserId = args.peerUserIds[0];
        const joinGen = sessionGenRef.current;
        window.setTimeout(() => {
          if (joinGen !== sessionGenRef.current) return;
          if (
            peerUserId &&
            connectionRef.current?.conversationId === args.conversationId &&
            !callJoinedPeersRef.current.has(peerUserId)
          ) {
            ghostJoinIdsRef.current.add(args.conversationId);
            void (async () => {
              await leaveCall();
              await reclaimGhostCall(args.conversationId);
              await startCallRef.current?.({
                conversationId: args.conversationId,
                label: args.label,
                peerUserIds: args.peerUserIds,
                peerNames: args.peerNames,
                isGroup: false,
                withVideo: !!existing?.with_video,
              });
            })();
          }
        }, 15_000);
      }
      } finally {
        callOpBusyRef.current = false;
      }
    },
    [isRingDeclined, joinMesh, mini, waitForCallLists],
  );

  const cancelOutgoing = useCallback(async () => {
    const ring = outgoingRef.current;
    clearRingTimer();
    setOutgoing(null);
    await leaveCall();
    if (ring && user) {
      // Broadcast cancel AFTER seat/session teardown so callee verification passes.
      const cancelPayload: CtrlPayload = {
        kind: "cancel",
        from: user.id,
        conversationId: ring.conversationId,
      };
      void broadcastCtrl(ring.conversationId, cancelPayload);
      void broadcastInbox(ring.peerUserId, cancelPayload);
    }
  }, [clearRingTimer, leaveCall, user]);

  const acceptCall = useCallback(async () => {
    const invite = incomingRef.current ?? incoming;
    if (!invite || !user || callOpBusyRef.current) return;
    callOpBusyRef.current = true;
    try {
    if (leaveInflightRef.current) await leaveInflightRef.current;
    if (!(await waitForCallLists())) {
      setMicError("Could not load block and ignore lists. Try again.");
      return;
    }
    if (isRingDeclined(invite.conversationId)) {
      const { data: liveSession } = await createClient()
        .from("dm_call_sessions")
        .select("created_at")
        .eq("conversation_id", invite.conversationId)
        .maybeSingle();
      if (
        liveSession &&
        isRingDeclined(invite.conversationId, liveSession.created_at)
      ) {
        return;
      }
      clearDeclinedRing(invite.conversationId);
    }
    const declineHidden = () => {
      stopIncomingAlerts();
      markRingDeclined(invite.conversationId);
      const declinePayload: CtrlPayload = {
        kind: "decline",
        from: user.id,
        conversationId: invite.conversationId,
      };
      void broadcastCtrl(invite.conversationId, declinePayload);
      void broadcastInbox(invite.fromUserId, declinePayload);
      setIncoming(null);
    };
    // Invite may still be showing after a mid-ring block/ignore or voice join.
    if (
      voiceBusyRef.current ||
      connectionRef.current ||
      isBlockedRef.current?.(invite.fromUserId) ||
      isIgnoredRef.current?.(invite.fromUserId)
    ) {
      declineHidden();
      return;
    }
    const { blockedByThem, error: blockError } = await loadIsBlockedBy(
      invite.fromUserId,
    );
    if (blockError) {
      setMicError("Could not verify block status. Try again.");
      return;
    }
    if (blockedByThem) {
      declineHidden();
      return;
    }
    const { data: ignoredEither, error: ignoreError } = await createClient().rpc(
      "are_users_ignored",
      { a: user.id, b: invite.fromUserId },
    );
    if (ignoreError) {
      setMicError("Could not verify ignore status. Try again.");
      return;
    }
    if (ignoredEither) {
      declineHidden();
      return;
    }
    // Cancel/end/decline during the await — do not start a solo call.
    if (
      isRingDeclined(invite.conversationId) ||
      incomingRef.current?.conversationId !== invite.conversationId ||
      connectionRef.current ||
      voiceBusyRef.current
    ) {
      return;
    }
    // Re-read session immediately before joinMesh so a cancelled call isn't recreated.
    const { data: stillLive, error: stillLiveError } = await createClient()
      .from("dm_call_sessions")
      .select("conversation_id")
      .eq("conversation_id", invite.conversationId)
      .eq("started_by", invite.fromUserId)
      .maybeSingle();
    if (stillLiveError) {
      setMicError("Could not answer. Try again.");
      return;
    }
    if (
      !stillLive ||
      isRingDeclined(invite.conversationId) ||
      incomingRef.current?.conversationId !== invite.conversationId ||
      connectionRef.current ||
      outgoingRef.current ||
      voiceBusyRef.current
    ) {
      if (!stillLive) {
        stopIncomingAlerts();
        clearDeclinedRing(invite.conversationId);
        setIncoming(null);
      }
      return;
    }
    const { data: callerSeat, error: callerSeatError } = await createClient()
      .from("dm_call_participants")
      .select("user_id, updated_at, joined_at")
      .eq("conversation_id", invite.conversationId)
      .eq("user_id", invite.fromUserId)
      .maybeSingle();
    if (callerSeatError) {
      setMicError("Could not answer. Try again.");
      return;
    }
    if (!callSeatIsFresh(callerSeat)) {
      stopIncomingAlerts();
      setIncoming(null);
      return;
    }
    stopIncomingAlerts();
    incomingRef.current = null;
    setIncoming(null);
    clearDeclinedRing(invite.conversationId);
    clearRingTimer();
    const joined = await joinMesh({
      conversationId: invite.conversationId,
      label: invite.fromUsername,
      withVideo: invite.withVideo,
      isGroup: false,
      peerUserIds: [invite.fromUserId],
      peerNames: { [invite.fromUserId]: invite.fromUsername },
      createSession: false,
    });
    if (joined && mini?.allowed) {
      mini.setPath(messengerDmPath(invite.conversationId));
      mini.openPanel();
    }
    if (joined) {
      const joinGen = sessionGenRef.current;
      window.setTimeout(() => {
        if (joinGen !== sessionGenRef.current) return;
        if (
          connectionRef.current?.conversationId === invite.conversationId &&
          !callJoinedPeersRef.current.has(invite.fromUserId)
        ) {
          ghostJoinIdsRef.current.add(invite.conversationId);
          void (async () => {
            await leaveCall();
            await reclaimGhostCall(invite.conversationId);
            await startCallRef.current?.({
              conversationId: invite.conversationId,
              label: invite.fromUsername,
              peerUserIds: [invite.fromUserId],
              peerNames: { [invite.fromUserId]: invite.fromUsername },
              isGroup: false,
              withVideo: invite.withVideo,
            });
          })();
        }
      }, 15_000);
    }
    if (!joined) {
      void recoverMissedInvites();
    }
    } finally {
      callOpBusyRef.current = false;
    }
  }, [clearDeclinedRing, clearRingTimer, incoming, isRingDeclined, joinMesh, markRingDeclined, mini, stopIncomingAlerts, user, waitForCallLists]);

  const declineCall = useCallback(() => {
    if (callOpBusyRef.current || joiningConversationIdRef.current) return;
    const invite = incomingRef.current;
    stopIncomingAlerts();
    if (!invite || !user) {
      incomingRef.current = null;
      setIncoming(null);
      return;
    }
    markRingDeclined(invite.conversationId);
    const declinePayload: CtrlPayload = {
      kind: "decline",
      from: user.id,
      conversationId: invite.conversationId,
    };
    void broadcastCtrl(invite.conversationId, declinePayload);
    void broadcastInbox(invite.fromUserId, declinePayload);
    void reclaimGhostCall(invite.conversationId);
    setIncoming(null);
  }, [markRingDeclined, stopIncomingAlerts, user]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      if (prev && micLostRef.current) {
        const session = sessionRef.current;
        session?.setMuted(false);
        window.setTimeout(() => {
          if (!sessionRef.current?.hasLiveMicrophone()) {
            sessionRef.current?.setMuted(true);
            mutedRef.current = true;
            setMuted(true);
            return;
          }
          micLostRef.current = false;
          setMicError(null);
          mutedRef.current = false;
          setMuted(false);
          deafenedRef.current = false;
          setDeafened(false);
          sessionRef.current?.setDeafened(false);
          playSound("unmute");
        }, 250);
        return true;
      }
      const next = !prev;
      mutedRef.current = next;
      muteLinkedRef.current = false;
      sessionRef.current?.setMuted(next);
      if (!next && deafenedRef.current) {
        deafenedRef.current = false;
        setDeafened(false);
        sessionRef.current?.setDeafened(false);
      }
      playSound(next ? "mute" : "unmute");
      return next;
    });
  }, []);

  const toggleDeafen = useCallback(() => {
    setDeafened((prev) => {
      const next = !prev;
      sessionRef.current?.setDeafened(next);
      playSound(next ? "deafen" : "undeafen");
      if (next) {
        // Deafen implies mute (Discord-style); remember if mute was linked.
        muteLinkedRef.current = !mutedRef.current;
        setMuted(true);
        mutedRef.current = true;
        sessionRef.current?.setMuted(true);
      } else if (muteLinkedRef.current) {
        muteLinkedRef.current = false;
        if (micLostRef.current || !sessionRef.current?.hasLiveMicrophone()) {
          micLostRef.current = true;
          setMuted(true);
          mutedRef.current = true;
          sessionRef.current?.setMuted(true);
        } else {
          setMuted(false);
          mutedRef.current = false;
          sessionRef.current?.setMuted(false);
        }
      }
      // else: was muted before deafen — stay muted
      return next;
    });
  }, []);

  const mediaFlagWriteRef = useRef(Promise.resolve());
  const persistMediaFlags = useCallback(
    async (camera: boolean, screen: boolean) => {
      const startedConn = connectionRef.current;
      const startedGen = sessionGenRef.current;
      const write = mediaFlagWriteRef.current.then(async () => {
        const conn = startedConn;
        if (!conn || !user) return;
        if (
          startedGen !== sessionGenRef.current ||
          connectionRef.current?.conversationId !== conn.conversationId
        ) {
          return;
        }
        let nextCamera = camera;
        let nextScreen = screen;
        if (
          nextCamera &&
          !cameraOnRef.current &&
          !cameraQualityPendingRef.current
        ) {
          nextCamera = false;
        }
        if (
          nextScreen &&
          !screenSharingRef.current &&
          !screenQualityPendingRef.current
        ) {
          nextScreen = false;
        }
        await supabaseFlags(conn.conversationId, user.id, nextCamera, nextScreen);
        if (
          startedGen !== sessionGenRef.current ||
          connectionRef.current?.conversationId !== conn.conversationId
        ) {
          const live = connectionRef.current;
          if (live && live.conversationId === conn.conversationId) {
            await supabaseFlags(
              live.conversationId,
              user.id,
              cameraOnRef.current || cameraQualityPendingRef.current,
              screenSharingRef.current || screenQualityPendingRef.current,
            );
          }
        }
      });
      mediaFlagWriteRef.current = write.then(
        () => undefined,
        () => undefined,
      );
      await write;
    },
    [user],
  );
  persistMediaFlagsRef.current = persistMediaFlags;

  async function supabaseFlags(
    conversationId: string,
    userId: string,
    camera: boolean,
    screen: boolean,
  ) {
    const supabase = createClient();
    await supabase
      .from("dm_call_participants")
      .update({ camera_on: camera, screen_on: screen })
      .eq("conversation_id", conversationId)
      .eq("user_id", userId);
  }

  const cameraStartPendingRef = useRef(false);

  const toggleCamera = useCallback(async () => {
    if (!sessionRef.current) return;
    if (cameraStartPendingRef.current || cameraQualityPendingRef.current) return;
    cameraStartPendingRef.current = true;
    try {
      if (cameraOnRef.current) {
        await sessionRef.current.setCameraEnabled(false);
        await persistMediaFlags(false, screenSharingRef.current);
        return;
      }
      const activeSession = sessionRef.current;
      const startedQuality = mediaQualityRef.current.cameraQuality;
      const stream = await activeSession.setCameraEnabled(true, {
        quality: startedQuality,
      });
      if (!stream) {
        setMicError("Camera failed to start.");
        return;
      }
      if (sessionRef.current !== activeSession || !connectionRef.current) {
        await activeSession.setCameraEnabled(false);
        return;
      }
      setMicError(null);
      cameraOnRef.current = true;
      await persistMediaFlags(true, screenSharingRef.current);
      if (mediaQualityRef.current.cameraQuality !== startedQuality) {
        void setCameraQualityRef.current(mediaQualityRef.current.cameraQuality);
      }
    } finally {
      cameraStartPendingRef.current = false;
    }
  }, [persistMediaFlags]);

  const screenSharePendingRef = useRef(false);

  const toggleScreenShare = useCallback(async () => {
    if (!sessionRef.current) return;
    if (screenQualityPendingRef.current) return;
    if (screenSharingRef.current) {
      playSound("screenshare-stop");
      await sessionRef.current.setScreenShareEnabled(false);
      await persistMediaFlags(cameraOnRef.current, false);
      return;
    }
    if (screenSharePendingRef.current) return;
    screenSharePendingRef.current = true;
    try {
      const activeSession = sessionRef.current;
      const startedQuality = mediaQualityRef.current.screenQuality;
      const stream = await activeSession.setScreenShareEnabled(true, {
        quality: startedQuality,
      });
      if (!stream) return;
      if (sessionRef.current !== activeSession || !connectionRef.current) {
        await activeSession.setScreenShareEnabled(false);
        return;
      }
      playSound("screenshare-start");
      setMicError(null);
      screenSharingRef.current = true;
      await persistMediaFlags(cameraOnRef.current, true);
      if (mediaQualityRef.current.screenQuality !== startedQuality) {
        void setScreenQualityRef.current(mediaQualityRef.current.screenQuality);
      }
    } finally {
      screenSharePendingRef.current = false;
    }
  }, [persistMediaFlags]);

  const setCameraQuality = useCallback(
    async (quality: CameraQualityId) => {
      mediaQuality.setCameraQuality(quality);
      const session = sessionRef.current;
      if (!session) return;
      session.setMediaQualityPrefs({ cameraQuality: quality });
      if (!cameraOnRef.current && !cameraQualityPendingRef.current) return;
      if (cameraQualityPendingRef.current) return;
      cameraQualityPendingRef.current = true;
      const gen = sessionGenRef.current;
      try {
        let applied = quality;
        while (true) {
          const stream = await session.applyCameraQuality(applied);
          if (
            sessionRef.current !== session ||
            sessionGenRef.current !== gen ||
            !connectionRef.current
          ) {
            await session.setCameraEnabled(false);
            return;
          }
          const latest = mediaQualityRef.current.cameraQuality;
          if (latest !== applied) {
            applied = latest;
            session.setMediaQualityPrefs({ cameraQuality: latest });
            continue;
          }
          if (!stream) {
            setMicError("Couldn't apply camera quality.");
            cameraOnRef.current = false;
            setCameraOn(false);
            setLocalVideoStream(null);
          } else {
            cameraOnRef.current = true;
            await persistMediaFlagsRef.current?.(true, screenSharingRef.current);
          }
          break;
        }
      } finally {
        cameraQualityPendingRef.current = false;
        if (!cameraOnRef.current) {
          setCameraOn(false);
          void persistMediaFlagsRef.current?.(false, screenSharingRef.current);
        }
      }
    },
    [mediaQuality],
  );

  const setScreenQuality = useCallback(
    async (quality: ScreenQualityId) => {
      mediaQuality.setScreenQuality(quality);
      const session = sessionRef.current;
      if (!session) return;
      session.setMediaQualityPrefs({ screenQuality: quality });
      if (!screenSharingRef.current && !screenQualityPendingRef.current) return;
      if (screenQualityPendingRef.current) return;
      screenQualityPendingRef.current = true;
      const gen = sessionGenRef.current;
      try {
        let applied = quality;
        while (true) {
          const stream = await session.applyScreenShareSettings({
            quality: applied,
          });
          if (
            sessionRef.current !== session ||
            sessionGenRef.current !== gen ||
            !connectionRef.current
          ) {
            return;
          }
          const latest = mediaQualityRef.current.screenQuality;
          if (latest !== applied) {
            applied = latest;
            session.setMediaQualityPrefs({ screenQuality: latest });
            continue;
          }
          if (stream) {
            playSound("screenshare-start");
            setMicError(null);
            screenSharingRef.current = true;
            await persistMediaFlags(cameraOnRef.current, true);
          } else {
            screenSharingRef.current = false;
            setScreenSharing(false);
            setLocalScreenStream(null);
            await persistMediaFlags(cameraOnRef.current, false);
          }
          break;
        }
      } finally {
        screenQualityPendingRef.current = false;
        if (!screenSharingRef.current) {
          setScreenSharing(false);
          void persistMediaFlags(cameraOnRef.current, false);
        }
      }
    },
    [mediaQuality, persistMediaFlags],
  );
  setCameraQualityRef.current = setCameraQuality;
  setScreenQualityRef.current = setScreenQuality;

  const watchConversation = useCallback((conversationId: string | null) => {
    setWatchId(conversationId);
  }, []);

  const openCallsRequestRef = useRef(0);
  const callJoinedPeersRef = useRef(new Set<string>());
  const refreshOpenCalls = useCallback(async (conversationIds: string[]) => {
    if (conversationIds.length > 0 && userIdRef.current) {
      await createClient().rpc("cleanup_stale_dm_calls" as never);
    }
    const requestId = ++openCallsRequestRef.current;
    if (conversationIds.length === 0) {
      if (requestId === openCallsRequestRef.current) setOpenCalls({});
      return;
    }
    const supabase = createClient();
    const { data: sessions, error: sessionsError } = await supabase
      .from("dm_call_sessions")
      .select("conversation_id, with_video, started_by, created_at")
      .in("conversation_id", conversationIds);
    if (requestId !== openCallsRequestRef.current) return;
    const { data: parts, error: partsError } = await supabase
      .from("dm_call_participants")
      .select("conversation_id, updated_at, joined_at")
      .in("conversation_id", conversationIds);
    if (requestId !== openCallsRequestRef.current) return;
    if (sessionsError || partsError) return;
    const freshAfter = Date.now() - CALL_LIVE_SEAT_FRESH_MS;
    const counts = new Map<string, number>();
    for (const row of parts ?? []) {
      const stamped = Date.parse(row.updated_at || row.joined_at || "");
      if (Number.isNaN(stamped) || stamped < freshAfter) continue;
      counts.set(row.conversation_id, (counts.get(row.conversation_id) ?? 0) + 1);
    }
    const next: Record<string, OpenCallInfo> = {};
    for (const session of sessions ?? []) {
      const participantCount = counts.get(session.conversation_id) ?? 0;
      if (participantCount === 0) continue;
      if (isRingDeclined(session.conversation_id, session.created_at)) continue;
      next[session.conversation_id] = {
        conversationId: session.conversation_id,
        withVideo: session.with_video,
        participantCount,
        startedBy: session.started_by,
      };
    }
    setOpenCalls(next);
  }, [isRingDeclined]);

  const handleCtrlMessage = useCallback(
    (msg: CtrlPayload) => {
      if (!user || !msg || msg.from === user.id) return;

      if (msg.kind === "invite") {
        if (isRingDeclined(msg.conversationId)) {
          void (async () => {
            const { data: liveSession } = await createClient()
              .from("dm_call_sessions")
              .select("created_at")
              .eq("conversation_id", msg.conversationId)
              .maybeSingle();
            if (
              liveSession &&
              isRingDeclined(msg.conversationId, liveSession.created_at)
            ) {
              return;
            }
            if (!liveSession) {
              clearDeclinedRing(msg.conversationId);
              return;
            }
            clearDeclinedRing(msg.conversationId);
            handleCtrlMessageRef.current?.(msg);
          })();
          return;
        }
        const declineBusyOrHidden = () => {
          const uid = userIdRef.current;
          if (!uid) return;
          const declinePayload: CtrlPayload = {
            kind: "decline",
            from: uid,
            conversationId: msg.conversationId,
          };
          void broadcastCtrl(msg.conversationId, declinePayload);
          void broadcastInbox(msg.from, declinePayload);
        };
        // Already in a DM call or server voice — decline so caller stops ringing.
        // A resend for the call we just answered must not hang us up.
        if (connectionRef.current?.conversationId === msg.conversationId) {
          return;
        }
        // Answer is in flight: connectionRef is not painted yet.
        if (
          joiningConversationIdRef.current === msg.conversationId ||
          callOpBusyRef.current
        ) {
          return;
        }
        if (connectionRef.current || voiceBusyRef.current) {
          declineBusyOrHidden();
          return;
        }
        if (
          (incomingRef.current &&
            incomingRef.current.conversationId !== msg.conversationId) ||
          (outgoingRef.current &&
            outgoingRef.current.conversationId !== msg.conversationId)
        ) {
          declineBusyOrHidden();
          return;
        }
        if (!listsReadyRef.current) {
          return;
        }
        if (
          isBlockedRef.current?.(msg.from) ||
          isIgnoredRef.current?.(msg.from)
        ) {
          declineBusyOrHidden();
          return;
        }
        if (
          pendingIncomingRef.current &&
          pendingIncomingRef.current !== msg.conversationId
        ) {
          declineBusyOrHidden();
          return;
        }
        // Invite resends every 2.5s — ignore duplicates for the active ring.
        if (incomingRef.current?.conversationId === msg.conversationId) {
          return;
        }
        pendingIncomingRef.current = msg.conversationId;
        void (async () => {
          try {
            const supabase = createClient();
            const { data: sender } = await supabase
              .from("dm_participants")
              .select("user_id")
              .eq("conversation_id", msg.conversationId)
              .eq("user_id", msg.from)
              .maybeSingle();
            if (!sender) {
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            // Require a real call session started by the claimed caller.
            const { data: session } = await supabase
              .from("dm_call_sessions")
              .select("started_by")
              .eq("conversation_id", msg.conversationId)
              .maybeSingle();
            if (!session || session.started_by !== msg.from) {
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            const { data: convo } = await supabase
              .from("dm_conversations")
              .select("is_group")
              .eq("id", msg.conversationId)
              .maybeSingle();
            if (!convo || convo.is_group) {
              // Group calls are joined from the banner, never a 1:1 ring modal.
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            const { data: profile } = await supabase
              .from("profiles")
              .select("username")
              .eq("id", msg.from)
              .maybeSingle();
            const { blockedByThem, error: blockErr } = await loadIsBlockedBy(msg.from);
            const busyElsewhere =
              (incomingRef.current &&
                incomingRef.current.conversationId !== msg.conversationId) ||
              (outgoingRef.current &&
                outgoingRef.current.conversationId !== msg.conversationId) ||
              (pendingIncomingRef.current &&
                pendingIncomingRef.current !== msg.conversationId);
            if ((!blockErr && blockedByThem) || busyElsewhere) {
              declineBusyOrHidden();
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            if (blockErr) {
              // Transient RPC error: do not auto-decline a real incoming call.
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            if (
              connectionRef.current?.conversationId === msg.conversationId ||
              joiningConversationIdRef.current === msg.conversationId ||
              callOpBusyRef.current
            ) {
              // Answer already in flight for this ring. A resend must not
              // decline the call or paint the incoming modal again.
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            if (connectionRef.current || voiceBusyRef.current) {
              declineBusyOrHidden();
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            // Re-check session right before showing modal so a cancel during awaits isn't resurrected.
            const { data: stillLive, error: stillLiveError } = await supabase
              .from("dm_call_sessions")
              .select("conversation_id, created_at")
              .eq("conversation_id", msg.conversationId)
              .eq("started_by", msg.from)
              .maybeSingle();
            if (stillLiveError) {
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            if (!stillLive) {
              clearDeclinedRing(msg.conversationId);
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            const { data: callerSeat } = await supabase
              .from("dm_call_participants")
              .select("user_id, updated_at, joined_at")
              .eq("conversation_id", msg.conversationId)
              .eq("user_id", msg.from)
              .maybeSingle();
            if (!callSeatIsFresh(callerSeat)) {
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            if (isRingDeclined(msg.conversationId, stillLive.created_at)) {
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            const { data: ignoredEither, error: ignoreErr } = await supabase.rpc(
              "are_users_ignored",
              { a: user.id, b: msg.from },
            );
            if (ignoreErr || ignoredEither) {
              declineBusyOrHidden();
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            const nextIncoming = {
              conversationId: msg.conversationId,
              fromUserId: msg.from,
              fromUsername: profile?.username || "Someone",
              withVideo: msg.withVideo,
              label: msg.label,
            };
            incomingRef.current = nextIncoming;
            if (
              incomingRef.current &&
              incomingRef.current.conversationId !== msg.conversationId
            ) {
              declineBusyOrHidden();
              if (pendingIncomingRef.current === msg.conversationId) {
                pendingIncomingRef.current = null;
              }
              return;
            }
            setIncoming((prev) => {
              if (prev?.conversationId === msg.conversationId) return prev;
              if (prev && prev.conversationId !== msg.conversationId) return prev;
              return nextIncoming;
            });
            if (pendingIncomingRef.current === msg.conversationId) {
              pendingIncomingRef.current = null;
            }
          } catch {
            if (pendingIncomingRef.current === msg.conversationId) {
              pendingIncomingRef.current = null;
            }
          }
        })();
        return;
      }

      if (msg.kind === "decline") {
        // Only the intended callee can end the outgoing ring, and only before
        // they have a live seat. A late decline must not drop an answered call.
        if (
          outgoingRef.current?.conversationId === msg.conversationId &&
          msg.from === outgoingRef.current.peerUserId
        ) {
          void (async () => {
            const supabase = createClient();
            const { data: seat, error: seatError } = await supabase
              .from("dm_call_participants")
              .select("user_id")
              .eq("conversation_id", msg.conversationId)
              .eq("user_id", msg.from)
              .maybeSingle();
            if (seatError || seat) return;
            if (
              outgoingRef.current?.conversationId !== msg.conversationId ||
              callJoinedPeersRef.current.has(msg.from)
            ) {
              return;
            }
            clearRingTimer();
            setOutgoing(null);
            void leaveCall();
          })();
        }
        return;
      }

      if (msg.kind === "left") {
        // Broadcast is a hint — confirm the peer seat is actually gone.
        void (async () => {
          const supabase = createClient();
          const { data: seat, error: seatError } = await supabase
            .from("dm_call_participants")
            .select("user_id")
            .eq("conversation_id", msg.conversationId)
            .eq("user_id", msg.from)
            .maybeSingle();
          if (seatError || seat) return;
          const { count } = await supabase
            .from("dm_call_participants")
            .select("user_id", { count: "exact", head: true })
            .eq("conversation_id", msg.conversationId);
          openCallsRequestRef.current += 1;
          setConnection((prev) =>
            prev && prev.conversationId === msg.conversationId
              ? {
                  ...prev,
                  participantIds: prev.participantIds.filter(
                    (id) => id !== msg.from,
                  ),
                  peerUserIds: prev.peerUserIds.filter((id) => id !== msg.from),
                }
              : prev,
          );
          setOpenCalls((prev) => {
            const cur = prev[msg.conversationId];
            if (!cur) return prev;
            const nextCount = count ?? 0;
            if (nextCount <= 0) {
              const next = { ...prev };
              delete next[msg.conversationId];
              return next;
            }
            return {
              ...prev,
              [msg.conversationId]: { ...cur, participantCount: nextCount },
            };
          });
        })();
        return;
      }

      if (msg.kind === "cancel" || msg.kind === "end") {
        // Verify before dismissing an active incoming ring so a spoofed broadcast
        // cannot silently hide a real call.
        const currentIncoming = incomingRef.current;
        if (
          currentIncoming?.conversationId === msg.conversationId &&
          msg.from === currentIncoming.fromUserId
        ) {
          void (async () => {
            const supabase = createClient();
            const { data: session, error: sessionError } = await supabase
              .from("dm_call_sessions")
              .select("conversation_id")
              .eq("conversation_id", msg.conversationId)
              .maybeSingle();
            if (sessionError) return;
            if (!session) {
              clearDeclinedRing(msg.conversationId);
              incomingRef.current =
                incomingRef.current?.conversationId === msg.conversationId
                  ? null
                  : incomingRef.current;
              setIncoming((prev) =>
                prev?.conversationId === msg.conversationId ? null : prev,
              );
            }
          })();
        } else {
          void (async () => {
            const { data: session, error: sessionError } = await createClient()
              .from("dm_call_sessions")
              .select("conversation_id")
              .eq("conversation_id", msg.conversationId)
              .maybeSingle();
            if (sessionError || session) return;
            clearDeclinedRing(msg.conversationId);
          })();
        }
        const active = connectionRef.current;
        // Group peers may still send legacy "end" — treat as a single leave.
        if (
          msg.kind === "end" &&
          active?.isGroup &&
          active.conversationId === msg.conversationId
        ) {
          void (async () => {
            const supabase = createClient();
            const { data: seat, error: seatError } = await supabase
              .from("dm_call_participants")
              .select("user_id")
              .eq("conversation_id", msg.conversationId)
              .eq("user_id", msg.from)
              .maybeSingle();
            if (seatError || seat) return;
            const { count } = await supabase
              .from("dm_call_participants")
              .select("user_id", { count: "exact", head: true })
              .eq("conversation_id", msg.conversationId);
            openCallsRequestRef.current += 1;
            setConnection((prev) =>
              prev && prev.conversationId === msg.conversationId
                ? {
                    ...prev,
                    participantIds: prev.participantIds.filter(
                      (id) => id !== msg.from,
                    ),
                    peerUserIds: prev.peerUserIds.filter(
                      (id) => id !== msg.from,
                    ),
                  }
                : prev,
            );
            setOpenCalls((prev) => {
              const cur = prev[msg.conversationId];
              if (!cur) return prev;
              const nextCount = count ?? 0;
              if (nextCount <= 0) {
                const next = { ...prev };
                delete next[msg.conversationId];
                return next;
              }
              return {
                ...prev,
                [msg.conversationId]: { ...cur, participantCount: nextCount },
              };
            });
          })();
          return;
        }
        // 1:1 cancel/end or group cancel: hang up only when the session is gone
        // (or, for cancel of an outgoing ring, the claimed caller matches).
        void (async () => {
          const supabase = createClient();
          if (
            msg.kind === "cancel" &&
            outgoingRef.current?.conversationId === msg.conversationId &&
            msg.from !== outgoingRef.current.peerUserId &&
            msg.from !== userIdRef.current
          ) {
            // Spoofed cancel from a third party — ignore.
            return;
          }
          const { data: session, error: sessionError } = await supabase
            .from("dm_call_sessions")
            .select("conversation_id, started_by")
            .eq("conversation_id", msg.conversationId)
            .maybeSingle();
          if (sessionError) return;
          const activeConn = connectionRef.current;
          const stillActive =
            activeConn?.conversationId === msg.conversationId;
          if (session && stillActive && msg.kind === "end") {
            // Confirm sender's seat is actually gone (retry once for tiny races).
            const expectedPeer =
              activeConn.peerUserIds.find((id) => id !== userIdRef.current) ??
              null;
            if (!activeConn.isGroup && msg.from !== expectedPeer) return;
            let { data: seat, error: seatError } = await supabase
              .from("dm_call_participants")
              .select("user_id")
              .eq("conversation_id", msg.conversationId)
              .eq("user_id", msg.from)
              .maybeSingle();
            if (seatError) return;
            if (seat) {
              await new Promise((r) => window.setTimeout(r, 200));
              ({ data: seat, error: seatError } = await supabase
                .from("dm_call_participants")
                .select("user_id")
                .eq("conversation_id", msg.conversationId)
                .eq("user_id", msg.from)
                .maybeSingle());
            }
            if (seatError || seat) return;
            // In a 1:1 call, when the other person leaves, end the call for us too.
            if (!activeConn.isGroup) {
              openCallsRequestRef.current += 1;
              setOpenCalls((prev) => {
                if (!(msg.conversationId in prev)) return prev;
                const next = { ...prev };
                delete next[msg.conversationId];
                return next;
              });
              void leaveCall();
              return;
            }
            openCallsRequestRef.current += 1;
            setConnection((prev) =>
              prev && prev.conversationId === msg.conversationId
                ? {
                    ...prev,
                    participantIds: prev.participantIds.filter(
                      (id) => id !== msg.from,
                    ),
                    peerUserIds: prev.peerUserIds.filter(
                      (id) => id !== msg.from,
                    ),
                  }
                : prev,
            );
            return;
          }
          if (session && msg.kind === "cancel") {
            // Real cancel deletes the session before broadcasting. A cancel
            // while the session is still live is a spoof or a stale race —
            // do not hang up an answered call, including when the payload
            // claims the original caller.
            return;
          }
          openCallsRequestRef.current += 1;
          setOpenCalls((prev) => {
            if (!(msg.conversationId in prev)) return prev;
            const next = { ...prev };
            delete next[msg.conversationId];
            return next;
          });
          if (
            connectionRef.current?.conversationId === msg.conversationId ||
            outgoingRef.current?.conversationId === msg.conversationId
          ) {
            void leaveCall();
          }
        })();
        return;
      }

      if (msg.kind === "joined") {
        // Broadcast is a hint — confirm the peer is actually seated in this call
        // before clearing an outgoing ring or updating participants.
        void (async () => {
          if (!msg.from || msg.from === userIdRef.current) return;
          const supabase = createClient();
          const { data: seat } = await supabase
            .from("dm_call_participants")
            .select("user_id")
            .eq("conversation_id", msg.conversationId)
            .eq("user_id", msg.from)
            .maybeSingle();
          if (!seat) return;
          const ring = outgoingRef.current;
          if (
            ring &&
            ring.conversationId === msg.conversationId &&
            ring.peerUserId === msg.from
          ) {
            clearRingTimer();
            setOutgoing(null);
          }
          setConnection((prev) =>
            prev && prev.conversationId === msg.conversationId
              ? {
                  ...prev,
                  participantIds: [
                    ...new Set([...prev.participantIds, msg.from]),
                  ],
                  peerUserIds: [
                    ...new Set([...prev.peerUserIds, msg.from]),
                  ].filter((id) => id !== user?.id),
                }
              : prev,
          );
        })();
        // LiveKit SFU: remote joins appear via ParticipantConnected — no mesh hello.
      }
    },
    [clearDeclinedRing, clearRingTimer, isRingDeclined, leaveCall, user],
  );

  useEffect(() => {
    if (!incoming || connection) {
      stopIncomingAlerts();
      return;
    }
    closeVoiceMenu();
    startIncomingAlerts(incoming.fromUsername);
    return () => {
      stopIncomingAlerts();
    };
  }, [incoming, connection, startIncomingAlerts, stopIncomingAlerts]);

  const incomingDialogRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(!!incoming && !connection, declineCall);
  useFocusTrap(!!incoming && !connection, incomingDialogRef);

  // Mute blocked/ignored peers in group calls; hang up 1:1 when either side blocks/ignores.
  useEffect(() => {
    const active = connectionRef.current;
    const muteIds = [
      ...new Set([...blockedIds, ...ignoredIds]),
    ];
    applyEffectiveCallMutes();
    if (!active) return;
    if (active.isGroup) {
      // Also re-check inbound blocks for seated peers.
      const gen = sessionGenRef.current;
      void (async () => {
        const inbound: string[] = [];
        for (const peerId of active.peerUserIds) {
          if (muteIds.includes(peerId)) {
            tempMutedPeerIdsRef.current.delete(peerId);
            continue;
          }
          const { blockedByThem, error } = await loadIsBlockedBy(peerId);
          if (gen !== sessionGenRef.current) return;
          if (error) {
            tempMutedPeerIdsRef.current.add(peerId);
            if (inboundBlockedRef.current.includes(peerId)) inbound.push(peerId);
            continue;
          }
          tempMutedPeerIdsRef.current.delete(peerId);
          if (blockedByThem) inbound.push(peerId);
        }
        inboundBlockedRef.current = inbound;
        applyEffectiveCallMutes();
      })();
      return;
    }
    const peerId = active.peerUserIds[0];
    if (!peerId) return;
    if (isBlocked(peerId) || isIgnored(peerId)) {
      void leaveCall();
      return;
    }
    const gen = sessionGenRef.current;
    void (async () => {
      const { blockedByThem, error } = await loadIsBlockedBy(peerId);
      if (gen !== sessionGenRef.current) return;
      if (error) {
        // Transient RPC failure: fail closed on audio via shared tempMutedPeerIdsRef.
        tempMutedPeerIdsRef.current.add(peerId);
        applyEffectiveCallMutes();
        return;
      }
      tempMutedPeerIdsRef.current.delete(peerId);
      applyEffectiveCallMutes();
      if (blockedByThem && connectionRef.current?.conversationId === active.conversationId) {
        void leaveCall();
      }
    })();
  }, [blockedIds, ignoredIds, isBlocked, isIgnored, leaveCall, connection]);

  useEffect(() => {
    const invite = incoming;
    if (!invite) return;
    const peerId = invite.fromUserId;
    if (!peerId) return;
    if (isBlocked(peerId) || isIgnored(peerId)) {
      stopIncomingAlerts();
      if (user) {
        const declinePayload: CtrlPayload = {
          kind: "decline",
          from: user.id,
          conversationId: invite.conversationId,
        };
        void broadcastCtrl(invite.conversationId, declinePayload);
        void broadcastInbox(peerId, declinePayload);
      }
      markRingDeclined(invite.conversationId);
      setIncoming(null);
    }
  }, [incoming, isBlocked, isIgnored, blockedIds, ignoredIds, markRingDeclined, stopIncomingAlerts, user]);

  // Keep dm_call_participants heartbeat fresh while in a call; sweep crashed seats.
  useEffect(() => {
    if (!connection || !user) return;
    const convId = connection.conversationId;
    const uid = user.id;
    const supabase = createClient();
    const beat = async () => {
      const { data: row, error: beatErr } = await supabase
        .from("dm_call_participants")
        .update({ updated_at: new Date().toISOString() } as never)
        .eq("conversation_id", convId)
        .eq("user_id", uid)
        .select("user_id")
        .maybeSingle();
      if (connectionRef.current?.conversationId !== convId) return;
      if (beatErr || !row) {
        // Update error (hidden DM / RLS) or zero rows — confirm the seat, then leave.
        const { data: seat, error: seatError } = await supabase
          .from("dm_call_participants")
          .select("user_id")
          .eq("conversation_id", convId)
          .eq("user_id", uid)
          .maybeSingle();
        if (connectionRef.current?.conversationId !== convId) return;
        if (seatError) return;
        if (!seat) {
          void leaveCallRef.current();
          return;
        }
      }
      // Caller reload can drop their seat while the callee is already connected.
      // 1:1 auto-end only runs after the peer had joined LiveKit.
      const active = connectionRef.current;
      const peerId = active && !active.isGroup ? active.peerUserIds[0] : null;
      if (peerId && !outgoingRef.current) {
        const { data: peerSeat, error: peerError } = await supabase
          .from("dm_call_participants")
          .select("user_id, updated_at, joined_at")
          .eq("conversation_id", convId)
          .eq("user_id", peerId)
          .maybeSingle();
        if (connectionRef.current?.conversationId !== convId) return;
        if (!peerError && (!peerSeat || !callSeatIsFresh(peerSeat, CALL_LIVE_SEAT_FRESH_MS))) {
          if (callJoinedPeersRef.current.has(peerId)) return;
          void leaveCallRef.current();
        }
      }
    };
    void beat();
    const timer = window.setInterval(() => void beat(), 25_000);
    function onWake() {
      if (document.visibilityState === "hidden") return;
      void beat();
    }
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [connection?.conversationId, user?.id, connection, user]);

  // Callee-side safety timeout: stop ringing if caller's cancel was lost.
  useEffect(() => {
    if (!incoming) return;
    const convId = incoming.conversationId;
    const timer = window.setTimeout(() => {
      if (incomingRef.current?.conversationId === convId) {
        stopIncomingAlerts();
        markRingDeclined(convId);
        setIncoming(null);
      }
    }, 45_000);
    const peerId = incoming.fromUserId;
    const poll = window.setInterval(() => {
      const uid = userIdRef.current;
      if (!uid || incomingRef.current?.conversationId !== convId) return;
      void (async () => {
        const { data: ignoredEither, error } = await createClient().rpc(
          "are_users_ignored",
          { a: uid, b: peerId },
        );
        if (incomingRef.current?.conversationId !== convId) return;
        const { data: session } = await createClient()
          .from("dm_call_sessions")
          .select("conversation_id")
          .eq("conversation_id", convId)
          .maybeSingle();
        const { data: callerSeat } = await createClient()
          .from("dm_call_participants")
          .select("user_id, updated_at, joined_at")
          .eq("conversation_id", convId)
          .eq("user_id", peerId)
          .maybeSingle();
        if (incomingRef.current?.conversationId !== convId) return;
        if (!session || !callSeatIsFresh(callerSeat) || (!error && ignoredEither)) {
          stopIncomingAlerts();
          if (!session) clearDeclinedRing(convId);
          else if (!error && ignoredEither) markRingDeclined(convId);
          if (userIdRef.current) {
            const declinePayload: CtrlPayload = {
              kind: "decline",
              from: userIdRef.current,
              conversationId: convId,
            };
            void broadcastCtrl(convId, declinePayload);
            void broadcastInbox(peerId, declinePayload);
          }
          incomingRef.current = null;
          setIncoming(null);
        }
      })();
    }, 5_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(poll);
    };
  }, [clearDeclinedRing, incoming, markRingDeclined, stopIncomingAlerts]);

  // Re-check inbound blocks while a call is live (group mute / 1:1 hangup).
  useEffect(() => {
    if (!connection || !user) return;
    let cancelled = false;
    let scanGen = 0;

    const supabase = createClient();
    async function rescan() {
      const gen = ++scanGen;
      const active = connectionRef.current;
      if (!active) return;
      const muteIds = [
        ...new Set([...blockedIdsRef.current, ...ignoredIdsRef.current]),
      ];
      const inbound: string[] = [];
      for (const peerId of active.peerUserIds) {
        if (muteIds.includes(peerId)) {
          tempMutedPeerIdsRef.current.delete(peerId);
          continue;
        }
        const { blockedByThem, error } = await loadIsBlockedBy(peerId);
        if (cancelled || gen !== scanGen) return;
        if (error) {
          tempMutedPeerIdsRef.current.add(peerId);
          if (inboundBlockedRef.current.includes(peerId)) inbound.push(peerId);
          continue;
        }
        const uid = userIdRef.current;
        if (!uid) return;
        const { data: ignoredEither, error: ignoreError } = await supabase.rpc(
          "are_users_ignored",
          { a: uid, b: peerId },
        );
        if (cancelled || gen !== scanGen) return;
        tempMutedPeerIdsRef.current.delete(peerId);
        if (ignoreError) {
          tempMutedPeerIdsRef.current.add(peerId);
          continue;
        }
        if (blockedByThem || ignoredEither) inbound.push(peerId);
      }
      if (cancelled || gen !== scanGen) return;
      inboundBlockedRef.current = inbound;
      applyEffectiveCallMutes();
      if (!active.isGroup) {
        const peerId = active.peerUserIds[0];
        if (
          peerId &&
          (inbound.includes(peerId) ||
            muteIds.includes(peerId)) &&
          connectionRef.current?.conversationId === active.conversationId
        ) {
          void leaveCall();
        }
      }
    }

    void rescan();
    const timer = window.setInterval(() => void rescan(), 5_000);
    const channel = supabase
      .channel(`call-inbound-blocks:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "blocked_users",
          filter: `blocked_id=eq.${user.id}`,
        },
        () => {
          const peers = connectionRef.current?.peerUserIds ?? [];
          for (const peerId of peers) {
            if (!peerId || peerId === userIdRef.current) continue;
            tempMutedPeerIdsRef.current.add(peerId);
          }
          applyEffectiveCallMutes();
          void rescan();
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [connection, user, blockedIds, ignoredIds, leaveCall]);

  /**
   * Background tabs often miss ephemeral invite broadcasts. When the user
   * returns, discover any still-ringing 1:1 call from the DB and show the modal.
   */
  const [callSignalEpoch, setCallSignalEpoch] = useState(0);

  const recoverMissedInvites = useCallback(async () => {
    if (!user) return;
    if (!listsReadyRef.current) return;
    if (
      connectionRef.current ||
      outgoingRef.current ||
      voiceBusyRef.current ||
      callOpBusyRef.current ||
      joiningConversationIdRef.current
    ) {
      return;
    }
    const supabase = createClient();
    if (incomingRef.current) {
      const existing = incomingRef.current;
      if (isRingDeclined(existing.conversationId)) {
        stopIncomingAlerts();
        incomingRef.current = null;
        setIncoming(null);
        return;
      }
      // Re-validate a stale modal: cancel / expire / block while backgrounded.
      if (
        isBlockedRef.current?.(existing.fromUserId) ||
        isIgnoredRef.current?.(existing.fromUserId)
      ) {
        stopIncomingAlerts();
        const uid = userIdRef.current;
        if (uid) {
          const declinePayload: CtrlPayload = {
            kind: "decline",
            from: uid,
            conversationId: existing.conversationId,
          };
          void broadcastCtrl(existing.conversationId, declinePayload);
          void broadcastInbox(existing.fromUserId, declinePayload);
        }
        markRingDeclined(existing.conversationId);
        setIncoming(null);
        return;
      }
      const { blockedByThem, error: blockErr } = await loadIsBlockedBy(existing.fromUserId);
      if (!blockErr && blockedByThem) {
        stopIncomingAlerts();
        const uid = userIdRef.current;
        if (uid) {
          const declinePayload: CtrlPayload = {
            kind: "decline",
            from: uid,
            conversationId: existing.conversationId,
          };
          void broadcastCtrl(existing.conversationId, declinePayload);
          void broadcastInbox(existing.fromUserId, declinePayload);
        }
        markRingDeclined(existing.conversationId);
        setIncoming(null);
        return;
      }
      const { data: stillRinging } = await supabase
        .from("dm_call_sessions")
        .select("conversation_id, updated_at, created_at")
        .eq("conversation_id", existing.conversationId)
        .eq("started_by", existing.fromUserId)
        .maybeSingle();
      const stamped = stillRinging
        ? Date.parse(stillRinging.updated_at || stillRinging.created_at)
        : NaN;
      const expired =
        !stillRinging ||
        (!Number.isNaN(stamped) &&
          stamped < Date.now() - (RING_TIMEOUT_MS + 8_000));
      const { data: callerSeat } = stillRinging
        ? await supabase
            .from("dm_call_participants")
            .select("user_id, updated_at, joined_at")
            .eq("conversation_id", existing.conversationId)
            .eq("user_id", existing.fromUserId)
            .maybeSingle()
        : { data: null };
      if (expired || !callSeatIsFresh(callerSeat)) {
        stopIncomingAlerts();
        if (!stillRinging) clearDeclinedRing(existing.conversationId);
        incomingRef.current = null;
        setIncoming(null);
        return;
      }
      startIncomingAlerts(existing.fromUsername);
      return;
    }

    const { data: mine } = await supabase
      .from("dm_participants")
      .select("conversation_id, hidden")
      .eq("user_id", user.id);
    const ids = [
      ...new Set(
        (mine ?? [])
          .filter((row) => row.hidden !== true)
          .map((row) => row.conversation_id),
      ),
    ];
    if (ids.length === 0) return;

    const { data: sessions } = await supabase
      .from("dm_call_sessions")
      .select("conversation_id, with_video, started_by, created_at, updated_at")
      .in("conversation_id", ids)
      .neq("started_by", user.id);
    if (!sessions?.length) return;

    const { data: convos, error: convosError } = await supabase
      .from("dm_conversations")
      .select("id, is_group")
      .in(
        "id",
        sessions.map((session) => session.conversation_id),
      );
    if (convosError) return;
    const convoById = new Map(
      (convos ?? []).map((row) => [row.id, row] as const),
    );

    const cutoff = Date.now() - (RING_TIMEOUT_MS + 8_000);
    for (const session of sessions) {
      const convo = convoById.get(session.conversation_id);
      if (!convo || convo.is_group) continue;
      if (isRingDeclined(session.conversation_id, session.created_at)) continue;
      const stamped = Date.parse(session.updated_at || session.created_at);
      if (!Number.isNaN(stamped) && stamped < cutoff) continue;

      const { data: parts } = await supabase
        .from("dm_call_participants")
        .select("user_id, updated_at, joined_at")
        .eq("conversation_id", session.conversation_id);
      const participants = parts ?? [];
      if (participants.some((row) => row.user_id === user.id)) continue;
      // 1:1 ring: only the caller is in the call so far.
      if (participants.length !== 1) continue;
      if (participants[0]?.user_id !== session.started_by) continue;
      const callerSeat = participants[0];
      const callerStamped = Date.parse(
        callerSeat?.updated_at || callerSeat?.joined_at || "",
      );
      if (Number.isNaN(callerStamped) || callerStamped < Date.now() - 50_000) {
        continue;
      }
      if (
        isBlockedRef.current?.(session.started_by) ||
        isIgnoredRef.current?.(session.started_by)
      ) {
        // Match live invite handler — decline so the caller stops ringing.
        const uid = userIdRef.current;
        if (uid) {
          const declinePayload: CtrlPayload = {
            kind: "decline",
            from: uid,
            conversationId: session.conversation_id,
          };
          void broadcastCtrl(session.conversation_id, declinePayload);
          void broadcastInbox(session.started_by, declinePayload);
        }
        continue;
      }
      {
        const { blockedByThem, error: blockErr } = await loadIsBlockedBy(session.started_by);
        if (blockErr) continue;
        if (blockedByThem) {
          const uid = userIdRef.current;
          if (uid) {
            const declinePayload: CtrlPayload = {
              kind: "decline",
              from: uid,
              conversationId: session.conversation_id,
            };
            void broadcastCtrl(session.conversation_id, declinePayload);
            void broadcastInbox(session.started_by, declinePayload);
          }
          continue;
        }
      }
      {
        const { data: ignoredEither, error: ignoreErr } = await supabase.rpc(
          "are_users_ignored",
          { a: user.id, b: session.started_by },
        );
        if (ignoreErr || ignoredEither) {
          const uid = userIdRef.current;
          if (uid) {
            const declinePayload: CtrlPayload = {
              kind: "decline",
              from: uid,
              conversationId: session.conversation_id,
            };
            void broadcastCtrl(session.conversation_id, declinePayload);
            void broadcastInbox(session.started_by, declinePayload);
          }
          continue;
        }
      }

      const { data: caller } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", session.started_by)
        .maybeSingle();
      const name = caller?.username?.trim() || "Someone";
      if (isRingDeclined(session.conversation_id, session.created_at)) continue;
      const nextIncoming = {
        conversationId: session.conversation_id,
        fromUserId: session.started_by,
        fromUsername: name,
        withVideo: !!session.with_video,
        label: name,
      };
      incomingRef.current = nextIncoming;
      setIncoming(nextIncoming);
      return;
    }
  }, [
    clearDeclinedRing,
    isRingDeclined,
    markRingDeclined,
    startIncomingAlerts,
    stopIncomingAlerts,
    user,
  ]);

  useEffect(() => {
    if (!user) return;

    function onReturnToTab() {
      if (document.visibilityState === "hidden") return;
      void recoverMissedInvites();
    }

    document.addEventListener("visibilitychange", onReturnToTab);
    window.addEventListener("focus", onReturnToTab);
    // Catch invites that started before this client finished subscribing.
    // Deferred so channel bootstrap isn't fighting dm_call_* queries.
    const boot = window.setTimeout(() => {
      void (async () => {
        const uid = userIdRef.current;
        // A reload drops the LiveKit session but can leave the call seat.
        // Clear our own leftover seats before re-ringing a stale invite.
        if (
          uid &&
          !connectionRef.current &&
          !outgoingRef.current &&
          !callOpBusyRef.current &&
          !otherTabHoldsCall(uid)
        ) {
          const supabase = createClient();
          const { data: seats } = await supabase
            .from("dm_call_participants")
            .select("conversation_id")
            .eq("user_id", uid);
          const leftoverIds = (seats ?? []).map((seat) => seat.conversation_id);
          const { data: started } = leftoverIds.length
            ? await supabase
                .from("dm_call_sessions")
                .select("conversation_id, started_by")
                .in("conversation_id", leftoverIds)
            : { data: [] as { conversation_id: string; started_by: string | null }[] };
          if (
            !connectionRef.current &&
            !outgoingRef.current &&
            !callOpBusyRef.current
          ) {
            for (const seat of seats ?? []) {
              if (
                connectionRef.current ||
                outgoingRef.current ||
                callOpBusyRef.current
              ) {
                break;
              }
              const session = (started ?? []).find(
                (row) => row.conversation_id === seat.conversation_id,
              );
              const { data: others } = await supabase
                .from("dm_call_participants")
                .select("user_id")
                .eq("conversation_id", seat.conversation_id)
                .neq("user_id", uid);
              await removeSelfPresence(seat.conversation_id);
              // Reload drops LiveKit without an end signal. Tell a 1:1 peer so
              // they do not stay in an empty call or keep ringing.
              if (session?.started_by === uid) {
                const peerId = others?.[0]?.user_id;
                if (peerId) {
                  const payload: CtrlPayload = {
                    kind: others && others.length > 0 ? "end" : "cancel",
                    from: uid,
                    conversationId: seat.conversation_id,
                  };
                  void broadcastCtrl(seat.conversation_id, payload);
                  void broadcastInbox(peerId, payload);
                }
              }
            }
          }
        }
        await recoverMissedInvites();
      })();
    }, 2_000);

    return () => {
      window.clearTimeout(boot);
      document.removeEventListener("visibilitychange", onReturnToTab);
      window.removeEventListener("focus", onReturnToTab);
    };
  }, [recoverMissedInvites, removeSelfPresence, user]);

  useEffect(() => {
    if (!user || !watchId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`call-ctrl:${watchId}`, {
        config: { private: true, broadcast: { self: false } },
      })
      .on("broadcast", { event: "ctrl" }, ({ payload }) => {
        const msg = payload as CtrlPayload;
        if (!msg || msg.conversationId !== watchId) return;
        handleCtrlMessage(msg);
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          const now = Date.now();
          const elapsed = now - lastCallSignalResubAtRef.current;
          if (elapsed >= 5_000) {
            lastCallSignalResubAtRef.current = now;
            setCallSignalEpoch((n) => n + 1);
          } else if (callSignalResubTimerRef.current == null) {
            callSignalResubTimerRef.current = window.setTimeout(() => {
              callSignalResubTimerRef.current = null;
              lastCallSignalResubAtRef.current = Date.now();
              setCallSignalEpoch((n) => n + 1);
            }, 5_000 - elapsed);
          }
          void recoverMissedInvites();
        }
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [callSignalEpoch, handleCtrlMessage, recoverMissedInvites, user, watchId]);

  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`call-inbox:${user.id}`, {
        config: { private: true, broadcast: { self: false } },
      })
      .on("broadcast", { event: "ctrl" }, ({ payload }) => {
        handleCtrlMessage(payload as CtrlPayload);
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          const now = Date.now();
          const elapsed = now - lastCallSignalResubAtRef.current;
          if (elapsed >= 5_000) {
            lastCallSignalResubAtRef.current = now;
            setCallSignalEpoch((n) => n + 1);
          } else if (callSignalResubTimerRef.current == null) {
            callSignalResubTimerRef.current = window.setTimeout(() => {
              callSignalResubTimerRef.current = null;
              lastCallSignalResubAtRef.current = Date.now();
              setCallSignalEpoch((n) => n + 1);
            }, 5_000 - elapsed);
          }
          void recoverMissedInvites();
        }
      });
    return () => {
      void supabase.removeChannel(channel);
      if (callSignalResubTimerRef.current != null) {
        window.clearTimeout(callSignalResubTimerRef.current);
        callSignalResubTimerRef.current = null;
      }
    };
  }, [callSignalEpoch, handleCtrlMessage, recoverMissedInvites, user]);

  useEffect(() => {
    if (!listsReady) return;
    void recoverMissedInvites();
  }, [listsReady, recoverMissedInvites]);

  // leaveCall identity changes often — keep stable refs for listeners/teardown.
  const leaveCallRef = useRef(leaveCall);
  leaveCallRef.current = leaveCall;
  const startCallRef = useRef<typeof startCall | null>(null);
  startCallRef.current = startCall;
  const handleCtrlMessageRef = useRef<typeof handleCtrlMessage | null>(null);
  handleCtrlMessageRef.current = handleCtrlMessage;
  const clearRingTimerRef = useRef(clearRingTimer);
  clearRingTimerRef.current = clearRingTimer;

  useEffect(() => {
    function onLeaveForVoice() {
      void leaveCallRef.current();
    }
    registerLeaveDmCall(() => leaveCallRef.current());
    window.addEventListener("redsss-leave-dm-call", onLeaveForVoice);
    return () => {
      registerLeaveDmCall(null);
      window.removeEventListener("redsss-leave-dm-call", onLeaveForVoice);
    };
  }, []);

  // Match VoiceSessionProvider: sign-out must tear down LiveKit + presence,
  // not only wait for provider unmount (AppShell may keep providers mounted).
  useEffect(() => {
    const supabase = createClient();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      clearRingTimerRef.current();
      void leaveCallRef.current();
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  // Calls survive client navigations (Home/Games/etc.). Nav voice menu + mini
  // panel provide disconnect chrome off /messenger. Unmount-only teardown —
  // deps on leaveCall re-ran cleanup and hung up live calls.
  useEffect(() => {
    return () => {
      clearRingTimerRef.current();
      void leaveCallRef.current();
    };
  }, []);

  const value = useMemo<CallSessionContextValue>(
    () => ({
      connection,
      incoming,
      outgoing,
      openCalls,
      stageExpanded,
      setStageExpanded,
      muted,
      deafened,
      cameraOn,
      screenSharing,
      watchingPeerId,
      setWatchingPeerId,
      quality,
      localVideoStream,
      localScreenStream,
      remoteMedia,
      speakingPeerIds,
      micError,
      micLevel,
      watchConversation,
      refreshOpenCalls,
      startCall,
      joinCall,
      cancelOutgoing,
      acceptCall,
      declineCall,
      leaveCall,
      toggleMute,
      toggleDeafen,
      toggleCamera,
      toggleScreenShare,
      cameraQuality: mediaQuality.prefs.cameraQuality,
      screenQuality: mediaQuality.prefs.screenQuality,
      setCameraQuality,
      setScreenQuality,
      inputDeviceId: devices.inputDeviceId,
      outputDeviceId: devices.outputDeviceId,
      inputVolume: devices.inputVolume,
      outputVolume: devices.outputVolume,
      inputs: devices.inputs,
      outputs: devices.outputs,
      setInputDeviceId: devices.setInputDeviceId,
      setOutputDeviceId: devices.setOutputDeviceId,
      setInputVolume: devices.setInputVolume,
      setOutputVolume: devices.setOutputVolume,
      refreshDevices: () => void devices.refresh(),
    }),
    [
      connection,
      incoming,
      outgoing,
      openCalls,
      stageExpanded,
      muted,
      deafened,
      cameraOn,
      screenSharing,
      watchingPeerId,
      quality,
      localVideoStream,
      localScreenStream,
      remoteMedia,
      speakingPeerIds,
      micError,
      micLevel,
      watchConversation,
      refreshOpenCalls,
      startCall,
      joinCall,
      cancelOutgoing,
      acceptCall,
      declineCall,
      leaveCall,
      toggleMute,
      toggleDeafen,
      toggleCamera,
      toggleScreenShare,
      mediaQuality.prefs.cameraQuality,
      mediaQuality.prefs.screenQuality,
      setCameraQuality,
      setScreenQuality,
      devices.inputDeviceId,
      devices.outputDeviceId,
      devices.inputVolume,
      devices.outputVolume,
      devices.inputs,
      devices.outputs,
      devices.setInputDeviceId,
      devices.setOutputDeviceId,
      devices.setInputVolume,
      devices.setOutputVolume,
      devices.refresh,
    ],
  );

  // Localhost QA hooks for call matrix (no product UI for video-start separately).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hostname !== "localhost") return;
    const w = window as Window & {
      __REDSSS_START_CALL__?: typeof startCall;
      __REDSSS_ACCEPT_CALL__?: typeof acceptCall;
      __REDSSS_DECLINE_CALL__?: typeof declineCall;
      __REDSSS_CANCEL_CALL__?: typeof cancelOutgoing;
      __REDSSS_LEAVE_CALL__?: typeof leaveCall;
      __REDSSS_JOIN_CALL__?: typeof joinCall;
      __REDSSS_CALL_SNAPSHOT__?: () => {
        incoming: IncomingCall | null;
        outgoing: typeof outgoing;
        connected: boolean;
        ringing: boolean;
        micError: string | null;
      };
    };
    w.__REDSSS_START_CALL__ = startCall;
    w.__REDSSS_JOIN_CALL__ = joinCall;
    w.__REDSSS_ACCEPT_CALL__ = acceptCall;
    w.__REDSSS_DECLINE_CALL__ = declineCall;
    w.__REDSSS_CANCEL_CALL__ = cancelOutgoing;
    w.__REDSSS_LEAVE_CALL__ = leaveCall;
    w.__REDSSS_CALL_SNAPSHOT__ = () => ({
      incoming,
      outgoing,
      connected: !!connection,
      ringing: !!outgoing && !!connection,
      micError,
    });
    return () => {
      delete w.__REDSSS_START_CALL__;
      delete w.__REDSSS_JOIN_CALL__;
      delete w.__REDSSS_ACCEPT_CALL__;
      delete w.__REDSSS_DECLINE_CALL__;
      delete w.__REDSSS_CANCEL_CALL__;
      delete w.__REDSSS_LEAVE_CALL__;
      delete w.__REDSSS_CALL_SNAPSHOT__;
    };
  }, [
    startCall,
    joinCall,
    acceptCall,
    declineCall,
    cancelOutgoing,
    leaveCall,
    incoming,
    outgoing,
    connection,
    micError,
  ]);

  return (
    <CallSessionContext.Provider value={value}>
      {children}
      {incoming && !connection ? (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="incoming-call-title"
        >
          <div
            ref={incomingDialogRef}
            className="w-full max-w-sm rounded-lg border border-[var(--ms-border)] bg-[var(--ms-chat)] p-6 shadow-2xl"
          >
            <div className="flex flex-col items-center text-center">
              <div className="relative mb-4 flex h-16 w-16 items-center justify-center">
                <span className="absolute inset-0 animate-ping rounded-full bg-[var(--ms-connected)]/30" />
                <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-[var(--ms-connected)] text-white">
                  {incoming.withVideo ? (
                    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
                      <path d="M17 10.5V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3.5l4 4v-11l-4 4z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
                      <path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1L6.6 10.8z" />
                    </svg>
                  )}
                </span>
              </div>
              <p
                id="incoming-call-title"
                className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]"
              >
                Incoming call
              </p>
              <p className="mt-2 text-xl font-semibold text-white">
                {incoming.fromUsername}
              </p>
            </div>
            <div className="mt-6 flex justify-center gap-3">
              <button
                type="button"
                onClick={declineCall}
                className="min-w-[7rem] rounded-md bg-[#ed4245] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#c03537]"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => void acceptCall()}
                className="min-w-[7rem] rounded-md bg-[var(--ms-connected)] px-4 py-2.5 text-sm font-semibold text-white hover:brightness-110"
              >
                Accept
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {outgoing && connection && !(mini?.allowed && mini.open && !mini.minimized) ? (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-[95] flex justify-center px-4">
          <div className="pointer-events-auto flex items-center gap-3 rounded-md border border-[var(--ms-border)] bg-[var(--ms-chat)] px-4 py-2 shadow-xl">
            <span className="text-sm text-[var(--ms-text)]">
              Calling {outgoing.label}…
            </span>
            <button
              type="button"
              onClick={() => void cancelOutgoing()}
              className="rounded-md bg-[#ed4245] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#c03537]"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </CallSessionContext.Provider>
  );
}
