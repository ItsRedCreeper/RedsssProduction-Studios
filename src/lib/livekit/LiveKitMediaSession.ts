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
import {
  cameraPreset,
  DEFAULT_CAMERA_QUALITY,
  DEFAULT_SCREEN_QUALITY,
  screenPreset,
  type CameraQualityId,
  type ScreenQualityId,
} from "@/lib/livekit/mediaQualityPrefs";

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
 * Speaking outline sensitivity (client RMS via AnalyserNode).
 * Old: LiveKit ActiveSpeakers membership only (server-side; ~0.2 relative).
 * New: ON 0.035 / OFF 0.018 with 350ms hold — triggers on quiet/normal speech,
 * clears after silence, ignores muted local mic.
 */
export const SPEAKING_ON_THRESHOLD = 0.035;
export const SPEAKING_OFF_THRESHOLD = 0.018;
export const SPEAKING_HOLD_MS = 350;

export type CameraPublishOptions = {
  quality?: CameraQualityId;
};

export type ScreenSharePublishOptions = {
  quality?: ScreenQualityId;
};

type LevelProbe = {
  ctx: AudioContext;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Uint8Array;
  trackId: string;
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
  private speakingState = new Map<string, boolean>();
  private speakingLastLoudAt = new Map<string, number>();
  private localProbe: LevelProbe | null = null;
  private remoteProbes = new Map<string, LevelProbe>();
  private TrackSource: {
    Camera: string;
    Microphone: string;
    ScreenShare: string;
    ScreenShareAudio: string;
  } | null = null;
  private RemoteParticipantCtor: (new (...args: never[]) => RemoteParticipant) | null =
    null;
  private cameraQuality: CameraQualityId = DEFAULT_CAMERA_QUALITY;
  private screenQuality: ScreenQualityId = DEFAULT_SCREEN_QUALITY;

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
      ScreenShareAudio: string;
    };
    this.RemoteParticipantCtor = lk.RemoteParticipant;

    const cam = cameraPreset(this.cameraQuality);
    const screen = screenPreset(this.screenQuality);
    const room = new lk.Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      videoCaptureDefaults: {
        resolution: cam.resolution,
      },
      publishDefaults: {
        videoEncoding: cam.encoding,
        screenShareEncoding: screen.encoding,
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
    this.clearAllSpeaking();
    this.disposeProbe(this.localProbe);
    this.localProbe = null;
    for (const probe of this.remoteProbes.values()) {
      this.disposeProbe(probe);
    }
    this.remoteProbes.clear();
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
    if (muted && this.localIdentity) {
      this.setSpeaking(this.localIdentity, false);
      this.opts.onMicLevel?.(0);
    }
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
          this.ensureLocalMicProbe();
          return;
        }
        if (!muted) {
          await room.localParticipant.setMicrophoneEnabled(true);
          this.ensureLocalMicProbe();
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

  setMediaQualityPrefs(prefs: {
    cameraQuality?: CameraQualityId;
    screenQuality?: ScreenQualityId;
  }) {
    if (prefs.cameraQuality) this.cameraQuality = prefs.cameraQuality;
    if (prefs.screenQuality) this.screenQuality = prefs.screenQuality;
  }

  async setCameraEnabled(
    enabled: boolean,
    options?: CameraPublishOptions,
  ): Promise<MediaStream | null> {
    const room = this.room;
    if (!room) return null;
    if (options?.quality) this.cameraQuality = options.quality;
    const preset = cameraPreset(this.cameraQuality);
    try {
      if (room.options.publishDefaults) {
        room.options.publishDefaults.videoEncoding = preset.encoding;
      }
      if (room.options.videoCaptureDefaults) {
        room.options.videoCaptureDefaults.resolution = preset.resolution;
      }
      await room.localParticipant.setCameraEnabled(
        enabled,
        enabled
          ? {
              resolution: preset.resolution,
            }
          : undefined,
        enabled
          ? {
              videoEncoding: preset.encoding,
            }
          : undefined,
      );
      const stream = this.localStreamForSource("camera");
      this.opts.onLocalStreams?.({
        camera: stream,
        screen: this.localStreamForSource("screen"),
      });
      return stream;
    } catch (error) {
      console.warn("[livekit] camera failed", error);
      const message =
        error instanceof Error ? error.message : "Camera failed.";
      if (
        this.cameraQuality === "1080p30" &&
        /constraint|overconstrained|notreadable|could not start/i.test(message)
      ) {
        this.opts.onError?.(
          "Camera couldn't use 1080p — try 720p 30 or another device.",
        );
      } else {
        this.opts.onError?.(message);
      }
      return null;
    }
  }

  /**
   * Apply a new camera quality. Restarts the camera track if already on.
   */
  async applyCameraQuality(quality: CameraQualityId): Promise<MediaStream | null> {
    this.cameraQuality = quality;
    const room = this.room;
    if (!room || !this.TrackSource) return this.localStreamForSource("camera");
    const pub = room.localParticipant.getTrackPublication(
      this.TrackSource.Camera as never,
    );
    if (!pub?.track) return null;
    const preset = cameraPreset(quality);
    try {
      if (room.options.publishDefaults) {
        room.options.publishDefaults.videoEncoding = preset.encoding;
      }
      const track = pub.track as LocalTrack & {
        restartTrack?: (opts?: { resolution?: typeof preset.resolution }) => Promise<void>;
      };
      if (typeof track.restartTrack === "function") {
        await track.restartTrack({ resolution: preset.resolution });
      } else {
        await this.setCameraEnabled(false);
        return this.setCameraEnabled(true, { quality });
      }
      this.emitLocalStreams();
      return this.localStreamForSource("camera");
    } catch (error) {
      console.warn("[livekit] camera quality change failed", error);
      // Fall back to stop/start.
      try {
        await this.setCameraEnabled(false);
        const stream = await this.setCameraEnabled(true, { quality });
        if (!stream) {
          this.opts.onError?.(
            "Couldn't apply camera quality. Try turning the camera off and on.",
          );
        }
        return stream;
      } catch {
        this.opts.onError?.(
          "Couldn't apply camera quality. Try turning the camera off and on.",
        );
        return null;
      }
    }
  }

  async setScreenShareEnabled(
    enabled: boolean,
    options?: ScreenSharePublishOptions,
  ): Promise<MediaStream | null> {
    const room = this.room;
    if (!room) return null;
    if (options?.quality) this.screenQuality = options.quality;
    const preset = screenPreset(this.screenQuality);

    if (!enabled) {
      try {
        await room.localParticipant.setScreenShareEnabled(false);
      } catch (error) {
        console.warn("[livekit] stop screen share failed", error);
      }
      this.emitLocalStreams();
      return null;
    }

    if (room.options.publishDefaults) {
      room.options.publishDefaults.screenShareEncoding = preset.encoding;
    }

    // Stop any existing share before starting a new one.
    if (this.localStreamForSource("screen")) {
      try {
        await room.localParticipant.setScreenShareEnabled(false);
      } catch {
        /* ignore */
      }
    }

    // Publish video first, then audio separately. LiveKit's combined
    // setScreenShareEnabled tears down *both* tracks if audio publish fails,
    // which looks like the share "crashing" right after picking with audio on.
    try {
      const tracks = await this.createScreenTracksWithAudioFallback(preset);
      if (!tracks || tracks.length === 0) {
        this.emitLocalStreams();
        return this.localStreamForSource("screen");
      }

      // Video before audio so a failed audio publish cannot abort video.
      const ordered = [...tracks].sort((a, b) => {
        const aAudio = String(a.source).includes("audio") ? 1 : 0;
        const bAudio = String(b.source).includes("audio") ? 1 : 0;
        return aAudio - bAudio;
      });

      const publishOpts = {
        screenShareEncoding: preset.encoding,
      };
      let publishedVideo = false;
      for (const track of ordered) {
        const source = String(track.source);
        const isAudio =
          source === this.TrackSource?.ScreenShareAudio ||
          source === "screen_share_audio";
        try {
          await room.localParticipant.publishTrack(track, publishOpts);
          if (!isAudio) publishedVideo = true;
        } catch (error) {
          console.warn("[livekit] screen track publish failed", source, error);
          try {
            track.stop();
          } catch {
            /* ignore */
          }
          if (isAudio) {
            this.opts.onError?.(
              "Couldn't share screen audio — sharing video only.",
            );
          } else {
            for (const other of ordered) {
              try {
                other.stop();
                await room.localParticipant.unpublishTrack(other);
              } catch {
                /* ignore */
              }
            }
            throw error;
          }
        }
      }

      this.emitLocalStreams();
      const stream = this.localStreamForSource("screen");
      if (!stream && !publishedVideo) {
        this.opts.onError?.("Screen share failed to start.");
        return null;
      }
      return stream;
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      const message = error instanceof Error ? error.message : "";
      if (
        name === "NotAllowedError" ||
        name === "AbortError" ||
        /cancel|denied|permission/i.test(message)
      ) {
        return null;
      }
      console.warn("[livekit] screen share failed", error);
      if (
        this.screenQuality === "4k60" &&
        /constraint|overconstrained|notreadable|could not start/i.test(message)
      ) {
        this.opts.onError?.(
          "Couldn't start 4K 60 — try 1080p 30 or a different display.",
        );
      } else {
        this.opts.onError?.(
          error instanceof Error ? error.message : "Screen share failed.",
        );
      }
      this.emitLocalStreams();
      return null;
    }
  }

  /**
   * Ask the browser for screen (+ optional audio in the picker). Soft capture
   * constraints avoid Chrome ending the share immediately when audio is on.
   */
  private async createScreenTracksWithAudioFallback(preset: {
    resolution: { width: number; height: number; frameRate?: number };
  }): Promise<LocalTrack[] | null> {
    const room = this.room;
    if (!room) return null;
    const participant = room.localParticipant as typeof room.localParticipant & {
      createScreenTracks?: (opts?: {
        audio?: boolean | Record<string, unknown>;
        resolution?: { width: number; height: number; frameRate?: number };
        contentHint?: "detail" | "text" | "motion";
      }) => Promise<LocalTrack[]>;
    };
    if (typeof participant.createScreenTracks !== "function") {
      await room.localParticipant.setScreenShareEnabled(true, {
        audio: true,
        resolution: preset.resolution,
        contentHint: "detail",
      });
      return [];
    }

    const capture = {
      // Boolean true → Chrome/Edge show “Share tab audio” / system audio.
      // Do not pass mic AEC/NS constraints; those break display-media audio.
      audio: true as boolean | Record<string, unknown>,
      // Soft capture fps; publish encoding still targets the chosen preset.
      resolution: {
        width: preset.resolution.width,
        height: preset.resolution.height,
        frameRate: Math.min(30, preset.resolution.frameRate ?? 30),
      },
      contentHint: "detail" as const,
    };

    try {
      return await participant.createScreenTracks(capture);
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      const message = error instanceof Error ? error.message : "";
      if (
        name === "NotAllowedError" ||
        name === "AbortError" ||
        /cancel|denied|permission/i.test(message)
      ) {
        throw error;
      }
      console.warn(
        "[livekit] screen+audio capture failed, retrying video-only",
        error,
      );
      try {
        const tracks = await participant.createScreenTracks({
          audio: false,
          resolution: capture.resolution,
          contentHint: "detail",
        });
        this.opts.onError?.(
          "This display couldn't include audio — sharing video only.",
        );
        return tracks;
      } catch (retryError) {
        throw retryError;
      }
    }
  }

  /**
   * Restart screen share with a new quality while staying in the call.
   * The browser may ask the user to pick a screen again (audio option is in that picker).
   */
  async applyScreenShareSettings(options: ScreenSharePublishOptions): Promise<MediaStream | null> {
    if (options.quality) this.screenQuality = options.quality;
    const room = this.room;
    if (!room || !this.TrackSource) return null;
    const pub = room.localParticipant.getTrackPublication(
      this.TrackSource.ScreenShare as never,
    );
    if (!pub?.track) return null;
    await this.setScreenShareEnabled(false);
    const stream = await this.setScreenShareEnabled(true, {
      quality: this.screenQuality,
    });
    if (!stream) {
      this.opts.onError?.(
        "Screen share stopped — start sharing again to use the new settings.",
      );
    }
    return stream;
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
      // Kept for optional consumers; outline uses client RMS (more sensitive).
      this.opts.onActiveSpeakers?.(speakers.map((s) => s.identity));
    });
    room.on(lk.RoomEvent.Disconnected, () => {
      this.opts.onDisconnected?.();
    });
    room.on(lk.RoomEvent.Reconnected, () => {
      this.syncAllRemoteParticipants();
      this.applyRemoteAudio();
      this.ensureLocalMicProbe();
    });
    room.on(lk.RoomEvent.MediaDevicesError, (error: Error) => {
      this.opts.onError?.(error.message || "Media device error.");
    });
    room.on(lk.RoomEvent.AudioPlaybackStatusChanged, () => {
      this.setAudioPlaybackBlocked(!room.canPlaybackAudio);
    });
    room.on(lk.RoomEvent.LocalTrackPublished, () => {
      this.emitLocalStreams();
      this.ensureLocalMicProbe();
    });
    room.on(lk.RoomEvent.LocalTrackUnpublished, () => {
      this.emitLocalStreams();
      this.ensureLocalMicProbe();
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
    this.removePeerAudioElements(peerId);
    this.disposeRemoteProbe(peerId);
    this.setSpeaking(peerId, false);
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
      const source = String(publication.source);
      const isScreenAudio =
        source === this.TrackSource?.ScreenShareAudio ||
        source === "screen_share_audio";
      this.attachRemoteAudio(peerId, track, isScreenAudio ? "screen" : "mic");
      return;
    }
    if (track.kind === "video") {
      this.publishPeerMedia(peerId);
    }
  }

  private handleTrackUnsubscribed(
    track: RemoteTrack,
    publication: RemoteTrackPublication | TrackPublication,
    participant: Participant,
  ) {
    const peerId = participant.identity;
    if (track.kind === "audio") {
      const source = String(publication.source);
      const isScreenAudio =
        source === this.TrackSource?.ScreenShareAudio ||
        source === "screen_share_audio";
      const key = this.audioKey(peerId, isScreenAudio ? "screen" : "mic");
      const el = this.audioEls.get(key);
      if (el) {
        try {
          track.detach(el);
          el.pause();
          el.srcObject = null;
          el.remove();
        } catch {
          /* ignore */
        }
        this.audioEls.delete(key);
      }
      if (!isScreenAudio) {
        this.disposeRemoteProbe(peerId);
        this.setSpeaking(peerId, false);
      }
      return;
    }
    if (track.kind === "video") {
      this.publishPeerMedia(peerId);
    }
  }

  private audioKey(peerId: string, kind: "mic" | "screen") {
    return `${peerId}:${kind}`;
  }

  private removePeerAudioElements(peerId: string) {
    for (const kind of ["mic", "screen"] as const) {
      const key = this.audioKey(peerId, kind);
      const el = this.audioEls.get(key);
      if (!el) continue;
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        /* ignore */
      }
      this.audioEls.delete(key);
    }
  }

  private attachRemoteAudio(
    peerId: string,
    track: RemoteTrack,
    kind: "mic" | "screen",
  ) {
    if (this.blockedPeerIds.has(peerId)) return;
    const key = this.audioKey(peerId, kind);
    let el = this.audioEls.get(key);
    if (!el) {
      el = document.createElement("audio");
      el.autoplay = true;
      el.setAttribute("playsinline", "true");
      el.dataset.peerId = peerId;
      el.dataset.audioKind = kind;
      document.body.appendChild(el);
      this.audioEls.set(key, el);
    }
    track.attach(el);
    this.applyRemoteAudio();
    // Speaking outlines use mic only — screen-share audio must not light them up.
    if (kind === "mic") {
      this.ensureRemoteProbe(peerId, track);
    }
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
    for (const [key, el] of this.audioEls) {
      const peerId = key.slice(0, key.lastIndexOf(":"));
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
    this.ensureLocalMicProbe();
    this.micLevelTimer = window.setInterval(() => {
      this.tickLevels();
    }, 80);
  }

  private stopMicLevelMeter() {
    if (this.micLevelTimer != null) {
      window.clearInterval(this.micLevelTimer);
      this.micLevelTimer = null;
    }
  }

  private tickLevels() {
    const now = performance.now();
    this.ensureLocalMicProbe();

    if (!this.localIdentity || this.muted) {
      this.opts.onMicLevel?.(0);
      if (this.localIdentity) this.applySpeakingFromLevel(this.localIdentity, 0, now);
    } else {
      const level = this.readProbeLevel(this.localProbe);
      this.opts.onMicLevel?.(Math.min(1, level * 2.4));
      this.applySpeakingFromLevel(this.localIdentity, level, now);
    }

    for (const peerId of this.knownPeers) {
      if (this.blockedPeerIds.has(peerId)) {
        this.applySpeakingFromLevel(peerId, 0, now);
        continue;
      }
      const probe = this.remoteProbes.get(peerId);
      const level = this.readProbeLevel(probe ?? null);
      this.applySpeakingFromLevel(peerId, level, now);
    }
  }

  private applySpeakingFromLevel(userId: string, level: number, now: number) {
    const was = this.speakingState.get(userId) ?? false;
    let next = was;
    if (level >= SPEAKING_ON_THRESHOLD) {
      this.speakingLastLoudAt.set(userId, now);
      next = true;
    } else if (level <= SPEAKING_OFF_THRESHOLD) {
      const last = this.speakingLastLoudAt.get(userId) ?? 0;
      if (now - last >= SPEAKING_HOLD_MS) next = false;
    }
    // Mid-band (between off and on) keeps current state until hold expires.
    if (level > SPEAKING_OFF_THRESHOLD && level < SPEAKING_ON_THRESHOLD && was) {
      const last = this.speakingLastLoudAt.get(userId) ?? 0;
      if (now - last >= SPEAKING_HOLD_MS) next = false;
    }
    this.setSpeaking(userId, next);
  }

  private setSpeaking(userId: string, speaking: boolean) {
    const prev = this.speakingState.get(userId) ?? false;
    if (prev === speaking) return;
    this.speakingState.set(userId, speaking);
    this.opts.onSpeaking?.(userId, speaking);
  }

  private clearAllSpeaking() {
    for (const [userId, speaking] of this.speakingState) {
      if (speaking) this.opts.onSpeaking?.(userId, false);
    }
    this.speakingState.clear();
    this.speakingLastLoudAt.clear();
  }

  private ensureLocalMicProbe() {
    const room = this.room;
    if (!room || !this.TrackSource) {
      this.disposeProbe(this.localProbe);
      this.localProbe = null;
      return;
    }
    const pub = room.localParticipant.getTrackPublication(
      this.TrackSource.Microphone as never,
    );
    const track = pub?.track as LocalTrack | undefined;
    const mst = track?.mediaStreamTrack;
    if (!mst || mst.readyState !== "live" || pub?.isMuted) {
      this.disposeProbe(this.localProbe);
      this.localProbe = null;
      return;
    }
    if (this.localProbe?.trackId === mst.id) return;
    this.disposeProbe(this.localProbe);
    this.localProbe = this.createProbe(mst);
  }

  private ensureRemoteProbe(peerId: string, track: RemoteTrack) {
    const mst = track.mediaStreamTrack;
    if (!mst || mst.readyState === "ended") {
      this.disposeRemoteProbe(peerId);
      return;
    }
    const existing = this.remoteProbes.get(peerId);
    if (existing?.trackId === mst.id) return;
    this.disposeRemoteProbe(peerId);
    const probe = this.createProbe(mst);
    if (probe) this.remoteProbes.set(peerId, probe);
  }

  private disposeRemoteProbe(peerId: string) {
    const probe = this.remoteProbes.get(peerId);
    if (!probe) return;
    this.disposeProbe(probe);
    this.remoteProbes.delete(peerId);
  }

  private createProbe(track: MediaStreamTrack): LevelProbe | null {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      void ctx.resume().catch(() => undefined);
      const source = ctx.createMediaStreamSource(new MediaStream([track]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.35;
      source.connect(analyser);
      return {
        ctx,
        source,
        analyser,
        data: new Uint8Array(analyser.fftSize),
        trackId: track.id,
      };
    } catch {
      return null;
    }
  }

  private disposeProbe(probe: LevelProbe | null) {
    if (!probe) return;
    try {
      probe.source.disconnect();
      probe.analyser.disconnect();
      void probe.ctx.close();
    } catch {
      /* ignore */
    }
  }

  private readProbeLevel(probe: LevelProbe | null): number {
    if (!probe) return 0;
    try {
      if (probe.ctx.state === "suspended") {
        void probe.ctx.resume().catch(() => undefined);
      }
      // DOM typings require ArrayBuffer-backed views in newer TS.
      const buffer = probe.data.buffer as ArrayBuffer;
      const view = new Uint8Array(buffer, probe.data.byteOffset, probe.data.byteLength);
      probe.analyser.getByteTimeDomainData(view);
      let sum = 0;
      for (let i = 0; i < view.length; i++) {
        const v = (view[i]! - 128) / 128;
        sum += v * v;
      }
      return Math.sqrt(sum / view.length);
    } catch {
      return 0;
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
