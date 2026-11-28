"use client";

import type {
  LocalTrack,
  Participant,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
  TrackPublication,
} from "livekit-client";

export type LiveKitRemoteMedia = {
  camera: MediaStream | null;
  screen: MediaStream | null;
};

export type LiveKitMediaSessionOptions = {
  onRemoteMedia?: (
    peerId: string,
    media: LiveKitRemoteMedia | null,
  ) => void;
  onSpeaking?: (userId: string, speaking: boolean) => void;
  onActiveSpeakers?: (userIds: string[]) => void;
  onPeerJoined?: (peerId: string) => void;
  onPeerLeft?: (peerId: string) => void;
  onLocalStreams?: (streams: {
    camera: MediaStream | null;
    screen: MediaStream | null;
  }) => void;
  onMicLevel?: (level: number) => void;
  onAudioPlaybackBlocked?: (blocked: boolean) => void;
  onError?: (message: string) => void;
  onConnected?: () => void;
  onDisconnected?: () => void;
};

/**
 * Thin LiveKit Room wrapper that maps tracks into the messenger's existing
 * MediaStream-based UI (remoteMedia / local camera+screen tiles).
 */
export class LiveKitMediaSession {
  private opts: LiveKitMediaSessionOptions;
  private room: Room | null = null;
  private closed = false;
  private muted = false;
  private deafened = false;
  private outputVolume = 1;
  private outputDeviceId = "";
  private blockedPeerIds = new Set<string>();
  private audioEls = new Map<string, HTMLAudioElement>();
  private remoteMedia = new Map<string, LiveKitRemoteMedia>();
  private knownPeers = new Set<string>();
  private localIdentity = "";
  private micLevelTimer: number | null = null;
  private audioPlaybackBlocked = false;
  private RoomCtor: typeof Room | null = null;
  private TrackSource: {
    Camera: string;
    Microphone: string;
    ScreenShare: string;
  } | null = null;

  constructor(opts: LiveKitMediaSessionOptions = {}) {
    this.opts = opts;
  }

  get connected() {
    return !!this.room && this.room.state === "connected";
  }

  peerIds() {
    return [...this.knownPeers];
  }

  async connect(args: { url: string; token: string; identity: string }) {
    if (this.closed) return;
    await this.disconnect({ silent: true });
    this.closed = false;
    this.localIdentity = args.identity;

    const lk = await import("livekit-client");
    this.RoomCtor = lk.Room;
    this.TrackSource = lk.Track.Source as unknown as {
      Camera: string;
      Microphone: string;
      ScreenShare: string;
    };

    const room = new lk.Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.room = room;
    this.bindRoom(room, lk);

    try {
      await room.connect(args.url, args.token);
      // Start with mic on (mute uses setMicrophoneEnabled(false) / track mute).
      await room.localParticipant.setMicrophoneEnabled(!this.muted);
      this.startMicLevelMeter();
      this.opts.onConnected?.();
      this.syncAllRemoteParticipants();
    } catch (error) {
      console.warn("[livekit] connect failed", error);
      this.opts.onError?.(
        error instanceof Error ? error.message : "Failed to connect to voice.",
      );
      await this.disconnect({ silent: true });
      throw error;
    }
  }

  async disconnect(opts?: { silent?: boolean }) {
    this.stopMicLevelMeter();
    const room = this.room;
    this.room = null;
    this.knownPeers.clear();
    for (const [peerId] of this.remoteMedia) {
      this.opts.onRemoteMedia?.(peerId, null);
    }
    this.remoteMedia.clear();
    for (const el of this.audioEls.values()) {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        /* ignore */
      }
    }
    this.audioEls.clear();
    if (room) {
      try {
        await room.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.opts.onLocalStreams?.({ camera: null, screen: null });
    if (!opts?.silent) this.opts.onDisconnected?.();
  }

  async dispose() {
    this.closed = true;
    await this.disconnect({ silent: true });
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    const room = this.room;
    if (!room) return;
    void room.localParticipant.setMicrophoneEnabled(!muted).catch((error) => {
      console.warn("[livekit] setMicrophoneEnabled failed", error);
    });
  }

  setDeafened(deafened: boolean) {
    this.deafened = deafened;
    this.applyRemoteAudio();
  }

  setOutputVolume(volume: number) {
    this.outputVolume = Math.min(1, Math.max(0, volume));
    this.applyRemoteAudio();
  }

  setOutputDeviceId(deviceId: string) {
    this.outputDeviceId = deviceId;
    this.applyRemoteAudio();
  }

  setBlockedPeerIds(ids: Iterable<string>) {
    this.blockedPeerIds = new Set(ids);
    this.applyRemoteAudio();
    // Re-publish remote media visibility for blocked peers (hide streams).
    for (const peerId of this.knownPeers) {
      this.publishPeerMedia(peerId);
    }
  }

  async setInputDeviceId(deviceId: string) {
    const room = this.room;
    if (!room || !deviceId) return;
    try {
      await room.switchActiveDevice("audioinput", deviceId);
    } catch (error) {
      console.warn("[livekit] switch mic failed", error);
    }
  }

  async setCameraEnabled(enabled: boolean): Promise<MediaStream | null> {
    const room = this.room;
    if (!room) return null;
    try {
      await room.localParticipant.setCameraEnabled(enabled);
      const stream = this.localStreamForSource("camera");
      this.opts.onLocalStreams?.({
        camera: stream,
        screen: this.localStreamForSource("screen"),
      });
      return stream;
    } catch (error) {
      console.warn("[livekit] camera failed", error);
      this.opts.onError?.(
        error instanceof Error ? error.message : "Camera failed.",
      );
      return null;
    }
  }

  async setScreenShareEnabled(enabled: boolean): Promise<MediaStream | null> {
    const room = this.room;
    if (!room) return null;
    try {
      await room.localParticipant.setScreenShareEnabled(enabled);
      const stream = this.localStreamForSource("screen");
      this.opts.onLocalStreams?.({
        camera: this.localStreamForSource("camera"),
        screen: stream,
      });
      return stream;
    } catch (error) {
      // User cancel is common — don't surface as a hard error.
      const name = error instanceof Error ? error.name : "";
      if (name !== "NotAllowedError" && name !== "AbortError") {
        console.warn("[livekit] screen share failed", error);
        this.opts.onError?.(
          error instanceof Error ? error.message : "Screen share failed.",
        );
      }
      return null;
    }
  }

  unlockRemoteAudio() {
    let any = false;
    for (const el of this.audioEls.values()) {
      if (!el.srcObject) continue;
      void el.play().then(
        () => {
          any = true;
          this.setAudioPlaybackBlocked(false);
        },
        () => this.setAudioPlaybackBlocked(true),
      );
    }
    if (this.audioEls.size === 0 || any) {
      this.setAudioPlaybackBlocked(false);
    }
  }

  private bindRoom(
    room: Room,
    lk: typeof import("livekit-client"),
  ) {
    room.on(lk.RoomEvent.ParticipantConnected, (participant) => {
      this.notePeerJoined(participant.identity);
    });
    room.on(lk.RoomEvent.ParticipantDisconnected, (participant) => {
      this.notePeerLeft(participant.identity);
    });
    room.on(
      lk.RoomEvent.TrackSubscribed,
      (track, publication, participant) => {
        this.handleTrackSubscribed(track, publication, participant);
      },
    );
    room.on(
      lk.RoomEvent.TrackUnsubscribed,
      (track, publication, participant) => {
        this.handleTrackUnsubscribed(track, publication, participant);
      },
    );
    room.on(lk.RoomEvent.TrackMuted, (publication, participant) => {
      if (participant instanceof lk.RemoteParticipant) {
        this.publishPeerMedia(participant.identity);
      }
    });
    room.on(lk.RoomEvent.TrackUnmuted, (publication, participant) => {
      if (participant instanceof lk.RemoteParticipant) {
        this.publishPeerMedia(participant.identity);
      }
    });
    room.on(lk.RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
      const ids = speakers.map((s) => s.identity);
      this.opts.onActiveSpeakers?.(ids);
      for (const peerId of this.knownPeers) {
        this.opts.onSpeaking?.(peerId, ids.includes(peerId));
      }
      if (this.localIdentity) {
        this.opts.onSpeaking?.(
          this.localIdentity,
          ids.includes(this.localIdentity),
        );
      }
    });
    room.on(lk.RoomEvent.Disconnected, () => {
      this.opts.onDisconnected?.();
    });
    room.on(lk.RoomEvent.MediaDevicesError, (error: Error) => {
      this.opts.onError?.(error.message || "Media device error.");
    });
    room.on(lk.RoomEvent.AudioPlaybackStatusChanged, () => {
      if (!room.canPlaybackAudio) {
        this.setAudioPlaybackBlocked(true);
      } else {
        this.setAudioPlaybackBlocked(false);
      }
    });
    room.on(lk.RoomEvent.LocalTrackPublished, () => {
      this.opts.onLocalStreams?.({
        camera: this.localStreamForSource("camera"),
        screen: this.localStreamForSource("screen"),
      });
    });
    room.on(lk.RoomEvent.LocalTrackUnpublished, () => {
      this.opts.onLocalStreams?.({
        camera: this.localStreamForSource("camera"),
        screen: this.localStreamForSource("screen"),
      });
    });
  }

  private syncAllRemoteParticipants() {
    const room = this.room;
    if (!room) return;
    for (const [, participant] of room.remoteParticipants) {
      this.notePeerJoined(participant.identity);
      for (const [, publication] of participant.trackPublications) {
        if (publication.track) {
          this.handleTrackSubscribed(
            publication.track,
            publication,
            participant,
          );
        }
      }
    }
  }

  private notePeerJoined(peerId: string) {
    if (!peerId || peerId === this.localIdentity) return;
    if (this.knownPeers.has(peerId)) return;
    this.knownPeers.add(peerId);
    this.opts.onPeerJoined?.(peerId);
  }

  private notePeerLeft(peerId: string) {
    if (!this.knownPeers.has(peerId)) return;
    this.knownPeers.delete(peerId);
    this.remoteMedia.delete(peerId);
    this.opts.onRemoteMedia?.(peerId, null);
    const el = this.audioEls.get(peerId);
    if (el) {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        /* ignore */
      }
      this.audioEls.delete(peerId);
    }
    this.opts.onSpeaking?.(peerId, false);
    this.opts.onPeerLeft?.(peerId);
  }

  private handleTrackSubscribed(
    track: RemoteTrack,
    publication: RemoteTrackPublication | TrackPublication,
    participant: Participant,
  ) {
    const peerId = participant.identity;
    this.notePeerJoined(peerId);
    const source = String(publication.source);
    if (track.kind === "audio" || source === this.TrackSource?.Microphone) {
      this.attachRemoteAudio(peerId, track);
      return;
    }
    this.publishPeerMedia(peerId);
  }

  private handleTrackUnsubscribed(
    track: RemoteTrack,
    publication: RemoteTrackPublication | TrackPublication,
    participant: Participant,
  ) {
    const peerId = participant.identity;
    const source = String(publication.source);
    if (track.kind === "audio" || source === this.TrackSource?.Microphone) {
      const el = this.audioEls.get(peerId);
      if (el) {
        try {
          el.pause();
          el.srcObject = null;
        } catch {
          /* ignore */
        }
      }
      return;
    }
    this.publishPeerMedia(peerId);
  }

  private attachRemoteAudio(peerId: string, track: RemoteTrack) {
    let el = this.audioEls.get(peerId);
    if (!el) {
      el = document.createElement("audio");
      el.autoplay = true;
      el.setAttribute("playsinline", "true");
      el.dataset.peerId = peerId;
      document.body.appendChild(el);
      this.audioEls.set(peerId, el);
    }
    track.attach(el);
    this.applyRemoteAudio();
    void el.play().then(
      () => this.setAudioPlaybackBlocked(false),
      () => this.setAudioPlaybackBlocked(true),
    );
  }

  private publishPeerMedia(peerId: string) {
    const room = this.room;
    if (!room) return;
    const participant = room.remoteParticipants.get(peerId);
    if (!participant || this.blockedPeerIds.has(peerId)) {
      this.remoteMedia.delete(peerId);
      this.opts.onRemoteMedia?.(peerId, null);
      return;
    }

    let camera: MediaStream | null = null;
    let screen: MediaStream | null = null;
    for (const [, pub] of participant.trackPublications) {
      const track = pub.track;
      if (!track || track.kind !== "video" || pub.isMuted) continue;
      const mediaStreamTrack = track.mediaStreamTrack;
      if (!mediaStreamTrack || mediaStreamTrack.readyState === "ended") continue;
      const source = String(pub.source);
      if (source === this.TrackSource?.ScreenShare) {
        screen = new MediaStream([mediaStreamTrack]);
      } else if (source === this.TrackSource?.Camera) {
        camera = new MediaStream([mediaStreamTrack]);
      }
    }
    const media: LiveKitRemoteMedia = { camera, screen };
    this.remoteMedia.set(peerId, media);
    if (!camera && !screen) {
      this.opts.onRemoteMedia?.(peerId, null);
    } else {
      this.opts.onRemoteMedia?.(peerId, media);
    }
  }

  private localStreamForSource(
    kind: "camera" | "screen",
  ): MediaStream | null {
    const room = this.room;
    if (!room || !this.TrackSource) return null;
    const source =
      kind === "screen"
        ? this.TrackSource.ScreenShare
        : this.TrackSource.Camera;
    for (const pub of room.localParticipant.trackPublications.values()) {
      if (String(pub.source) !== source) continue;
      const track = pub.track as LocalTrack | undefined;
      const mst = track?.mediaStreamTrack;
      if (mst && mst.readyState === "live") {
        return new MediaStream([mst]);
      }
    }
    return null;
  }

  private applyRemoteAudio() {
    for (const [peerId, el] of this.audioEls) {
      const blocked = this.blockedPeerIds.has(peerId) || this.deafened;
      el.muted = blocked;
      el.volume = blocked ? 0 : this.outputVolume;
      if (this.outputDeviceId && "setSinkId" in el) {
        void (
          el as HTMLAudioElement & {
            setSinkId: (id: string) => Promise<void>;
          }
        )
          .setSinkId(this.outputDeviceId)
          .catch(() => undefined);
      }
    }
  }

  private setAudioPlaybackBlocked(blocked: boolean) {
    if (this.audioPlaybackBlocked === blocked) return;
    this.audioPlaybackBlocked = blocked;
    this.opts.onAudioPlaybackBlocked?.(blocked);
    if (blocked) {
      // LiveKit helper starts audio after a user gesture.
      void this.room?.startAudio().catch(() => undefined);
    }
  }

  private startMicLevelMeter() {
    this.stopMicLevelMeter();
    this.micLevelTimer = window.setInterval(() => {
      const room = this.room;
      if (!room) {
        this.opts.onMicLevel?.(0);
        return;
      }
      // LiveKit exposes smoothed audio levels 0..1 on participants.
      const level = room.localParticipant.audioLevel ?? 0;
      this.opts.onMicLevel?.(Math.min(1, level * 1.8));
    }, 80);
  }

  private stopMicLevelMeter() {
    if (this.micLevelTimer != null) {
      window.clearInterval(this.micLevelTimer);
      this.micLevelTimer = null;
    }
  }
}

export async function fetchLiveKitToken(roomName: string): Promise<{
  token: string;
  url: string;
  roomName: string;
}> {
  const res = await fetch("/api/livekit/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomName }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    url?: string;
    roomName?: string;
    error?: string;
  };
  if (!res.ok || !data.token || !data.url) {
    throw new Error(data.error || "Could not get LiveKit token.");
  }
  return {
    token: data.token,
    url: data.url,
    roomName: data.roomName || roomName,
  };
}
