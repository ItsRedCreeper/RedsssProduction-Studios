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
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useIgnoredUsers } from "@/hooks/useIgnoredUsers";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import { useAudioDevices } from "@/hooks/useAudioDevices";
import { useVoiceConnectionQuality } from "@/hooks/useVoiceConnectionQuality";
import { useMediaQualityPrefs } from "@/hooks/useMediaQualityPrefs";
import { loadAreUsersBlocked } from "@/lib/blocking";
import { saveVoiceState } from "@/components/messenger/data";
import type { VoiceState } from "@/components/messenger/types";
import { playSound } from "@/lib/ui-sounds";
import { publishVoiceRoster } from "@/lib/voice-roster";
import {
  fetchLiveKitToken,
  LiveKitMediaSession,
} from "@/lib/livekit/LiveKitMediaSession";
import { voiceRoomName } from "@/lib/livekit/rooms";
import { disconnectLiveKitRoom } from "@/lib/livekit/LiveKitMediaSession";
import type {
  CameraQualityId,
  ScreenQualityId,
} from "@/lib/livekit/mediaQualityPrefs";
import {
  VoiceSessionContext,
  type JoinVoiceArgs,
  type VoiceConnection,
  type VoiceRemoteMedia,
  type VoiceSessionContextValue,
} from "@/components/messenger/voice/voiceSessionContext";
import { VOICE_STALE_AFTER_MS } from "@/components/messenger/voice/voiceConstants";
import { leaveDmCallForVoice } from "@/lib/dm-call-leave";

export type { VoiceConnection, VoiceRemoteMedia };
export { VOICE_STALE_AFTER_MS } from "@/components/messenger/voice/voiceConstants";
export {
  useOptionalVoiceSession,
  useVoiceSession,
} from "@/components/messenger/voice/voiceSessionContext";

const VOICE_SKIP_KEY = "redsss-voice-skip-channels";
const VOICE_HEARTBEAT_MS = 15_000;
const VOICE_STALE_INTERVAL = "180 seconds";
const VOICE_CLEANUP_POLL_MS = 20_000;

let pendingLeaveTimer: ReturnType<typeof setTimeout> | null = null;

function cancelPendingLeave() {
  if (pendingLeaveTimer != null) {
    clearTimeout(pendingLeaveTimer);
    pendingLeaveTimer = null;
  }
}

function readSkipChannels(): Set<string> {
  try {
    const raw = sessionStorage.getItem(VOICE_SKIP_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

function writeSkipChannels(channels: Set<string>) {
  try {
    sessionStorage.setItem(VOICE_SKIP_KEY, JSON.stringify([...channels]));
  } catch {
    /* ignore */
  }
}

export function VoiceSessionProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentProfile();
  const { blockedIds, loading: blockedLoading } = useBlockedUsers();
  const { ignoredIds, loading: ignoredLoading } = useIgnoredUsers();
  const { inboundBlockedIds: inboundBlockedFromStore, inboundReady } =
    useInboundBlockedUsers();
  const devices = useAudioDevices();
  const mediaQuality = useMediaQualityPrefs();
  const mediaQualityRef = useRef(mediaQuality.prefs);
  mediaQualityRef.current = mediaQuality.prefs;

  const [connection, setConnection] = useState<VoiceConnection | null>(null);
  const [hideVoiceChannelChrome, setHideVoiceChannelChrome] = useState(false);
  const [inboundBlockedIds, setInboundBlockedIds] = useState<string[]>([]);
  const [speakLocked, setSpeakLocked] = useState(false);
  const [speakWakeEpoch, setSpeakWakeEpoch] = useState(0);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [muteLinked, setMuteLinked] = useState(false);
  const [speakingUserIds, setSpeakingUserIds] = useState<Set<string>>(() => new Set());
  const [selfSpeaking, setSelfSpeaking] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [localVideoStream, setLocalVideoStream] =
    useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] =
    useState<MediaStream | null>(null);
  const [remoteMedia, setRemoteMedia] = useState<
    Record<string, VoiceRemoteMedia>
  >({});

  const voiceOpRef = useRef(0);
  const leaveInflightRef = useRef<Promise<void> | null>(null);
  const restoreInflightRef = useRef<Promise<void> | null>(null);
  const sessionGenRef = useRef(0);
  /** True after saveVoiceState succeeds for the current connection channel. */
  const seatReadyRef = useRef(false);
  const muteOpRef = useRef(0);
  const skipAutoJoinRef = useRef<Set<string>>(new Set());
  const connectionRef = useRef<VoiceConnection | null>(null);
  const mutedRef = useRef(muted);
  const deafenedRef = useRef(deafened);
  const muteLinkedRef = useRef(muteLinked);
  const userIdRef = useRef<string | null>(user?.id ?? null);
  const cameraOnRef = useRef(false);
  const screenSharingRef = useRef(false);
  const cameraQualityPendingRef = useRef(false);
  const cameraStartPendingRef = useRef(false);
  const screenQualityPendingRef = useRef(false);
  const setCameraQualityRef = useRef<(quality: CameraQualityId) => Promise<void>>(
    async () => {},
  );
  const setScreenQualityRef = useRef<(quality: ScreenQualityId) => Promise<void>>(
    async () => {},
  );
  const broadcastRef = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(
    null,
  );
  const sessionRef = useRef<LiveKitMediaSession | null>(null);
  const blockedIdsRef = useRef(blockedIds);
  const ignoredIdsRef = useRef(ignoredIds);
  const inboundBlockedRef = useRef(inboundBlockedIds);
  const speakLockedRef = useRef(false);
  const micLostRef = useRef(false);
  const speakRemintInflightRef = useRef(false);
  const lastSpeakWakeResubAtRef = useRef(0);
  const sessionConnectInflightRef = useRef(false);
  const listsReadyRef = useRef(false);
  const speakingLocalRef = useRef(false);
  const persistMediaFlagsRef = useRef<
    ((camera: boolean, screen: boolean) => Promise<void>) | null
  >(null);
  const muteWriteRef = useRef(Promise.resolve());
  const devicesRef = useRef(devices);

  connectionRef.current = connection;
  mutedRef.current = muted;
  deafenedRef.current = deafened;
  devicesRef.current = devices;
  muteLinkedRef.current = muteLinked;
  blockedIdsRef.current = blockedIds;
  ignoredIdsRef.current = ignoredIds;
  inboundBlockedRef.current = [
    ...new Set([...inboundBlockedIds, ...inboundBlockedFromStore]),
  ];
  speakLockedRef.current = speakLocked;
  listsReadyRef.current =
    !blockedLoading && !ignoredLoading && inboundReady;
  userIdRef.current = user?.id ?? null;
  cameraOnRef.current = cameraOn;
  screenSharingRef.current = screenSharing;

  const audioBlockedPeerIds = useMemo(() => {
    const ids = new Set(blockedIds);
    for (const id of ignoredIds) ids.add(id);
    for (const id of inboundBlockedIds) ids.add(id);
    for (const id of inboundBlockedFromStore) ids.add(id);
    return ids;
  }, [blockedIds, ignoredIds, inboundBlockedIds, inboundBlockedFromStore]);

  const quality = useVoiceConnectionQuality(!!connection);

  const publishSpeaking = useCallback((speaking: boolean) => {
    const userId = userIdRef.current;
    const channelId = connectionRef.current?.channelId;
    if (!userId || !channelId) return;
    // Serialize with mute writes so a late speaking:true cannot land after mute.
    const write = muteWriteRef.current.then(async () => {
      const live = connectionRef.current;
      if (!live || live.channelId !== channelId) return;
      const nextSpeaking =
        speaking && !mutedRef.current && speakingLocalRef.current;
      const supabase = createClient();
      await supabase
        .from("voice_states")
        .update({
          speaking: nextSpeaking,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", userId)
        .eq("channel_id", channelId);
    });
    muteWriteRef.current = write.then(
      () => undefined,
      () => undefined,
    );
  }, []);

  const setLocalSpeaking = useCallback(
    (speaking: boolean, opts?: { force?: boolean }) => {
      // Muted users never stay outlined — mic spikes / QA hooks cannot override.
      if (mutedRef.current) speaking = false;
      if (!opts?.force && speakingLocalRef.current === speaking) return;
      speakingLocalRef.current = speaking;
      setSelfSpeaking(speaking);
      const userId = userIdRef.current;
      if (!userId) return;
      setSpeakingUserIds((prev) => {
        const has = prev.has(userId);
        if (!opts?.force && speaking === has) return prev;
        const next = new Set(prev);
        if (speaking) next.add(userId);
        else next.delete(userId);
        return next;
      });
      publishSpeaking(speaking);
      sessionRef.current?.publishSpeaking(speaking);
    },
    [publishSpeaking],
  );

  const applyRemoteMedia = useCallback(
    (peerId: string, media: VoiceRemoteMedia | null) => {
      setRemoteMedia((prev) => {
        if (!media || (!media.camera && !media.screen)) {
          if (!prev[peerId]) return prev;
          const copy = { ...prev };
          delete copy[peerId];
          return copy;
        }
        const current = prev[peerId];
        if (
          current?.camera === media.camera &&
          current?.screen === media.screen
        ) {
          return prev;
        }
        return { ...prev, [peerId]: media };
      });
    },
    [],
  );

  const tempMutedPeerIdsRef = useRef<Set<string>>(new Set());

  const applyEffectiveVoiceMutes = useCallback(() => {
    sessionRef.current?.setFailClosedRemoteMute(!listsReadyRef.current);
    sessionRef.current?.setBlockedPeerIds([
      ...new Set([
        ...blockedIdsRef.current,
        ...ignoredIdsRef.current,
        ...inboundBlockedRef.current,
        ...inboundBlockedFromStore,
        ...tempMutedPeerIdsRef.current,
      ]),
    ]);
  }, []);

  useEffect(() => {
    applyEffectiveVoiceMutes();
  }, [
    applyEffectiveVoiceMutes,
    blockedIds,
    ignoredIds,
    inboundBlockedIds,
    inboundBlockedFromStore,
    inboundReady,
    blockedLoading,
    ignoredLoading,
  ]);

  const waitForHideLists = useCallback(async () => {
    const started = Date.now();
    while (!listsReadyRef.current) {
      if (Date.now() - started > 15_000) return false;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    return true;
  }, []);

  const checkPeerBlock = useCallback(async (peerId: string) => {
    if (!peerId || peerId === userIdRef.current) return;
    if (
      blockedIdsRef.current.includes(peerId) ||
      ignoredIdsRef.current.includes(peerId)
    ) {
      tempMutedPeerIdsRef.current.delete(peerId);
      applyEffectiveVoiceMutes();
      return;
    }
    const gen = sessionGenRef.current;
    const { blocked, error } = await loadAreUsersBlocked(peerId);
    if (gen !== sessionGenRef.current) return;
    if (error) {
      // Transient RPC failure: fail closed on audio (mute peer), do not kick self out of voice.
      tempMutedPeerIdsRef.current.add(peerId);
      applyEffectiveVoiceMutes();
      return;
    }
    tempMutedPeerIdsRef.current.delete(peerId);
    if (!blocked) {
      applyEffectiveVoiceMutes();
      return;
    }
    setInboundBlockedIds((prev) => {
      if (prev.includes(peerId)) return prev;
      return [...prev, peerId];
    });
  }, [applyEffectiveVoiceMutes]);

  const stopSession = useCallback(async () => {
    sessionGenRef.current += 1;
    tempMutedPeerIdsRef.current.clear();
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) await session.dispose();
    setRemoteMedia({});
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
  }, []);

  const detachBroadcast = useCallback(() => {
    const channel = broadcastRef.current;
    broadcastRef.current = null;
    if (!channel) return;
    const supabase = createClient();
    void supabase.removeChannel(channel);
  }, []);

  const attachBroadcast = useCallback(
    (_channelId: string) => {
      detachBroadcast();
      setSpeakingUserIds(new Set());
      // Remote speaking comes from LiveKit, which binds the flag to the participant.
    },
    [detachBroadcast],
  );

  const startSession = useCallback(
    async (channelId: string, op?: number): Promise<boolean> => {
      const userId = userIdRef.current;
      if (!userId) return false;
      if (op != null && op !== voiceOpRef.current) return false;
      if (!(await waitForHideLists())) {
        setMicError("Could not load block and ignore lists. Try again.");
        return false;
      }
      if (op != null && op !== voiceOpRef.current) return false;
      await stopSession();
      if (op != null && op !== voiceOpRef.current) return false;
      const gen = ++sessionGenRef.current;

      let peersLive = false;
      const session = new LiveKitMediaSession({
        onRemoteMedia: (peerId, media) => {
          if (gen !== sessionGenRef.current) return;
          applyRemoteMedia(peerId, media);
        },
        onSpeaking: (peerId, speaking) => {
          if (gen !== sessionGenRef.current) return;
          if (peerId === userIdRef.current) {
            if (!mutedRef.current) setLocalSpeaking(speaking);
            else setLocalSpeaking(false);
            return;
          }
          setSpeakingUserIds((prev) => {
            const has = prev.has(peerId);
            if (speaking === has) return prev;
            const next = new Set(prev);
            if (speaking) next.add(peerId);
            else next.delete(peerId);
            return next;
          });
        },
        onPeerJoined: (peerId) => {
          if (gen !== sessionGenRef.current) return;
          if (peerId && peerId !== userIdRef.current) {
            tempMutedPeerIdsRef.current.add(peerId);
            applyEffectiveVoiceMutes();
          }
          void checkPeerBlock(peerId);
          if (peersLive && !speakRemintInflightRef.current) {
            playSound("voice-user-join");
          }
        },
        onPeerLeft: () => {
          if (gen !== sessionGenRef.current) return;
          if (peersLive && !speakRemintInflightRef.current) {
            playSound("voice-user-leave");
          }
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
          if (connectionRef.current?.channelId !== channelId) return;
          // Browser stop / dead camera bypasses our toggle — persist flags off.
          if (
            (wasScreen && !screen && !screenQualityPendingRef.current) ||
            (wasCamera && !camera && !cameraQualityPendingRef.current)
          ) {
            void persistMediaFlagsRef.current?.(keepCamera, keepScreen);
          }
        },
        onMicLevel: (level) => {
          if (gen !== sessionGenRef.current) return;
          if (mutedRef.current) {
            setMicLevel(0);
            return;
          }
          setMicLevel(level);
        },
        onLocalMicLost: () => {
          if (gen !== sessionGenRef.current) return;
          micLostRef.current = true;
          if (mutedRef.current) {
            setMicError("Microphone disconnected. Check permissions and try again.");
            return;
          }
          mutedRef.current = true;
          setMuted(true);
          session.setMuted(true);
          setMicError("Microphone disconnected. Check permissions and try again.");
          void persistFlags(true, deafenedRef.current);
        },
        onAudioPlaybackBlocked: (blocked) => {
          if (gen !== sessionGenRef.current) return;
          if (blocked) {
            setMicError("Click anywhere to enable voice audio.");
          } else {
            setMicError((prev) =>
              prev === "Click anywhere to enable voice audio." ? null : prev,
            );
          }
        },
        onError: (message) => {
          if (gen !== sessionGenRef.current) return;
          setMicError(message);
        },
        onReconnected: () => {
          if (gen !== sessionGenRef.current) return;
          setMicError((prev) =>
            prev === "Disconnected from voice." ||
            prev === "Disconnected from voice — leave and rejoin."
              ? null
              : prev,
          );
        },
        onDisconnected: (info) => {
          const isDuplicate = Boolean(info?.duplicateIdentity);
          // Unexpected LiveKit drop — full leave so UI/roster don't ghost.
          if (
            gen !== sessionGenRef.current ||
            connectionRef.current?.channelId !== channelId
          ) {
            return;
          }
          void (async () => {
            // Capture seat before any await; abort if a newer join started.
            const left = connectionRef.current;
            const uid = userIdRef.current;
            if (
              gen !== sessionGenRef.current ||
              left?.channelId !== channelId
            ) {
              return;
            }
            let finishLeave: () => void = () => {};
            const gate = new Promise<void>((resolve) => {
              finishLeave = resolve;
            });
            const priorLeave = leaveInflightRef.current;
            leaveInflightRef.current = gate;
            // Clear the live connection immediately so a same-channel rejoin
            // is not treated as already connected while teardown is in flight.
            setConnection(null);
            connectionRef.current = null;
            if (priorLeave) await priorLeave;
            try {
            setMicError(
              isDuplicate
                ? "Voice connected in another tab."
                : "Disconnected from voice.",
            );
            playSound("voice-leave");
            if (left && !isDuplicate) {
              for (const id of readSkipChannels()) {
                skipAutoJoinRef.current.add(id);
              }
              skipAutoJoinRef.current.add(left.channelId);
              writeSkipChannels(skipAutoJoinRef.current);
            }
            const op = ++voiceOpRef.current;
            setMuteLinked(false);
            muteLinkedRef.current = false;
            setLocalSpeaking(false);
            setMicLevel(0);
            if (left && uid && !isDuplicate) {
              const supabase = createClient();
              await supabase
                .from("voice_states")
                .delete()
                .eq("user_id", uid)
                .eq("channel_id", left.channelId);
            }
            if (left && !isDuplicate) {
              await disconnectLiveKitRoom(voiceRoomName(left.channelId));
            }
            await stopSession();
            // stopSession bumps sessionGenRef — do not treat that as a newer join.
            if (op !== voiceOpRef.current) {
              return;
            }
            detachBroadcast();
            setSpeakingUserIds(new Set());
            setConnection(null);
            connectionRef.current = null;
            if (left && uid && !isDuplicate) {
              void publishVoiceRoster(left.serverId, {
                type: "remove",
                user_id: uid,
                server_id: left.serverId,
                channel_id: left.channelId,
              });
              const supabase = createClient();
              await supabase
                .from("voice_states")
                .delete()
                .eq("user_id", uid)
                .eq("channel_id", left.channelId);
            }
            } finally {
              finishLeave();
              if (leaveInflightRef.current === gate) leaveInflightRef.current = null;
            }
          })();
        },
      });
      session.setMuted(mutedRef.current);
      session.setDeafened(deafenedRef.current);
      session.setOutputDeviceId(devicesRef.current.outputDeviceId);
      session.setOutputVolume(devicesRef.current.outputVolume);
      session.setMediaQualityPrefs(mediaQualityRef.current);
      session.setPublishLocked(speakLockedRef.current);
      sessionRef.current = session;
      applyEffectiveVoiceMutes();
      sessionConnectInflightRef.current = true;

      try {
        setMicError(null);
        const { token, url } = await fetchLiveKitToken(voiceRoomName(channelId));
        if (
          gen !== sessionGenRef.current ||
          connectionRef.current?.channelId !== channelId
        ) {
          await session.dispose();
          if (sessionRef.current === session) sessionRef.current = null;
          return false;
        }
        await session.connect({ url, token, identity: userId });
        if (
          gen !== sessionGenRef.current ||
          connectionRef.current?.channelId !== channelId
        ) {
          await session.dispose();
          if (sessionRef.current === session) sessionRef.current = null;
          return false;
        }
        peersLive = true;
        if (devicesRef.current.inputDeviceId) {
          void session.setInputDeviceId(devicesRef.current.inputDeviceId);
        }
        session.setInputVolume(devicesRef.current.inputVolume);
        session.setOutputDeviceId(devicesRef.current.outputDeviceId);
        session.setOutputVolume(devicesRef.current.outputVolume);
        if (session.canPublishNow()) {
          speakLockedRef.current = false;
          setSpeakLocked(false);
          session.setPublishLocked(false);
          session.setMuted(mutedRef.current);
        }
        return true;
      } catch (error) {
        if (gen === sessionGenRef.current) {
          setMicError(
            error instanceof Error ? error.message : "Could not join voice.",
          );
        }
        await session.dispose();
        if (sessionRef.current === session) sessionRef.current = null;
        // Avoid ghost seat: token/connect failure rolls back the join.
        if (
          gen === sessionGenRef.current &&
          connectionRef.current?.channelId === channelId
        ) {
          const left = connectionRef.current;
          const uid = userIdRef.current;
          if (left && uid) {
            const supabase = createClient();
            await supabase
              .from("voice_states")
              .delete()
              .eq("user_id", uid)
              .eq("channel_id", left.channelId);
          }
          if (left) await disconnectLiveKitRoom(voiceRoomName(left.channelId));
          setConnection(null);
          connectionRef.current = null;
          detachBroadcast();
          setSpeakingUserIds(new Set());
          if (left && uid) {
            void publishVoiceRoster(left.serverId, {
              type: "remove",
              user_id: uid,
              server_id: left.serverId,
              channel_id: left.channelId,
            });
          }
        }
        return false;
      } finally {
        if (gen === sessionGenRef.current) {
          sessionConnectInflightRef.current = false;
        }
      }
    },
    [
      applyEffectiveVoiceMutes,
      applyRemoteMedia,
      checkPeerBlock,
      detachBroadcast,
      setLocalSpeaking,
      stopSession,
      waitForHideLists,
    ],
  );

  const persistFlags = useCallback(
    async (nextMuted: boolean, nextDeafened: boolean) => {
      // Speak revoked — never unmute via deafen/QA hooks either.
      if (!nextMuted && speakLockedRef.current) {
        nextMuted = true;
      }
      setMuted(nextMuted);
      setDeafened(nextDeafened);
      mutedRef.current = nextMuted;
      deafenedRef.current = nextDeafened;
      const muteOp = ++muteOpRef.current;
      const userId = userIdRef.current;
      sessionRef.current?.setMuted(nextMuted);
      sessionRef.current?.setDeafened(nextDeafened);
      if (nextMuted) setLocalSpeaking(false);
      const conn = connectionRef.current;
      if (!userId || !conn) return;
      const write = muteWriteRef.current.then(async () => {
        if (muteOp !== muteOpRef.current) return;
        const updatedAt = new Date().toISOString();
        const supabase = createClient();
        const { error } = await supabase
          .from("voice_states")
          .update({
            muted: mutedRef.current,
            deafened: deafenedRef.current,
            speaking: mutedRef.current ? false : speakingLocalRef.current,
            updated_at: updatedAt,
          })
          .eq("user_id", userId);
        if (muteOp !== muteOpRef.current) return;
        void error;
        const live = connectionRef.current;
        if (!live) return;
        void publishVoiceRoster(live.serverId, {
          type: "upsert",
          state: {
            user_id: userId,
            channel_id: live.channelId,
            server_id: live.serverId,
            muted: mutedRef.current,
            deafened: deafenedRef.current,
            camera_on: cameraOnRef.current,
            screen_on: screenSharingRef.current,
            speaking: mutedRef.current ? false : speakingLocalRef.current,
            updated_at: updatedAt,
          },
        });
      });
      muteWriteRef.current = write.then(
        () => undefined,
        () => undefined,
      );
      await write;
    },
    [setLocalSpeaking],
  );

  const mediaFlagWriteRef = useRef(Promise.resolve());
  const persistMediaFlags = useCallback(
    async (camera: boolean, screen: boolean) => {
      const startedConn = connectionRef.current;
      const startedOp = voiceOpRef.current;
      const startedGen = sessionGenRef.current;
      const write = mediaFlagWriteRef.current.then(async () => {
      const userId = userIdRef.current;
      const conn = startedConn;
      if (!userId || !conn) return;
      if (
        startedOp !== voiceOpRef.current ||
        startedGen !== sessionGenRef.current ||
        connectionRef.current?.channelId !== conn.channelId
      ) {
        return;
      }
      let nextCamera = camera;
      let nextScreen = screen;
      if (nextCamera && (speakLockedRef.current || !cameraOnRef.current)) {
        nextCamera = false;
      }
      if (
        nextScreen &&
        (speakLockedRef.current || !screenSharingRef.current)
      ) {
        nextScreen = false;
      }
      const op = startedOp;
      const channelId = conn.channelId;
      const serverId = conn.serverId;
      const updatedAt = new Date().toISOString();
      const supabase = createClient();
      const { error } = await supabase
        .from("voice_states")
        .update({
          camera_on: nextCamera,
          screen_on: nextScreen,
          updated_at: updatedAt,
        })
        .eq("user_id", userId)
        .eq("channel_id", channelId);
      if (error) return;
      if (
        op !== voiceOpRef.current ||
        startedGen !== sessionGenRef.current ||
        connectionRef.current?.channelId !== channelId
      ) {
        const live = connectionRef.current;
        if (live && live.channelId === channelId && userId) {
          const liveCamera =
            !speakLockedRef.current &&
            (cameraOnRef.current || cameraQualityPendingRef.current);
          const liveScreen =
            !speakLockedRef.current &&
            (screenSharingRef.current || screenQualityPendingRef.current);
          await supabase
            .from("voice_states")
            .update({
              camera_on: liveCamera,
              screen_on: liveScreen,
              updated_at: new Date().toISOString(),
            })
            .eq("user_id", userId)
            .eq("channel_id", channelId);
        }
        return;
      }
      void publishVoiceRoster(serverId, {
        type: "upsert",
        state: {
          user_id: userId,
          channel_id: channelId,
          server_id: serverId,
          muted: mutedRef.current,
          deafened: deafenedRef.current,
          camera_on: nextCamera,
          screen_on: nextScreen,
          speaking: speakingLocalRef.current,
          updated_at: updatedAt,
        },
      });
      });
      mediaFlagWriteRef.current = write.then(
        () => undefined,
        () => undefined,
      );
      await write;
    },
    [],
  );
  persistMediaFlagsRef.current = persistMediaFlags;

  const leaveVoice = useCallback(async () => {
    let finishLeave: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      finishLeave = resolve;
    });
    const priorLeave = leaveInflightRef.current;
    leaveInflightRef.current = gate;
    if (priorLeave) await priorLeave;
    const left = connectionRef.current;
    const userId = userIdRef.current;
    voiceOpRef.current += 1;
    if (left) {
      for (const id of readSkipChannels()) {
        skipAutoJoinRef.current.add(id);
      }
      skipAutoJoinRef.current.add(left.channelId);
      writeSkipChannels(skipAutoJoinRef.current);
      playSound("voice-leave");
    }
    setMuteLinked(false);
    muteLinkedRef.current = false;
    speakLockedRef.current = false;
    setSpeakLocked(false);
    speakingLocalRef.current = false;
    seatReadyRef.current = false;
    setSelfSpeaking(false);
    setMicLevel(0);
    setConnection(null);
    connectionRef.current = null;
    setSpeakingUserIds(new Set());
    detachBroadcast();
    // Always drop roster first — stopSession may hang on stuck tracks.
    if (userId) {
      try {
        const supabase = createClient();
        // Scope the delete to the channel we left so a fast rejoin cannot
        // lose the new seat to this teardown.
        let query = supabase.from("voice_states").delete().eq("user_id", userId);
        if (left) query = query.eq("channel_id", left.channelId);
        await query;
      } catch {
        /* best-effort */
      }
    }
    if (left) {
      await disconnectLiveKitRoom(voiceRoomName(left.channelId));
    }
    if (left && userId) {
      void publishVoiceRoster(left.serverId, {
        type: "remove",
        user_id: userId,
        server_id: left.serverId,
        channel_id: left.channelId,
      });
    }
    try {
      await stopSession();
    } catch {
      /* ignore teardown errors */
    } finally {
      finishLeave();
      if (leaveInflightRef.current === gate) leaveInflightRef.current = null;
    }
  }, [detachBroadcast, stopSession]);

  const joinVoice = useCallback(
    async (args: JoinVoiceArgs) => {
      cancelPendingLeave();
      const pendingLeave = leaveInflightRef.current;
      if (pendingLeave) await pendingLeave;
      const already =
        connectionRef.current?.channelId === args.channelId &&
        connectionRef.current?.serverId === args.serverId;
      // A second click on the same channel must not bump the in-flight join.
      if (already) return;
      const op = ++voiceOpRef.current;
      const leaveAfterWait = leaveInflightRef.current;
      if (leaveAfterWait) await leaveAfterWait;
      if (op !== voiceOpRef.current) return;
      const pendingRestore = restoreInflightRef.current;
      if (pendingRestore) await pendingRestore;
      if (op !== voiceOpRef.current) return;
      const leaveAfterRestore = leaveInflightRef.current;
      if (leaveAfterRestore) await leaveAfterRestore;
      if (op !== voiceOpRef.current) return;
      const userId = userIdRef.current;
      if (!userId) return;
      if (!(await waitForHideLists())) {
        setMicError("Could not load block and ignore lists. Try again.");
        return;
      }
      if (op !== voiceOpRef.current) return;
      await leaveDmCallForVoice();
      if (op !== voiceOpRef.current) return;
      skipAutoJoinRef.current.delete(args.channelId);
      writeSkipChannels(skipAutoJoinRef.current);
      const previous = connectionRef.current;

      const supabase = createClient();
      const { data: timedOut, error: timeoutError } = await supabase.rpc(
        "current_user_is_timed_out",
        { p_server_id: args.serverId },
      );
      if (timeoutError) {
        setMicError("Could not verify timeout status. Try again.");
        return;
      }
      if (op !== voiceOpRef.current) return;
      if (timedOut === true) {
        setMicError("You are timed out in this server.");
        return;
      }

      const blockedOccupantRes = await supabase.rpc(
        "voice_channel_blocked_for_me",
        { p_channel_id: args.channelId },
      );
      if (blockedOccupantRes.error || blockedOccupantRes.data === true) {
        setMicError(
          blockedOccupantRes.error
            ? "Could not verify voice access. Try again."
            : "You can't join voice while blocked with someone here.",
        );
        return;
      }
      if (op !== voiceOpRef.current) return;

      if (
        previous &&
        (previous.channelId !== args.channelId ||
          previous.serverId !== args.serverId)
      ) {
        await createClient()
          .from("voice_states")
          .delete()
          .eq("user_id", userId)
          .eq("channel_id", previous.channelId);
        await disconnectLiveKitRoom(voiceRoomName(previous.channelId));
        await stopSession();
        if (op !== voiceOpRef.current) return;
        void publishVoiceRoster(previous.serverId, {
          type: "remove",
          user_id: userId,
          server_id: previous.serverId,
          channel_id: previous.channelId,
        });
      }

      seatReadyRef.current = false;
      // Stay publish-locked until the first SPEAK check. The join token is
      // subscribe-only without SPEAK, but the picker can still open first.
      speakLockedRef.current = true;
      setSpeakLocked(true);

      const next: VoiceConnection = {
        channelId: args.channelId,
        serverId: args.serverId,
        channelName: args.channelName,
        serverName: args.serverName,
      };
      setConnection(next);
      connectionRef.current = next;
      playSound("voice-join");
      attachBroadcast(args.channelId);

      // Seat before LiveKit — token route refuses ghost listeners without a row.
      const row: VoiceState = {
        user_id: userId,
        channel_id: args.channelId,
        server_id: args.serverId,
        muted: mutedRef.current,
        deafened: deafenedRef.current,
        camera_on: false,
        screen_on: false,
        speaking: false,
        updated_at: new Date().toISOString(),
      };
      const voiceError = await saveVoiceState(row);
      if (
        !voiceError &&
        previous &&
        (previous.channelId !== args.channelId ||
          previous.serverId !== args.serverId)
      ) {
        // Viewers of the previous channel may not see the new seat. Announce
        // the leave as soon as the seat moves, including when this join is
        // later superseded or LiveKit fails. A remove refetch keeps anyone
        // who is still seated and readable.
        void publishVoiceRoster(previous.serverId, {
          type: "remove",
          user_id: userId,
          server_id: previous.serverId,
          channel_id: previous.channelId,
        });
      }
      if (op !== voiceOpRef.current) {
        const live = connectionRef.current;
        if (!live) {
          await createClient()
            .from("voice_states")
            .delete()
            .eq("user_id", userId)
            .eq("channel_id", args.channelId);
        } else if (live.channelId !== args.channelId) {
          // Stale upsert may have overwritten the newer channel's row; restore it
          // and re-check in case a 3rd join or leave happened during the restore.
          const targetChannelId = live.channelId;
          await saveVoiceState({
            user_id: userId,
            channel_id: targetChannelId,
            server_id: live.serverId,
            muted: mutedRef.current,
            deafened: deafenedRef.current,
            camera_on:
              !speakLockedRef.current &&
              (cameraOnRef.current || cameraQualityPendingRef.current),
            screen_on:
              !speakLockedRef.current &&
              (screenSharingRef.current || screenQualityPendingRef.current),
            speaking: speakingLocalRef.current,
            updated_at: new Date().toISOString(),
          });
          if (!connectionRef.current) {
            await createClient()
              .from("voice_states")
              .delete()
              .eq("user_id", userId)
              .eq("channel_id", targetChannelId);
          }
        }
        return;
      }
      if (voiceError) {
        // Seat write failed after we already pointed the UI at the new channel.
        // Tear down only if this join still owns the session.
        if (op !== voiceOpRef.current) return;
        setMicError("Could not join voice channel.");
        try {
          await stopSession();
        } catch {
          /* ignore teardown errors */
        }
        if (op !== voiceOpRef.current) return;
        setConnection(null);
        connectionRef.current = null;
        speakLockedRef.current = false;
        setSpeakLocked(false);
        detachBroadcast();
        try {
          await createClient()
            .from("voice_states")
            .delete()
            .eq("user_id", userId)
            .eq("channel_id", args.channelId);
        } catch {
          /* best-effort */
        }
        return;
      }
      seatReadyRef.current = true;

      const connected = await startSession(args.channelId, op);
      if (op !== voiceOpRef.current) return;
      if (
        !connected ||
        connectionRef.current?.channelId !== args.channelId ||
        connectionRef.current?.serverId !== args.serverId
      ) {
        // Token/connect failed after seat — tear down so we are not stuck.
        if (op === voiceOpRef.current) {
          void leaveVoice();
        }
        return;
      }
      // After await: a newer join/leave may own the seat. Drop this upsert if stale.
      if (op !== voiceOpRef.current) {
        const client = createClient();
        const { data: existing } = await client
          .from("voice_states")
          .select("channel_id")
          .eq("user_id", userId)
          .maybeSingle();
        const current = connectionRef.current;
        if (existing?.channel_id === args.channelId) {
          for (let attempt = 0; attempt < 4; attempt += 1) {
            const live = connectionRef.current;
            if (!live) {
              await client
                .from("voice_states")
                .delete()
                .eq("user_id", userId)
                .eq("channel_id", args.channelId);
              void publishVoiceRoster(args.serverId, {
                type: "remove",
                user_id: userId,
                server_id: args.serverId,
                channel_id: args.channelId,
              });
              break;
            }
            if (live.channelId === args.channelId && current?.channelId === args.channelId) {
              break;
            }
            await saveVoiceState({
              user_id: userId,
              channel_id: live.channelId,
              server_id: live.serverId,
              muted: mutedRef.current,
              deafened: deafenedRef.current,
              camera_on: cameraOnRef.current,
              screen_on: screenSharingRef.current,
              speaking: speakingLocalRef.current,
              updated_at: new Date().toISOString(),
            });
            const after = connectionRef.current;
            if (
              after &&
              after.channelId === live.channelId &&
              after.serverId === live.serverId
            ) {
              break;
            }
            if (!after) continue;
          }
        }
        return;
      }
      if (skipAutoJoinRef.current.has(args.channelId)) {
        const stillOurs =
          connectionRef.current?.channelId === args.channelId &&
          connectionRef.current?.serverId === args.serverId;
        if (!stillOurs) return;
        const client = createClient();
        await client
          .from("voice_states")
          .delete()
          .eq("user_id", userId)
          .eq("channel_id", args.channelId);
        void publishVoiceRoster(args.serverId, {
          type: "remove",
          user_id: userId,
          server_id: args.serverId,
          channel_id: args.channelId,
        });
        await stopSession();
        detachBroadcast();
        setConnection(null);
        connectionRef.current = null;
        return;
      }
      void publishVoiceRoster(args.serverId, { type: "upsert", state: row });
    },
    [attachBroadcast, detachBroadcast, leaveVoice, startSession, stopSession, waitForHideLists],
  );

  const toggleMute = useCallback(() => {
    if (mutedRef.current) {
      // Speak revoked — stay muted until permission returns.
      if (speakLockedRef.current) return;
      if (micLostRef.current) {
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
          setMuteLinked(false);
          muteLinkedRef.current = false;
          playSound("unmute");
          void persistFlags(false, false);
        }, 250);
        return;
      }
      setMuteLinked(false);
      muteLinkedRef.current = false;
      playSound("unmute");
      void persistFlags(false, false);
      return;
    }
    playSound("mute");
    void persistFlags(true, deafenedRef.current);
  }, [persistFlags]);

  const toggleCamera = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || !connectionRef.current) return;
    if (cameraStartPendingRef.current || cameraQualityPendingRef.current) return;
    cameraStartPendingRef.current = true;
    try {
      if (cameraOnRef.current) {
        await session.setCameraEnabled(false);
        await persistMediaFlags(false, screenSharingRef.current);
        return;
      }
      // Speak revoked — do not start new camera publish.
      if (speakLockedRef.current) {
        setMicError("You don't have permission to turn on your camera.");
        return;
      }
      const startedQuality = mediaQualityRef.current.cameraQuality;
      const stream = await session.setCameraEnabled(true, {
        quality: startedQuality,
      });
      if (!stream) {
        setMicError("Camera failed to start.");
        return;
      }
      if (speakLockedRef.current || !connectionRef.current) {
        await session.setCameraEnabled(false);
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
    const session = sessionRef.current;
    if (!session || !connectionRef.current) return;
    if (screenQualityPendingRef.current) return;
    if (screenSharingRef.current) {
      playSound("screenshare-stop");
      await session.setScreenShareEnabled(false);
      await persistMediaFlags(cameraOnRef.current, false);
      return;
    }
    // Speak revoked — do not start new screen publish.
    if (speakLockedRef.current) {
      setMicError("You don't have permission to share your screen.");
      return;
    }
    if (screenSharePendingRef.current) return;
    screenSharePendingRef.current = true;
    try {
      const startedQuality = mediaQualityRef.current.screenQuality;
      const stream = await session.setScreenShareEnabled(true, {
        quality: startedQuality,
      });
      if (!stream) return;
      if (speakLockedRef.current || !connectionRef.current) {
        await session.setScreenShareEnabled(false);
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
      if (speakLockedRef.current) return;
      if (!cameraOnRef.current && !cameraQualityPendingRef.current) return;
      if (cameraQualityPendingRef.current) return;
      cameraQualityPendingRef.current = true;
      const op = voiceOpRef.current;
      const gen = sessionGenRef.current;
      try {
        let applied = quality;
        while (true) {
          const stream = await session.applyCameraQuality(applied);
          if (
            sessionRef.current !== session ||
            voiceOpRef.current !== op ||
            sessionGenRef.current !== gen
          ) {
            return;
          }
          if (speakLockedRef.current || !connectionRef.current) {
            await session.setCameraEnabled(false);
            cameraOnRef.current = false;
            await persistMediaFlags(false, screenSharingRef.current);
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
            await persistMediaFlags(true, screenSharingRef.current);
          }
          break;
        }
      } finally {
        cameraQualityPendingRef.current = false;
        if (!cameraOnRef.current) {
          setCameraOn(false);
          void persistMediaFlags(false, screenSharingRef.current);
        }
      }
    },
    [mediaQuality, persistMediaFlags],
  );

  const lockSpeakPublish = useCallback(async () => {
    speakLockedRef.current = true;
    setSpeakLocked(true);
    sessionRef.current?.setPublishLocked(true);
    if (!mutedRef.current) {
      setMuted(true);
      mutedRef.current = true;
      sessionRef.current?.setMuted(true);
      void persistFlags(true, deafenedRef.current);
    }
    const session = sessionRef.current;
    if (!session || !connectionRef.current) return;
    const hadCamera =
      cameraOnRef.current ||
      cameraQualityPendingRef.current ||
      cameraStartPendingRef.current;
    const hadScreen =
      screenSharingRef.current ||
      screenSharePendingRef.current ||
      screenQualityPendingRef.current;
    cameraOnRef.current = false;
    screenSharingRef.current = false;
    cameraQualityPendingRef.current = false;
    screenQualityPendingRef.current = false;
    if (hadCamera) {
      await session.setCameraEnabled(false);
    }
    if (hadScreen) {
      playSound("screenshare-stop");
      await session.setScreenShareEnabled(false);
    }
    await persistMediaFlags(false, false);
  }, [persistFlags, persistMediaFlags]);

  const setScreenQuality = useCallback(
    async (quality: ScreenQualityId) => {
      mediaQuality.setScreenQuality(quality);
      const session = sessionRef.current;
      if (!session) return;
      session.setMediaQualityPrefs({ screenQuality: quality });
      if (speakLockedRef.current) return;
      if (!screenSharingRef.current && !screenQualityPendingRef.current) return;
      if (screenQualityPendingRef.current) return;
      screenQualityPendingRef.current = true;
      const op = voiceOpRef.current;
      const gen = sessionGenRef.current;
      try {
        let applied = quality;
        while (true) {
          const stream = await session.applyScreenShareSettings({
            quality: applied,
          });
          if (
            sessionRef.current !== session ||
            voiceOpRef.current !== op ||
            sessionGenRef.current !== gen
          ) {
            return;
          }
          if (speakLockedRef.current || !connectionRef.current) {
            await session.setScreenShareEnabled(false);
            screenSharingRef.current = false;
            await persistMediaFlags(cameraOnRef.current, false);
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

  const toggleDeafen = useCallback(() => {
    if (deafenedRef.current) {
      playSound("undeafen");
      if (muteLinkedRef.current) {
        setMuteLinked(false);
        muteLinkedRef.current = false;
        // Stay muted when Speak is locked or the mic is gone.
        if (speakLockedRef.current || micLostRef.current) {
          void persistFlags(true, false);
          return;
        }
        if (!sessionRef.current?.hasLiveMicrophone()) {
          micLostRef.current = true;
          void persistFlags(true, false);
          return;
        }
        void persistFlags(false, false);
        return;
      }
      void persistFlags(mutedRef.current, false);
      return;
    }
    playSound("deafen");
    if (!mutedRef.current) {
      setMuteLinked(true);
      muteLinkedRef.current = true;
      void persistFlags(true, true);
      return;
    }
    setMuteLinked(false);
    muteLinkedRef.current = false;
    void persistFlags(true, true);
  }, [persistFlags]);

  const syncSkipFromStorage = useCallback(() => {
    for (const id of readSkipChannels()) {
      skipAutoJoinRef.current.add(id);
    }
  }, []);

  const shouldSkipAutoJoin = useCallback(
    (channelId: string) => {
      syncSkipFromStorage();
      return skipAutoJoinRef.current.has(channelId);
    },
    [syncSkipFromStorage],
  );

  const clearSkipAutoJoin = useCallback(
    (channelId?: string) => {
      syncSkipFromStorage();
      if (channelId) skipAutoJoinRef.current.delete(channelId);
      else skipAutoJoinRef.current.clear();
      writeSkipChannels(skipAutoJoinRef.current);
    },
    [syncSkipFromStorage],
  );

  // Restore at most once per login — do not re-bind when session callbacks
  // change (leaveVoice used to reschedule restore and resurrect voice_states).
  useEffect(() => {
    syncSkipFromStorage();
    cancelPendingLeave();
    if (!user) return;
    let cancelled = false;
    const uid = user.id;
    const supabase = createClient();

    let restoreAttempts = 0;
    function trackRestore() {
      const run = restore().finally(() => {
        if (restoreInflightRef.current === run) restoreInflightRef.current = null;
      });
      restoreInflightRef.current = run;
      return run;
    }
    async function restore() {
      const restoreOp = voiceOpRef.current;
      syncSkipFromStorage();
      const { data, error } = await supabase
        .from("voice_states")
        .select("*")
        .eq("user_id", uid)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        if (restoreAttempts < 5) {
          restoreAttempts += 1;
          window.setTimeout(() => {
            if (!cancelled && !connectionRef.current) void trackRestore();
          }, 2_000);
        }
        return;
      }
      if (!data) return;
      if (connectionRef.current) return;

      if (skipAutoJoinRef.current.has(data.channel_id)) {
        if (connectionRef.current) return;
        await supabase
          .from("voice_states")
          .delete()
          .eq("user_id", uid)
          .eq("channel_id", data.channel_id);
        return;
      }

      const ageMs = Date.now() - new Date(data.updated_at).getTime();
      if (Number.isFinite(ageMs) && ageMs > VOICE_STALE_AFTER_MS) {
        if (connectionRef.current) return;
        await supabase
          .from("voice_states")
          .delete()
          .eq("user_id", uid)
          .eq("channel_id", data.channel_id);
        return;
      }

      const [channelRes, serverRes] = await Promise.all([
        supabase.from("channels").select("id, name").eq("id", data.channel_id).maybeSingle(),
        supabase.from("servers").select("id, name").eq("id", data.server_id).maybeSingle(),
      ]);
      if (cancelled) return;
      if (channelRes.error || serverRes.error) {
        if (restoreAttempts < 5) {
          restoreAttempts += 1;
          window.setTimeout(() => {
            if (!cancelled && !connectionRef.current) void trackRestore();
          }, 2_000);
        }
        return;
      }
      const channel = channelRes.data;
      const server = serverRes.data;
      if (!channel || !server) {
        await supabase
          .from("voice_states")
          .delete()
          .eq("user_id", uid)
          .eq("channel_id", data.channel_id);
        return;
      }

      const [viewRes, connectRes] = await Promise.all([
        supabase.rpc("user_has_channel_permission", {
          p_channel_id: data.channel_id,
          p_permission: "VIEW_CHANNEL",
        }),
        supabase.rpc("user_has_channel_permission", {
          p_channel_id: data.channel_id,
          p_permission: "CONNECT",
        }),
      ]);
      if (cancelled || connectionRef.current) return;
      if (viewRes.error || connectRes.error) {
        if (restoreAttempts < 5) {
          restoreAttempts += 1;
          window.setTimeout(() => {
            if (!cancelled && !connectionRef.current) void trackRestore();
          }, 2_000);
        }
        return;
      }
      if (viewRes.data !== true || connectRes.data !== true) {
        await supabase
          .from("voice_states")
          .delete()
          .eq("user_id", uid)
          .eq("channel_id", data.channel_id);
        return;
      }

      const { data: timedOut, error: timeoutError } = await supabase.rpc(
        "current_user_is_timed_out",
        { p_server_id: data.server_id },
      );
      if (timeoutError) {
        if (restoreAttempts < 5) {
          restoreAttempts += 1;
          window.setTimeout(() => {
            if (!cancelled && !connectionRef.current) void trackRestore();
          }, 2_000);
        }
        return;
      }
      if (timedOut === true) {
        await supabase
          .from("voice_states")
          .delete()
          .eq("user_id", uid)
          .eq("channel_id", data.channel_id);
        return;
      }

      const blockedOccupantRes = await supabase.rpc(
        "voice_channel_blocked_for_me",
        { p_channel_id: data.channel_id },
      );
      if (cancelled || connectionRef.current) return;
      if (blockedOccupantRes.error || blockedOccupantRes.data === true) {
        await supabase
          .from("voice_states")
          .delete()
          .eq("user_id", uid)
          .eq("channel_id", data.channel_id);
        return;
      }

      syncSkipFromStorage();
      if (cancelled || connectionRef.current) return;
      if (skipAutoJoinRef.current.has(data.channel_id)) {
        await supabase
          .from("voice_states")
          .delete()
          .eq("user_id", uid)
          .eq("channel_id", data.channel_id);
        return;
      }

      setMuted(data.muted);
      setDeafened(data.deafened);
      mutedRef.current = data.muted;
      deafenedRef.current = data.deafened;
      speakingLocalRef.current = false;
      setSelfSpeaking(false);
      const next: VoiceConnection = {
        channelId: data.channel_id,
        serverId: data.server_id,
        channelName: channel.name,
        serverName: server.name,
      };
      // Refresh seat row and arm heartbeat so restored voice stays visible.
      // Clear a leftover speaking flag from the previous session.
      const { data: refreshedSeat, error: refreshError } = await supabase
        .from("voice_states")
        .update({
          speaking: false,
          camera_on: false,
          screen_on: false,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", uid)
        .eq("channel_id", data.channel_id)
        .select("channel_id")
        .maybeSingle();
      if (cancelled || connectionRef.current) return;
      if (refreshError) {
        if (restoreAttempts < 5) {
          restoreAttempts += 1;
          window.setTimeout(() => {
            if (!cancelled && !connectionRef.current) void trackRestore();
          }, 2_000);
        }
        return;
      }
      if (!refreshedSeat) return;
      if (restoreOp !== voiceOpRef.current) return;

      const op = ++voiceOpRef.current;
      seatReadyRef.current = true;
      speakLockedRef.current = true;
      setSpeakLocked(true);
      sessionRef.current?.setPublishLocked(true);
      setConnection(next);
      connectionRef.current = next;
      attachBroadcast(data.channel_id);
      const restored = await startSession(data.channel_id, op);
      if (
        op === voiceOpRef.current &&
        !restored &&
        connectionRef.current?.channelId === data.channel_id
      ) {
        void leaveVoice();
      }
    }

    const defer = window.setTimeout(() => {
      void trackRestore();
    }, 2_000);
    return () => {
      cancelled = true;
      window.clearTimeout(defer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per user id
  }, [user?.id]);

  // Voice must survive client navigations (Home/Games/etc.). Only tear down on
  // provider unmount (full app unload) or explicit leave / sign-out.
  useEffect(() => {
    return () => {
      const userId = userIdRef.current;
      const left = connectionRef.current;
      connectionRef.current = null;
      if (!userId || !left) return;
      try {
        const supabase = createClient();
        void supabase.from("voice_states").delete().eq("user_id", userId);
      } catch {
        /* unmounting */
      }
    };
  }, []);

  useEffect(() => {
    const supabase = createClient();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      void leaveVoice();
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, [leaveVoice]);

  useEffect(() => {
    if (!connection || !user) return;
    const supabase = createClient();
    const userId = user.id;
    const channelId = connection.channelId;

    async function beat() {
      if (!connectionRef.current || userIdRef.current !== userId) return;
      if (connectionRef.current.channelId !== channelId) return;
      // Do not leave before the seat row exists (join races startSession).
      if (!seatReadyRef.current) return;
      const startedOp = voiceOpRef.current;
      const startedGen = sessionGenRef.current;
      const stillLive = () =>
        !!connectionRef.current &&
        connectionRef.current.channelId === channelId &&
        voiceOpRef.current === startedOp &&
        sessionGenRef.current === startedGen;
      const updatedAt = new Date().toISOString();
      const { data: updatedRows, error } = await supabase
        .from("voice_states")
        .update({
          updated_at: updatedAt,
          camera_on:
            !speakLockedRef.current &&
            (cameraOnRef.current || cameraQualityPendingRef.current),
          screen_on:
            screenSharingRef.current || screenQualityPendingRef.current,
        })
        .eq("user_id", userId)
        .eq("channel_id", channelId)
        .select("user_id");
      if (!stillLive()) {
        return;
      }
      // Seat deleted by timeout/block — leave LiveKit immediately.
      if (!error && updatedRows && updatedRows.length > 0) {
        return;
      }
      // Update error (e.g. timeout trigger) or zero rows — confirm seat.
      const { data: seat, error: seatError } = await supabase
        .from("voice_states")
        .select("user_id")
        .eq("user_id", userId)
        .eq("channel_id", channelId)
        .maybeSingle();
      if (!stillLive()) {
        return;
      }
      if (seatError) return;
      if (!seat) {
        // A throttled background tab can miss the stale window while LiveKit
        // is still up. Rewrite only when the session is still authorized.
        if (!sessionRef.current?.connected) {
          void leaveVoice();
          return;
        }
        const [viewRes, connectRes, blockedRes] = await Promise.all([
          supabase.rpc("user_has_channel_permission", {
            p_channel_id: channelId,
            p_permission: "VIEW_CHANNEL",
          }),
          supabase.rpc("user_has_channel_permission", {
            p_channel_id: channelId,
            p_permission: "CONNECT",
          }),
          supabase.rpc("voice_channel_blocked_for_me", {
            p_channel_id: channelId,
          }),
        ]);
        if (
          !connectionRef.current ||
          connectionRef.current.channelId !== channelId
        ) {
          return;
        }
        if (
          viewRes.error ||
          connectRes.error ||
          blockedRes.error ||
          viewRes.data !== true ||
          connectRes.data !== true ||
          blockedRes.data === true
        ) {
          void leaveVoice();
          return;
        }
        const { data: timedOut, error: membershipError } = await supabase.rpc(
          "current_user_is_timed_out",
          { p_server_id: connectionRef.current.serverId },
        );
        if (membershipError) {
          void leaveVoice();
          return;
        }
        if (timedOut === true) {
          void leaveVoice();
          return;
        }
        if (!stillLive() || !connectionRef.current) return;
        const saveError = await saveVoiceState({
          user_id: userId,
          channel_id: channelId,
          server_id: connectionRef.current.serverId,
          muted: mutedRef.current,
          deafened: deafenedRef.current,
          camera_on:
            !speakLockedRef.current &&
            (cameraOnRef.current || cameraQualityPendingRef.current),
          screen_on:
            !speakLockedRef.current &&
            (screenSharingRef.current || screenQualityPendingRef.current),
          speaking: speakingLocalRef.current,
          updated_at: new Date().toISOString(),
        });
        if (!stillLive()) {
          if (connectionRef.current?.channelId !== channelId) {
            await supabase
              .from("voice_states")
              .delete()
              .eq("user_id", userId)
              .eq("channel_id", channelId);
          }
          return;
        }
        if (saveError) {
          void leaveVoice();
          return;
        }
        const { data: rewritten, error: rewriteError } = await supabase
          .from("voice_states")
          .select("user_id")
          .eq("user_id", userId)
          .eq("channel_id", channelId)
          .maybeSingle();
        if (!stillLive()) {
          if (connectionRef.current?.channelId !== channelId) {
            await supabase
              .from("voice_states")
              .delete()
              .eq("user_id", userId)
              .eq("channel_id", channelId);
          }
          return;
        }
        if (rewriteError || !rewritten) {
          void leaveVoice();
        }
      }
    }

    async function enforcePermissions() {
      if (!connectionRef.current || userIdRef.current !== userId) return;
      if (connectionRef.current.channelId !== channelId) return;
      const [viewRes, connectRes, speakRes] = await Promise.all([
        supabase.rpc("user_has_channel_permission", {
          p_channel_id: channelId,
          p_permission: "VIEW_CHANNEL",
        }),
        supabase.rpc("user_has_channel_permission", {
          p_channel_id: channelId,
          p_permission: "CONNECT",
        }),
        supabase.rpc("user_has_channel_permission", {
          p_channel_id: channelId,
          p_permission: "SPEAK",
        }),
      ]);
      if (!connectionRef.current || userIdRef.current !== userId) return;
      if (connectionRef.current.channelId !== channelId) return;
      // A transport failure is not a permission denial.
      if (viewRes.error || connectRes.error || speakRes.error) return;
      const canView = viewRes.data;
      const canConnect = connectRes.data;
      const canSpeak = speakRes.data;
      if (canView !== true || canConnect !== true) {
        void leaveVoice();
        return;
      }
      const { data: channelRow, error: channelError } = await supabase
        .from("channels")
        .select("server_id")
        .eq("id", channelId)
        .maybeSingle();
      if (channelError) return;
      if (channelRow?.server_id) {
        const { data: timedOut, error: membershipError } = await supabase.rpc(
          "current_user_is_timed_out",
          { p_server_id: channelRow.server_id },
        );
        // Fail closed — match LiveKit token route.
        if (membershipError) {
          void leaveVoice();
          return;
        }
        if (timedOut === true) {
          void leaveVoice();
          return;
        }
      }
      if (!connectionRef.current || userIdRef.current !== userId) return;
      if (connectionRef.current.channelId !== channelId) return;
      // Mid-call block with a seated peer — Pass 14 only gated join.
      const blockedOccupantRes = await supabase.rpc(
        "voice_channel_blocked_for_me",
        { p_channel_id: channelId },
      );
      if (
        !connectionRef.current ||
        userIdRef.current !== userId ||
        connectionRef.current.channelId !== channelId
      ) {
        return;
      }
      // Transport failure is not a block — only leave on confirmed true.
      if (blockedOccupantRes.error) return;
      if (blockedOccupantRes.data === true) {
        void leaveVoice();
        return;
      }

      if (canSpeak !== true) {
        void lockSpeakPublish();
      } else if (speakLockedRef.current) {
        const session = sessionRef.current;
        const liveChannelId = connectionRef.current?.channelId;
        if (!session || !liveChannelId) {
          window.setTimeout(() => void enforcePermissions(), 250);
          return;
        }
        // Join and restore publish the session before LiveKit is connected.
        // Reminting then would disconnect the in-flight first connect.
        if (!session.connected || sessionConnectInflightRef.current) {
          window.setTimeout(() => void enforcePermissions(), 250);
          return;
        }
        if (session.canPublishNow()) {
          speakLockedRef.current = false;
          setSpeakLocked(false);
          session.setPublishLocked(false);
          session.setMuted(mutedRef.current);
          if (devicesRef.current.inputDeviceId) {
            void session.setInputDeviceId(devicesRef.current.inputDeviceId);
          }
          return;
        }
        if (speakRemintInflightRef.current) return;
        speakRemintInflightRef.current = true;
        try {
          const { token, url } = await fetchLiveKitToken(
            voiceRoomName(liveChannelId),
          );
          if (
            sessionRef.current !== session ||
            connectionRef.current?.channelId !== liveChannelId
          ) {
            return;
          }
          await session.connect({ url, token, identity: userId });
          if (
            sessionRef.current !== session ||
            connectionRef.current?.channelId !== liveChannelId
          ) {
            return;
          }
          session.setMuted(mutedRef.current);
          session.setDeafened(deafenedRef.current);
          session.setOutputDeviceId(devicesRef.current.outputDeviceId);
          session.setOutputVolume(devicesRef.current.outputVolume);
          session.setInputVolume(devicesRef.current.inputVolume);
          if (devicesRef.current.inputDeviceId) {
            void session.setInputDeviceId(devicesRef.current.inputDeviceId);
          }
          applyEffectiveVoiceMutes();
        } catch {
          void leaveVoice();
          return;
        } finally {
          speakRemintInflightRef.current = false;
        }
        const speakAgain = await supabase.rpc("user_has_channel_permission", {
          p_channel_id: liveChannelId,
          p_permission: "SPEAK",
        });
        if (
          speakAgain.error ||
          speakAgain.data !== true ||
          !session.canPublishNow()
        ) {
          void lockSpeakPublish();
          return;
        }
        speakLockedRef.current = false;
        setSpeakLocked(false);
        session.setPublishLocked(false);
        setMicError(null);
        if (!mutedRef.current) session.setMuted(false);
      }
    }

    void beat();
    void enforcePermissions();
    const timer = window.setInterval(() => void beat(), VOICE_HEARTBEAT_MS);
    const permTimer = window.setInterval(
      () => void enforcePermissions(),
      8_000,
    );
    function onWake() {
      if (document.visibilityState === "hidden") return;
      void beat();
      void enforcePermissions();
    }
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("focus", onWake);
    const serverId = connection.serverId;
    const permChannel = supabase
      .channel(`voice-speak:${channelId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "member_roles",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void enforcePermissions();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "roles",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void enforcePermissions();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "channels",
          filter: `id=eq.${channelId}`,
        },
        () => {
          void enforcePermissions();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "channel_categories",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void enforcePermissions();
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          const now = Date.now();
          if (now - lastSpeakWakeResubAtRef.current >= 5_000) {
            lastSpeakWakeResubAtRef.current = now;
            setSpeakWakeEpoch((n) => n + 1);
          }
          void enforcePermissions();
        }
      });
    return () => {
      window.clearInterval(timer);
      window.clearInterval(permTimer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("focus", onWake);
      void supabase.removeChannel(permChannel);
    };
  }, [
    connection,
    user,
    leaveVoice,
    persistFlags,
    persistMediaFlags,
    lockSpeakPublish,
    speakWakeEpoch,
  ]);

  // Leave when blocked with a seated LiveKit peer (outgoing or inbound).
  useEffect(() => {
    if (!connection) return;
    const peers = sessionRef.current?.peerIds() ?? [];
    for (const peerId of peers) {
      if (!peerId || peerId === userIdRef.current) continue;
      if (
        blockedIds.includes(peerId) ||
        inboundBlockedIds.includes(peerId)
      ) {
        void leaveVoice();
        return;
      }
    }
  }, [connection, blockedIds, inboundBlockedIds, leaveVoice]);

  // Re-scan peers for either-direction blocks (covers mid-call inbound blocks).
  useEffect(() => {
    if (!connection || !user) return;
    let cancelled = false;
    let scanGen = 0;

    async function rescanPeers() {
      const gen = ++scanGen;
      const peers = sessionRef.current?.peerIds() ?? [];
      const nextInbound: string[] = [];
      for (const peerId of peers) {
        if (!peerId || peerId === userIdRef.current) continue;
        if (blockedIdsRef.current.includes(peerId)) continue;
        const { blocked, error } = await loadAreUsersBlocked(peerId);
        if (cancelled || gen !== scanGen) return;
        if (error) {
          // Transient error: fail closed on audio without kicking on a blip.
          tempMutedPeerIdsRef.current.add(peerId);
          if (inboundBlockedRef.current.includes(peerId)) {
            nextInbound.push(peerId);
          }
          continue;
        }
        tempMutedPeerIdsRef.current.delete(peerId);
        if (blocked) nextInbound.push(peerId);
      }
      if (cancelled || gen !== scanGen) return;
      applyEffectiveVoiceMutes();
      setInboundBlockedIds((prev) => {
        const same =
          prev.length === nextInbound.length &&
          prev.every((id) => nextInbound.includes(id));
        return same ? prev : nextInbound;
      });
    }

    void rescanPeers();
    const timer = window.setInterval(() => void rescanPeers(), 5_000);

    const supabase = createClient();
    const channel = supabase
      .channel(`voice-inbound-blocks:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "blocked_users",
          filter: `blocked_id=eq.${user.id}`,
        },
        () => {
          const peers = sessionRef.current?.peerIds() ?? [];
          for (const peerId of peers) {
            if (!peerId || peerId === userIdRef.current) continue;
            tempMutedPeerIdsRef.current.add(peerId);
          }
          applyEffectiveVoiceMutes();
          void rescanPeers();
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [connection, user]);

  useEffect(() => {
    if (!user) return;
    const supabase = createClient();

    async function prune() {
      const { error } = await supabase.rpc("cleanup_stale_voice_states", {
        max_age: VOICE_STALE_INTERVAL,
      });
      void error;
    }

    const boot = window.setTimeout(() => void prune(), 4_000);
    const timer = window.setInterval(() => void prune(), VOICE_CLEANUP_POLL_MS);
    return () => {
      window.clearTimeout(boot);
      window.clearInterval(timer);
    };
  }, [user]);

  useEffect(() => {
    return () => {
      voiceOpRef.current += 1;
      void stopSession();
      detachBroadcast();
      cancelPendingLeave();
    };
  }, [detachBroadcast, stopSession]);

  useEffect(() => {
    if (!connection) return;
    if (devices.inputDeviceId) {
      void sessionRef.current?.setInputDeviceId(devices.inputDeviceId);
    }
  }, [connection, devices.inputDeviceId]);

  useEffect(() => {
    if (!connection) return;
    sessionRef.current?.setInputVolume(devices.inputVolume);
  }, [connection, devices.inputVolume]);

  useEffect(() => {
    sessionRef.current?.setOutputDeviceId(devices.outputDeviceId);
  }, [devices.outputDeviceId]);

  useEffect(() => {
    sessionRef.current?.setOutputVolume(devices.outputVolume);
  }, [devices.outputVolume]);

  useEffect(() => {
    applyEffectiveVoiceMutes();
  }, [audioBlockedPeerIds, applyEffectiveVoiceMutes, blockedLoading, ignoredLoading]);

  useEffect(() => {
    if (connection) return;
    tempMutedPeerIdsRef.current.clear();
    setInboundBlockedIds([]);
    speakLockedRef.current = false;
    setSpeakLocked(false);
  }, [connection]);

  useEffect(() => {
    if (!connection) return;
    function unlock() {
      sessionRef.current?.unlockRemoteAudio();
      for (const el of document.querySelectorAll<HTMLAudioElement>("audio[data-peer-id]")) {
        void el.play().catch(() => undefined);
      }
    }
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [connection]);

  const isSpeaking = useCallback(
    (userId: string) => speakingUserIds.has(userId),
    [speakingUserIds],
  );

  // Localhost QA: drive speaking outline + leave without relying on mic / chrome.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hostname !== "localhost") return;
    const w = window as Window & {
      __REDSSS_SET_LOCAL_SPEAKING__?: (
        speaking: boolean,
        opts?: { force?: boolean },
      ) => void;
      __REDSSS_LEAVE_VOICE__?: () => void;
      __REDSSS_SET_MUTED__?: (muted: boolean) => void;
      __REDSSS_SET_DEAFENED__?: (deafened: boolean) => void;
    };
    w.__REDSSS_SET_LOCAL_SPEAKING__ = setLocalSpeaking;
    w.__REDSSS_LEAVE_VOICE__ = () => {
      void leaveVoice();
    };
    w.__REDSSS_SET_MUTED__ = (muted: boolean) => {
      if (!muted && speakLockedRef.current) return;
      void persistFlags(muted, deafenedRef.current);
    };
    w.__REDSSS_SET_DEAFENED__ = (deafened: boolean) => {
      if (deafened) {
        // Match toggleDeafen: deafen forces mute.
        muteLinkedRef.current = !mutedRef.current;
        setMuteLinked(muteLinkedRef.current);
        void persistFlags(true, true);
      } else if (muteLinkedRef.current) {
        muteLinkedRef.current = false;
        setMuteLinked(false);
        if (
          speakLockedRef.current ||
          micLostRef.current ||
          !sessionRef.current?.hasLiveMicrophone()
        ) {
          micLostRef.current = true;
          void persistFlags(true, false);
        } else {
          void persistFlags(false, false);
        }
      } else {
        void persistFlags(mutedRef.current, false);
      }
    };
    return () => {
      delete w.__REDSSS_SET_LOCAL_SPEAKING__;
      delete w.__REDSSS_LEAVE_VOICE__;
      delete w.__REDSSS_SET_MUTED__;
      delete w.__REDSSS_SET_DEAFENED__;
    };
  }, [setLocalSpeaking, leaveVoice, persistFlags]);

  const value = useMemo<VoiceSessionContextValue>(
    () => ({
      connection,
      muted,
      deafened,
      quality,
      speakingUserIds,
      selfSpeaking,
      micLevel,
      micError,
      isSpeaking,
      inputDeviceId: devices.inputDeviceId,
      outputDeviceId: devices.outputDeviceId,
      inputVolume: devices.inputVolume,
      outputVolume: devices.outputVolume,
      inputs: devices.inputs,
      outputs: devices.outputs,
      joinVoice,
      leaveVoice,
      toggleMute,
      toggleDeafen,
      cameraOn,
      screenSharing,
      localVideoStream,
      localScreenStream,
      remoteMedia,
      toggleCamera,
      toggleScreenShare,
      cameraQuality: mediaQuality.prefs.cameraQuality,
      screenQuality: mediaQuality.prefs.screenQuality,
      setCameraQuality,
      setScreenQuality,
      lockSpeakPublish,
      setInputDeviceId: devices.setInputDeviceId,
      setOutputDeviceId: devices.setOutputDeviceId,
      setInputVolume: devices.setInputVolume,
      setOutputVolume: devices.setOutputVolume,
      refreshDevices: () => void devices.refresh(),
      shouldSkipAutoJoin,
      clearSkipAutoJoin,
      hideVoiceChannelChrome,
      setHideVoiceChannelChrome,
    }),
    [
      connection,
      muted,
      deafened,
      quality,
      speakingUserIds,
      selfSpeaking,
      micLevel,
      micError,
      isSpeaking,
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
      joinVoice,
      leaveVoice,
      toggleMute,
      toggleDeafen,
      cameraOn,
      screenSharing,
      localVideoStream,
      localScreenStream,
      remoteMedia,
      toggleCamera,
      toggleScreenShare,
      mediaQuality.prefs.cameraQuality,
      mediaQuality.prefs.screenQuality,
      setCameraQuality,
      setScreenQuality,
      lockSpeakPublish,
      shouldSkipAutoJoin,
      clearSkipAutoJoin,
      hideVoiceChannelChrome,
    ],
  );

  return (
    <VoiceSessionContext.Provider value={value}>{children}</VoiceSessionContext.Provider>
  );
}
