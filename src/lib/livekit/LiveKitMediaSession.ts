"use client";

import type {
  AudioProcessorOptions,
  LocalAudioTrack,
  LocalTrack,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
  Track,
  TrackProcessor,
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
  onLocalMicLost?: () => void;
  onAudioPlaybackBlocked?: (blocked: boolean) => void;
  onError?: (message: string) => void;
  onConnected?: () => void;
  onDisconnected?: (info?: { duplicateIdentity?: boolean }) => void;
  onReconnected?: () => void;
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

function describeMediaTrack(track: MediaStreamTrack) {
  const settings = (() => {
    try {
      return track.getSettings();
    } catch {
      return {};
    }
  })();
  return {
    id: track.id,
    kind: track.kind,
    label: track.label,
    readyState: track.readyState,
    muted: track.muted,
    enabled: track.enabled,
    settings,
  };
}

type MediaDevicesWithGuard = MediaDevices & {
  __rpsGdmGuarded?: boolean;
};

/**
 * Global guard: a second getDisplayMedia while Chromium's picker is open
 * aborts the first and shows another picker (share never starts). Block it
 * for every caller — including LiveKit createScreenTracks if it ever runs.
 */
function installDisplayMediaSingleFlightGuard() {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return;
  const md = navigator.mediaDevices as MediaDevicesWithGuard;
  if (md.__rpsGdmGuarded) return;
  const original = md.getDisplayMedia.bind(md);
  let inFlight = false;
  md.getDisplayMedia = (async (constraints?: MediaStreamConstraints) => {
    const constraintsJson = JSON.stringify(constraints ?? null);
    console.info(
      `[screenshare] getDisplayMedia invoked constraints=${constraintsJson} inFlight=${inFlight}`,
    );
    if (inFlight) {
      console.warn(
        "[screenshare] blocked concurrent getDisplayMedia (would open picker #2)",
      );
      throw new DOMException(
        "Screen share already in progress",
        "InvalidStateError",
      );
    }
    inFlight = true;
    try {
      const stream = await original(constraints as never);
      console.info(
        `[screenshare] native getDisplayMedia resolved videoTracks=${stream.getVideoTracks().length} audioTracks=${stream.getAudioTracks().length}`,
      );
      return stream;
    } catch (error) {
      const name = error instanceof Error ? error.name : String(typeof error);
      const message =
        error instanceof Error ? error.message : String(error);
      console.warn(
        `[screenshare] native getDisplayMedia threw name=${name} message=${message} constraints=${constraintsJson}`,
      );
      throw error;
    } finally {
      inFlight = false;
    }
  }) as MediaDevices["getDisplayMedia"];
  md.__rpsGdmGuarded = true;
}

/** Soft-cancel only — user dismissed the picker. System denials stay errors. */
function isUserPickerCancel(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "NotAllowedError") return false;
  // Firefox cancel uses the generic "user agent or the platform" text.
  // Only an explicit OS/system denial should surface as an error.
  return !/denied by system/i.test(error.message);
}

function isSafariBrowser() {
  if (typeof navigator === "undefined") return false;
  return /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
}

function isSafari17Browser() {
  return isSafariBrowser() && /Version\/17\./.test(navigator.userAgent);
}

function screenCaptureConstraints(
  resolution: { width: number; height: number; frameRate?: number },
): MediaStreamConstraints {
  // Safari 17 getDisplayMedia rejects some resolution constraints.
  if (isSafari17Browser()) return { video: true, audio: false };
  const frameRate = resolution.frameRate ?? 30;
  if (isSafariBrowser()) {
    return {
      audio: false,
      video: {
        width: { max: resolution.width },
        height: { max: resolution.height },
        frameRate,
      },
    };
  }
  return {
    audio: false,
    video: {
      width: { ideal: resolution.width },
      height: { ideal: resolution.height },
      frameRate,
    },
  };
}

class InputGainProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = "rps-input-gain";
  processedTrack?: MediaStreamTrack;
  private gainValue: number;
  private source: MediaStreamAudioSourceNode | null = null;
  private gain: GainNode | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;

  constructor(gainValue: number) {
    this.gainValue = gainValue;
  }

  setGain(value: number) {
    this.gainValue = value;
    if (this.gain) this.gain.gain.value = value;
  }

  async init(opts: AudioProcessorOptions) {
    this.source = opts.audioContext.createMediaStreamSource(
      new MediaStream([opts.track]),
    );
    this.gain = opts.audioContext.createGain();
    this.gain.gain.value = this.gainValue;
    this.dest = opts.audioContext.createMediaStreamDestination();
    this.source.connect(this.gain);
    this.gain.connect(this.dest);
    this.processedTrack = this.dest.stream.getAudioTracks()[0];
  }

  async restart(opts: AudioProcessorOptions) {
    await this.destroy();
    await this.init(opts);
  }

  async destroy() {
    try {
      this.source?.disconnect();
    } catch {
      /* ignore */
    }
    try {
      this.gain?.disconnect();
    } catch {
      /* ignore */
    }
    try {
      this.processedTrack?.stop();
    } catch {
      /* ignore */
    }
    this.source = null;
    this.gain = null;
    this.dest = null;
    this.processedTrack = undefined;
  }
}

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
  private publishLocked = false;
  private deafened = false;
  private outputVolume = 1;
  private inputVolume = 1;
  private inputGainProcessor: InputGainProcessor | null = null;
  private outputDeviceId = "";
  private blockedPeerIds = new Set<string>();
  private failClosedRemoteMute = false;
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
  } | null = null;
  private RemoteParticipantCtor: (new (...args: never[]) => RemoteParticipant) | null =
    null;
  private cameraQuality: CameraQualityId = DEFAULT_CAMERA_QUALITY;
  private screenQuality: ScreenQualityId = DEFAULT_SCREEN_QUALITY;
  /** Keeps the getDisplayMedia MediaStream referenced so Chrome won't drop sibling tracks. */
  private screenDisplayStream: MediaStream | null = null;
  /** Prevents a second getDisplayMedia while the Chromium picker is already open. */
  private screenShareStarting = false;
  private screenShareGen = 0;

  constructor(opts: LiveKitMediaSessionOptions = {}) {
    this.opts = opts;
  }

  get connected() {
    return !!this.room && this.room.state === "connected";
  }

  peerIds() {
    return [...this.knownPeers];
  }

  /** Reliable peer speaking outlines when mic RMS / Supabase broadcast is quiet. */
  publishSpeaking(speaking: boolean) {
    const room = this.room;
    if (!room || room.state !== "connected") return;
    const localPerms = room.localParticipant.permissions;
    if (
      localPerms &&
      (localPerms.canPublish === false || localPerms.canPublishData === false)
    ) {
      return;
    }
    try {
      const data = new TextEncoder().encode(
        JSON.stringify({ t: "spk", s: speaking }),
      );
      void room.localParticipant.publishData(data, { reliable: true });
    } catch {
      /* room may be tearing down */
    }
  }

  async connect(args: { url: string; token: string; identity: string }) {
    if (this.closed) return;
    await this.disconnect({ silent: true });
    if (this.closed) return;
    this.localIdentity = args.identity;
    installDisplayMediaSingleFlightGuard();

    const lk = await import("livekit-client");
    if (this.closed) return;
    this.TrackSource = lk.Track.Source as unknown as {
      Camera: string;
      Microphone: string;
      ScreenShare: string;
    };
    this.RemoteParticipantCtor = lk.RemoteParticipant;

    const cam = cameraPreset(this.cameraQuality);
    const screen = screenPreset(this.screenQuality);
    // adaptiveStream requires RemoteVideoTrack.attach(el). Our UI feeds
    // MediaStreamTrack into <video srcObject>, so adaptiveStream would mark
    // remote camera/screen as not visible and the SFU would stop sending —
    // watchers see a blank tile.
    const room = new lk.Room({
      adaptiveStream: false,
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

    if (this.closed || this.room !== room) {
      await this.disconnect({ silent: true });
      return;
    }

    // Mic is best-effort — stay in the room listen-only if permission is denied.
    try {
      if (!this.muted && !this.publishLocked && this.canPublishNow()) {
        await room.localParticipant.setMicrophoneEnabled(true);
        if (this.closed || this.room !== room) {
          try {
            await room.localParticipant.setMicrophoneEnabled(false);
          } catch {
            /* ignore */
          }
          await this.disconnect({ silent: true });
          return;
        }
        // Re-check in case setMuted(true) ran while getUserMedia was pending.
        if (this.muted && this.TrackSource) {
          const pub = room.localParticipant.getTrackPublication(
            this.TrackSource.Microphone as never,
          );
          if (pub?.track) await pub.mute();
          else await room.localParticipant.setMicrophoneEnabled(false);
        } else {
          await this.ensureInputGain();
        }
      }
    } catch (error) {
      console.warn("[livekit] mic enable failed", error);
      const message = error instanceof Error ? error.message : "";
      if (!/insufficient permissions|failed to publish/i.test(message)) {
        this.opts.onError?.(
          message || "Mic unavailable — you can still listen.",
        );
      }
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
    this.inputGainProcessor = null;
    for (const probe of this.remoteProbes.values()) {
      this.disposeProbe(probe);
    }
    this.remoteProbes.clear();
    if (this.sharedProbeCtx) {
      const ctx = this.sharedProbeCtx;
      this.sharedProbeCtx = null;
      void ctx.close().catch(() => undefined);
    }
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
    this.screenShareGen += 1;
    this.clearScreenDisplayStream();
    this.opts.onLocalStreams?.({ camera: null, screen: null });
    if (!opts?.silent) this.opts.onDisconnected?.();
  }

  async dispose() {
    this.closed = true;
    this.screenShareGen += 1;
    await this.disconnect({ silent: true });
  }

  /**
   * Mute keeps the mic published (silence) so unmute is instant and remotes
   * don't churn subscribe/unsubscribe. Falls back to enable/disable if needed.
   */
  hasLiveMicrophone() {
    const room = this.room;
    if (!room || !this.TrackSource) return false;
    const pub = room.localParticipant.getTrackPublication(
      this.TrackSource.Microphone as never,
    );
    const track = pub?.track as LocalTrack | undefined;
    return !!track?.mediaStreamTrack && track.mediaStreamTrack.readyState === "live";
  }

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
          if (this.muted) await pub.mute();
          else await pub.unmute();
          await this.ensureInputGain();
          this.ensureLocalMicProbe();
          return;
        }
        if (this.muted) {
          await room.localParticipant.setMicrophoneEnabled(false);
          return;
        }
        if (this.publishLocked || !this.canPublishNow()) {
          await room.localParticipant.setMicrophoneEnabled(false);
          return;
        }
        await room.localParticipant.setMicrophoneEnabled(true);
        // Re-check in case setMuted(true) ran while setMicrophoneEnabled was pending.
        if (this.muted) {
          const created = room.localParticipant.getTrackPublication(
            this.TrackSource!.Microphone as never,
          );
          if (created?.track) await created.mute();
          else await room.localParticipant.setMicrophoneEnabled(false);
        } else {
          await this.ensureInputGain();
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

  setPublishLocked(locked: boolean) {
    this.publishLocked = locked;
  }

  canPublishNow() {
    const room = this.room;
    if (!room) return false;
    try {
      const perms = (
        room.localParticipant as unknown as {
          permissions?: { canPublish?: boolean };
        }
      ).permissions;
      return perms?.canPublish === true;
    } catch {
      return false;
    }
  }

  setOutputVolume(volume: number) {
    this.outputVolume = Math.min(1, Math.max(0, volume));
    this.applyRemoteAudio();
  }

  setInputVolume(volume: number) {
    this.inputVolume = Math.min(1, Math.max(0, volume));
    this.inputGainProcessor?.setGain(this.inputVolume);
    void this.ensureInputGain();
  }

  setOutputDeviceId(deviceId: string) {
    this.outputDeviceId = deviceId;
    this.applyRemoteAudio();
  }

  setFailClosedRemoteMute(on: boolean) {
    this.failClosedRemoteMute = on;
    this.setBlockedPeerIds(this.blockedPeerIds);
  }

  private peerHidden(peerId: string) {
    return this.failClosedRemoteMute || this.blockedPeerIds.has(peerId);
  }

  setBlockedPeerIds(ids: Iterable<string>) {
    this.blockedPeerIds = new Set(ids);
    this.applyRemoteAudio();
    for (const peerId of this.knownPeers) {
      this.publishPeerMedia(peerId);
      if (this.peerHidden(peerId)) {
        this.removePeerAudioElements(peerId);
        this.disposeRemoteProbe(peerId);
        this.setSpeaking(peerId, false);
      } else {
        this.ensureRemoteMicAttached(peerId);
      }
    }
  }

  async setInputDeviceId(deviceId: string) {
    const room = this.room;
    if (!room || !deviceId) return;
    try {
      await room.switchActiveDevice("audioinput", deviceId);
      // Re-assert mute state after device switch.
      this.setMuted(this.muted);
      await this.ensureInputGain();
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
    if (enabled && this.publishLocked) return null;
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
      if (this.closed || this.room !== room || (enabled && this.publishLocked)) {
        if (enabled) {
          try {
            await room.localParticipant.setCameraEnabled(false);
          } catch {
            /* ignore */
          }
        }
        return null;
      }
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
    if (this.publishLocked) return null;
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
      // restartTrack only replaces capture. Republish so bitrate/framerate match.
      await this.setCameraEnabled(false);
      if (this.publishLocked) return null;
      return this.setCameraEnabled(true, { quality });
    } catch (error) {
      console.warn("[livekit] camera quality change failed", error);
      // Fall back to stop/start.
      try {
        await this.setCameraEnabled(false);
        if (this.publishLocked) return null;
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
    console.info("[screenshare] setScreenShareEnabled entry", {
      enabled,
      quality: options?.quality ?? this.screenQuality,
      hasRoom: !!this.room,
      hasTrackSource: !!this.TrackSource,
      screenShareStarting: this.screenShareStarting,
    });

    const room = this.room;
    if (!room || !this.TrackSource) {
      console.info("[screenshare] early return: !room || !TrackSource", {
        hasRoom: !!room,
        hasTrackSource: !!this.TrackSource,
      });
      return null;
    }
    if (enabled && this.publishLocked) return null;
    if (options?.quality) this.screenQuality = options.quality;
    const preset = screenPreset(this.screenQuality);

    if (!enabled) {
      console.info("[screenshare] stopping share");
      const stopGen = ++this.screenShareGen;
      this.screenShareStarting = false;
      try {
        await room.localParticipant.setScreenShareEnabled(false);
      } catch (error) {
        console.warn("[screenshare] stop via LiveKit failed", error);
      }
      // A replacement share may have started while this stop was in flight.
      if (this.screenShareGen !== stopGen) return null;
      this.clearScreenDisplayStream();
      this.emitLocalStreams();
      return null;
    }

    if (this.screenShareStarting) {
      console.info(
        "[screenshare] early return: start already in flight (re-entry)",
      );
      return null;
    }
    this.screenShareStarting = true;
    const shareGen = ++this.screenShareGen;

    if (room.options.publishDefaults) {
      room.options.publishDefaults.screenShareEncoding = preset.encoding;
    }

    // Permissions snapshot — LiveKit publish throws if these are wrong.
    try {
      const perms = (
        room.localParticipant as unknown as {
          permissions?: {
            canPublish?: boolean;
            canPublishSources?: unknown[];
          };
        }
      ).permissions;
      console.info("[screenshare] localParticipant.permissions", perms ?? null);
    } catch (error) {
      console.warn("[screenshare] could not read permissions", error);
    }

    try {
      const display = await this.captureDisplayMedia();
      if (!display) {
        console.info(
          "[screenshare] early return: captureDisplayMedia returned null",
        );
        return null;
      }

      const { videoTrack, displayStream } = display;
      if (
        this.closed ||
        this.publishLocked ||
        this.screenShareGen !== shareGen ||
        this.room !== room
      ) {
        for (const t of displayStream.getTracks()) {
          try {
            t.stop();
          } catch {
            /* ignore */
          }
        }
        return null;
      }
      console.info("[screenshare] capture ok — about to publish", {
        video: describeMediaTrack(videoTrack),
      });

      if (this.localStreamForSource("screen")) {
        console.info("[screenshare] replacing existing screen publication");
        try {
          await room.localParticipant.setScreenShareEnabled(false);
        } catch (error) {
          console.warn("[screenshare] failed clearing prior share", error);
        }
      }
      this.clearScreenDisplayStream();

      try {
        videoTrack.contentHint = "detail";
      } catch {
        /* optional */
      }

      this.screenDisplayStream = displayStream;

      try {
        console.info("[screenshare] before publishTrack VIDEO", {
          source: this.TrackSource.ScreenShare,
          encoding: preset.encoding,
        });
        const videoPub = await room.localParticipant.publishTrack(videoTrack, {
          source: this.TrackSource.ScreenShare as never,
          name: "screen",
          stream: "screen",
          screenShareEncoding: preset.encoding,
          simulcast: false,
        });
        console.info("[screenshare] publishTrack VIDEO ok", {
          trackSid: videoPub?.trackSid,
          source: String(videoPub?.source),
          localStream: !!this.localStreamForSource("screen"),
          videoReadyState: videoTrack.readyState,
        });
      } catch (error) {
        console.warn("[screenshare] publishTrack VIDEO threw", {
          name: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message : String(error),
          error,
        });
        this.clearScreenDisplayStream();
        throw error;
      }

      if (this.closed || this.screenShareGen !== shareGen || this.room !== room) {
        try {
          await room.localParticipant.unpublishTrack(videoTrack, true);
        } catch {
          /* ignore */
        }
        this.clearScreenDisplayStream();
        return null;
      }

      videoTrack.addEventListener(
        "ended",
        () => {
          // A quality change stops the previous track after the replacement
          // share has started. Only the active generation may tear the share down.
          if (this.screenShareGen !== shareGen || this.closed) return;
          console.info("[screenshare] video track ended → stop share");
          void this.setScreenShareEnabled(false);
        },
        { once: true },
      );

      this.emitLocalStreams();
      const stream =
        this.localStreamForSource("screen") ??
        new MediaStream([videoTrack]);
      console.info("[screenshare] start SUCCESS", {
        streamTracks: stream.getTracks().length,
      });
      return stream;
    } catch (error) {
      this.clearScreenDisplayStream();
      const name = error instanceof Error ? error.name : "";
      const message = error instanceof Error ? error.message : String(error);
      if (isUserPickerCancel(error)) {
        console.info("[screenshare] early return: user cancelled picker", {
          name,
          message,
        });
        return null;
      }
      console.warn(
        `[screenshare] FAILED (not a cancel) name=${name} message=${message}`,
      );
      if (
        this.screenQuality === "4k60" &&
        /constraint|overconstrained|notreadable|could not start/i.test(message)
      ) {
        this.opts.onError?.(
          "Couldn't start 4K 60 — try 1080p 30 or a different display.",
        );
      } else {
        this.opts.onError?.(message || "Screen share failed.");
      }
      this.emitLocalStreams();
      return null;
    } finally {
      if (this.screenShareGen === shareGen) {
        this.screenShareStarting = false;
      }
      console.info("[screenshare] setScreenShareEnabled finally — lock released");
    }
  }

  /** Video-only screen capture — one picker, no display audio. */
  private async captureDisplayMedia(): Promise<{
    videoTrack: MediaStreamTrack;
    displayStream: MediaStream;
  } | null> {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getDisplayMedia
    ) {
      this.opts.onError?.("Screen share is not supported in this browser.");
      return null;
    }

    const preset = screenPreset(this.screenQuality);
    const constraints = screenCaptureConstraints(preset.resolution);
    console.info(
      `[screenshare] before getDisplayMedia constraints=${JSON.stringify(constraints)}`,
    );

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(constraints);
    } catch (error) {
      const name = error instanceof Error ? error.name : String(typeof error);
      const message =
        error instanceof Error ? error.message : String(error);
      console.warn(
        `[screenshare] getDisplayMedia threw name=${name} message=${message} constraints=${JSON.stringify(constraints)}`,
      );
      if (
        error instanceof Error &&
        (error.name === "OverconstrainedError" ||
          /constraint|overconstrained/i.test(error.message))
      ) {
        console.info("[screenshare] retrying getDisplayMedia without resolution caps");
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      } else {
        throw error;
      }
    }

    console.info(
      `[screenshare] after getDisplayMedia videoTracks=${stream.getVideoTracks().length}`,
    );

    const videoTrack = stream.getVideoTracks()[0] ?? null;
    if (!videoTrack || videoTrack.readyState === "ended") {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      }
      this.opts.onError?.("No screen video was returned. Try again.");
      return null;
    }

    // Drop any unexpected audio tracks — we never request or publish them.
    for (const track of stream.getAudioTracks()) {
      try {
        track.stop();
        stream.removeTrack(track);
      } catch {
        /* ignore */
      }
    }

    console.info(`[screenshare] capture ok video=${videoTrack.id}`);
    return { videoTrack, displayStream: stream };
  }

  private clearScreenDisplayStream() {
    const stream = this.screenDisplayStream;
    this.screenDisplayStream = null;
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        if (track.readyState !== "ended") track.stop();
      } catch {
        /* ignore */
      }
    }
  }

  /** Restart screen share with a new quality while staying in the call. */
  async applyScreenShareSettings(options: ScreenSharePublishOptions): Promise<MediaStream | null> {
    if (options.quality) this.screenQuality = options.quality;
    if (this.publishLocked) return null;
    const room = this.room;
    if (!room || !this.TrackSource) return null;
    const pub = room.localParticipant.getTrackPublication(
      this.TrackSource.ScreenShare as never,
    );
    if (!pub?.track) return null;
    await this.setScreenShareEnabled(false);
    if (this.publishLocked) return null;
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
    room.on(lk.RoomEvent.TrackMuted, (publication, participant) => {
      if (this.isRemote(participant)) {
        this.publishPeerMedia(participant.identity);
        return;
      }
      this.emitLocalStreams();
      this.ensureLocalMicProbe();
      if (
        !this.muted &&
        this.TrackSource &&
        publication.source === this.TrackSource.Microphone
      ) {
        this.opts.onLocalMicLost?.();
      }
    });
    room.on(lk.RoomEvent.TrackUnmuted, (_publication, participant) => {
      if (this.isRemote(participant)) {
        this.publishPeerMedia(participant.identity);
        return;
      }
      this.emitLocalStreams();
      void this.ensureInputGain();
      this.ensureLocalMicProbe();
    });
    room.on(lk.RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
      // Kept for optional consumers; outline uses client RMS (more sensitive).
      this.opts.onActiveSpeakers?.(speakers.map((s) => s.identity));
    });
    room.on(
      lk.RoomEvent.DataReceived,
      (payload: Uint8Array, participant?: Participant) => {
        if (!participant?.identity) return;
        if (this.peerHidden(participant.identity)) return;
        try {
          const raw = new TextDecoder().decode(payload);
          const msg = JSON.parse(raw) as { t?: string; s?: boolean };
          if (msg?.t !== "spk") return;
          const perms = participant.permissions;
          if (
            perms &&
            (perms.canPublish === false || perms.canPublishData === false)
          ) {
            this.setSpeaking(participant.identity, false);
            return;
          }
          this.setSpeaking(participant.identity, Boolean(msg.s));
        } catch {
          /* ignore non-JSON payloads */
        }
      },
    );
    room.on(lk.RoomEvent.Disconnected, (reason?: number) => {
      const duplicateIdentity =
        reason !== undefined &&
        reason === lk.DisconnectReason?.DUPLICATE_IDENTITY;
      this.opts.onDisconnected?.({ duplicateIdentity });
    });
    room.on(lk.RoomEvent.Reconnected, () => {
      this.syncAllRemoteParticipants();
      this.applyRemoteAudio();
      this.ensureLocalMicProbe();
      this.opts.onReconnected?.();
    });
    room.on(lk.RoomEvent.MediaDevicesError, (error: Error) => {
      this.opts.onError?.(error.message || "Media device error.");
    });
    room.on(lk.RoomEvent.AudioPlaybackStatusChanged, () => {
      this.setAudioPlaybackBlocked(!room.canPlaybackAudio);
    });
    room.on(lk.RoomEvent.LocalTrackPublished, () => {
      this.emitLocalStreams();
      void this.ensureInputGain();
      this.ensureLocalMicProbe();
    });
    room.on(lk.RoomEvent.LocalTrackUnpublished, () => {
      this.emitLocalStreams();
      this.ensureLocalMicProbe();
    });
  }

  private async ensureInputGain() {
    const room = this.room;
    if (!room || !this.TrackSource || this.closed) return;
    const pub = room.localParticipant.getTrackPublication(
      this.TrackSource.Microphone as never,
    );
    const track = pub?.track as LocalAudioTrack | undefined;
    if (!track || typeof track.setProcessor !== "function") return;
    if (!this.inputGainProcessor) {
      this.inputGainProcessor = new InputGainProcessor(this.inputVolume);
    } else {
      this.inputGainProcessor.setGain(this.inputVolume);
    }
    if (track.getProcessor() === this.inputGainProcessor) return;
    try {
      await track.setProcessor(this.inputGainProcessor);
    } catch (error) {
      console.warn("[livekit] input gain processor failed", error);
    }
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
      // Screen-share audio is intentionally unsupported — ignore legacy pubs.
      if (
        source === "screen_share_audio" ||
        source.toLowerCase().includes("screenshareaudio")
      ) {
        return;
      }
      this.attachRemoteMicAudio(peerId, track);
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
      if (
        source === "screen_share_audio" ||
        source.toLowerCase().includes("screenshareaudio")
      ) {
        return;
      }
      const key = this.micAudioKey(peerId);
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
      this.disposeRemoteProbe(peerId);
      this.setSpeaking(peerId, false);
      return;
    }
    if (track.kind === "video") {
      this.publishPeerMedia(peerId);
    }
  }

  private micAudioKey(peerId: string) {
    return `${peerId}:mic`;
  }

  private removePeerAudioElements(peerId: string) {
    const key = this.micAudioKey(peerId);
    const el = this.audioEls.get(key);
    if (!el) return;
    try {
      el.pause();
      el.srcObject = null;
      el.remove();
    } catch {
      /* ignore */
    }
    this.audioEls.delete(key);
  }

  private ensureRemoteMicAttached(peerId: string) {
    const room = this.room;
    if (!room || this.peerHidden(peerId)) return;
    const participant = room.remoteParticipants.get(peerId);
    if (!participant) return;
    for (const [, pub] of participant.trackPublications) {
      const track = pub.track;
      if (!track || track.kind !== "audio") continue;
      const source = String(pub.source);
      if (
        source === "screen_share_audio" ||
        source.toLowerCase().includes("screenshareaudio")
      ) {
        continue;
      }
      this.attachRemoteMicAudio(peerId, track as RemoteTrack);
    }
  }

  private attachRemoteMicAudio(peerId: string, track: RemoteTrack) {
    if (this.peerHidden(peerId)) return;
    const key = this.micAudioKey(peerId);
    let el = this.audioEls.get(key);
    if (!el) {
      el = document.createElement("audio");
      el.autoplay = true;
      el.setAttribute("playsinline", "true");
      el.dataset.peerId = peerId;
      el.dataset.audioKind = "mic";
      document.body.appendChild(el);
      this.audioEls.set(key, el);
    }
    track.attach(el);
    this.applyRemoteAudio();
    this.ensureRemoteProbe(peerId, track);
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
    if (!participant || this.peerHidden(peerId)) {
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
      const blocked = this.peerHidden(peerId) || this.deafened;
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
      if (this.peerHidden(peerId)) {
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

  private sharedProbeCtx: AudioContext | null = null;

  private createProbe(track: MediaStreamTrack): LevelProbe | null {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.sharedProbeCtx || this.sharedProbeCtx.state === "closed") {
        this.sharedProbeCtx = new AudioCtx();
      }
      const ctx = this.sharedProbeCtx;
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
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
      if (probe.ctx !== this.sharedProbeCtx) {
        void probe.ctx.close().catch(() => undefined);
      }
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

export async function disconnectLiveKitRoom(roomName: string) {
  try {
    await fetch("/api/livekit/disconnect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomName }),
    });
  } catch {
    /* leave already dropped the local session */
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
