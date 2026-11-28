"use client";

import type {
  LocalTrack,
  Participant,
  RemoteParticipant,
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
  private TrackSource: {
    Camera: string;
    Microphone: string;
    ScreenShare: string;
  } | null = null;
  private RemoteParticipantCtor: (new (...args: never[]) => RemoteParticipant) | null =
    null;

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
    this.TrackSource = lk.Track.Source as unknown as {
      Camera: string;
      Microphone: string;
      ScreenShare: string;
    };
    this.RemoteParticipantCtor = lk.RemoteParticipant;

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
    } catch (error) {
      console.warn("[livekit] connect failed", error);
      this.opts.onError?.(
        error instanceof Error ? error.message : "Failed to connect to voice.",
      );
      await this.disconnect({ silent: true });
      throw error;
    }

    // Mic is best-effort — stay in the room listen-only if permission is denied.
    try {
      if (!this.muted) {
        await room.localParticipant.setMicrophoneEnabled(true);
      }
    } catch (error) {
      console.warn("[livekit] mic enable failed", error);
      this.opts.onError?.(
        error instanceof Error
          ? error.message
          : "Mic unavailable — you can still listen.",
      );
    }

    this.startMicLevelMeter();
    this.opts.onConnected?.();
    this.syncAllRemoteParticipants();

    // Autoplay may already be blocked before remote tracks arrive.
    if (!room.canPlaybackAudio) {
      this.setAudioPlaybackBlocked(true);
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
        room.removeAllListeners();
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

  /**
   * Mute keeps the mic published (silence) so unmute is instant and remotes
   * don't churn subscribe/unsubscribe. Falls back to enable/disable if needed.
   */
  setMuted(muted: boolean) {
    this.muted = muted;
    const room = this.room;
    if (!room || !this.TrackSource) return;
    void (async () => {
      try {
        const pub = room.localParticipant.getTrackPublication(
          this.TrackSource!.Microphone as never,
        );
        if (pub?.track) {
          if (muted) await pub.mute();
          else await pub.unmute();
          return;
        }
        if (!muted) {
          await room.localParticipant.setMicrophoneEnabled(true);
        }
      } catch (error) {
        console.warn("[livekit] setMuted failed", error);
        this.opts.onError?.(
          error instanceof Error
            ? error.message
            : "Could not update microphone.",
        );
      }
    })();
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
    for (const peerId of this.knownPeers) {
      this.publishPeerMedia(peerId);
    }
  }

  async setInputDeviceId(deviceId: string) {
    const room = this.room;
    if (!room || !deviceId) return;
    try {
      await room.switchActiveDevice("audioinput", deviceId);
      // Re-assert mute state after device switch.
      this.setMuted(this.muted);
    } catch (error) {
      console.warn("[livekit] switch mic failed", error);
      this.opts.onError?.(
        error instanceof Error
          ? error.message
          : "Could not switch microphone.",
      );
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
      await room.localParticipant.setScreenShareEnabled(enabled, {
        audio: false,
      });
      const stream = this.localStreamForSource("screen");
      this.opts.onLocalStreams?.({
        camera: this.localStreamForSource("camera"),
        screen: stream,
      });
      return stream;
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      const message = error instanceof Error ? error.message : "";
      // Picker cancel / permission deny — keep the call alive.
      if (
        name === "NotAllowedError" ||
        name === "AbortError" ||
        /cancel|denied|permission/i.test(message)
      ) {
        return null;
      }
      console.warn("[livekit] screen share failed", error);
      this.opts.onError?.(
        error instanceof Error ? error.message : "Screen share failed.",
      );
      return null;
    }
  }

  unlockRemoteAudio() {
    const room = this.room;
    if (room) {
      void room.startAudio().then(
        () => this.setAudioPlaybackBlocked(false),
        () => this.setAudioPlaybackBlocked(true),
      );
    }
    for (const el of this.audioEls.values()) {
      if (!el.srcObject) continue;
      void el.play().then(
        () => this.setAudioPlaybackBlocked(false),
        () => undefined,
      );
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
    room.on(lk.RoomEvent.TrackMuted, (_publication, participant) => {
      if (this.isRemote(participant)) {
        this.publishPeerMedia(participant.identity);
      }
    });
    room.on(lk.RoomEvent.TrackUnmuted, (_publication, participant) => {
      if (this.isRemote(participant)) {
        this.publishPeerMedia(participant.identity);
      }
    });
    room.on(lk.RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
      const ids = speakers.map((s) => s.identity);
      this.opts.onActiveSpeakers?.(ids);
      // Always clear/set for every known peer so outlines never stick.
      for (const peerId of this.knownPeers) {
        this.opts.onSpeaking?.(peerId, ids.includes(peerId));
      }
      if (this.localIdentity) {
        const localSpeaking =
          !this.muted && ids.includes(this.localIdentity);
        this.opts.onSpeaking?.(this.localIdentity, localSpeaking);
      }
    });
    room.on(lk.RoomEvent.Disconnected, () => {
      this.opts.onDisconnected?.();
    });
    room.on(lk.RoomEvent.Reconnected, () => {
      this.syncAllRemoteParticipants();
      this.applyRemoteAudio();
    });
    room.on(lk.RoomEvent.MediaDevicesError, (error: Error) => {
      this.opts.onError?.(error.message || "Media device error.");
    });
    room.on(lk.RoomEvent.AudioPlaybackStatusChanged, () => {
      this.setAudioPlaybackBlocked(!room.canPlaybackAudio);
    });
    room.on(lk.RoomEvent.LocalTrackPublished, () => {
      this.emitLocalStreams();
    });
    room.on(lk.RoomEvent.LocalTrackUnpublished, () => {
      this.emitLocalStreams();
    });
  }

  private isRemote(participant: Participant): boolean {
    if (this.RemoteParticipantCtor) {
      return participant instanceof this.RemoteParticipantCtor;
    }
    return participant.identity !== this.localIdentity;
  }

  private emitLocalStreams() {
    this.opts.onLocalStreams?.({
      camera: this.localStreamForSource("camera"),
      screen: this.localStreamForSource("screen"),
    });
  }

  private syncAllRemoteParticipants() {
    const room = this.room;
    if (!room) return;
    for (const [, participant] of room.remoteParticipants) {
      this.notePeerJoined(participant.identity);
      for (const [, publication] of participant.trackPublications) {
        if (publication.isSubscribed && publication.track) {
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
    if (track.kind === "audio") {
      this.attachRemoteAudio(peerId, track);
      return;
    }
    if (track.kind === "video") {
      this.publishPeerMedia(peerId);
    }
  }

  private handleTrackUnsubscribed(
    track: RemoteTrack,
    _publication: RemoteTrackPublication | TrackPublication,
    participant: Participant,
  ) {
    const peerId = participant.identity;
    if (track.kind === "audio") {
      const el = this.audioEls.get(peerId);
      if (el) {
        try {
          track.detach(el);
          el.pause();
          el.srcObject = null;
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (track.kind === "video") {
      this.publishPeerMedia(peerId);
    }
  }

  private attachRemoteAudio(peerId: string, track: RemoteTrack) {
    if (this.blockedPeerIds.has(peerId)) return;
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
      () => {
        if (this.room?.canPlaybackAudio !== false) {
          this.setAudioPlaybackBlocked(false);
        }
      },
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
      if (!track || track.kind !== "video") continue;
      // Muted camera/screen should not show a black tile.
      if (pub.isMuted) continue;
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
      if (pub.isMuted) continue;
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
  }

  private startMicLevelMeter() {
    this.stopMicLevelMeter();
    this.micLevelTimer = window.setInterval(() => {
      const room = this.room;
      if (!room || this.muted) {
        this.opts.onMicLevel?.(0);
        return;
      }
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
