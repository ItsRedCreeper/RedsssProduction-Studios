"use client";

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

function isTrackLive(
  track: MediaStreamTrack | null | undefined,
): track is MediaStreamTrack {
  return !!track && track.readyState === "live";
}

/** Wait until capture is actually producing (unmuted). Cancel/fail → false. */
function waitUntilTrackLive(
  track: MediaStreamTrack,
  timeoutMs = 8000,
): Promise<boolean> {
  if (track.readyState === "ended") return Promise.resolve(false);
  if (!track.muted) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      track.removeEventListener("unmute", onUnmute);
      track.removeEventListener("ended", onEnded);
      window.clearTimeout(timer);
      resolve(ok);
    };
    const onUnmute = () => finish(track.readyState === "live");
    const onEnded = () => finish(false);
    const timer = window.setTimeout(() => {
      finish(track.readyState === "live" && !track.muted);
    }, timeoutMs);
    track.addEventListener("unmute", onUnmute);
    track.addEventListener("ended", onEnded);
  });
}

type SignalPayload =
  | { kind: "hello"; from: string }
  | { kind: "goodbye"; from: string }
  | {
      kind: "media";
      from: string;
      camera: boolean;
      screen: boolean;
      /** Bumps every successful screen start so remotes re-bind the receiver track. */
      screenEpoch?: number;
    }
  | { kind: "offer"; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { kind: "answer"; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | {
      kind: "ice";
      from: string;
      to: string;
      candidate: RTCIceCandidateInit | null;
    };

type PeerSlot = {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  polite: boolean;
  audioEl: HTMLAudioElement;
  /** Fixed m-line order on every peer: audio → camera → screen. Never addTrack later. */
  audioTransceiver: RTCRtpTransceiver;
  cameraTransceiver: RTCRtpTransceiver;
  screenTransceiver: RTCRtpTransceiver;
  /** ICE that arrived before setRemoteDescription — must not be dropped. */
  pendingIce: RTCIceCandidateInit[];
  /** What the remote peer last announced they are sending. */
  remoteCamera: boolean;
  remoteScreen: boolean;
  remoteScreenEpoch: number;
};

export type VoiceMeshOptions = {
  supabase: SupabaseClient;
  channelId: string;
  userId: string;
  /** Realtime topic prefix. Default voice-rtc; use call-rtc for DM calls. */
  topicPrefix?: string;
  onSpeaking?: (userId: string, speaking: boolean) => void;
  onPeerCount?: (count: number) => void;
  /** Fired when a peer slot is created (hello / offer). */
  onPeerJoined?: (peerId: string) => void;
  /** Fired when a remote peer disconnects (not during local mesh.stop). */
  onPeerLeft?: (peerId: string) => void;
  /** Remote video/screen track for a peer (null when removed). */
  onRemoteVideo?: (
    peerId: string,
    stream: MediaStream | null,
    kind: "camera" | "screen" | "unknown",
  ) => void;
  /** Browser blocked remote <audio> autoplay — UI should prompt a click-to-enable. */
  onAudioPlaybackBlocked?: (blocked: boolean) => void;
  onError?: (message: string) => void;
};

/**
 * Simple WebRTC mesh for a voice channel.
 * Signaling via Supabase Realtime broadcast. Lower userId is the impolite (offer) peer.
 *
 * Camera and screen each get a dedicated transceiver so remotes can tell them apart,
 * plus an explicit `media` announce because replaceTrack(null) does not fire `ended`.
 */
export class VoiceMesh {
  private opts: VoiceMeshOptions;
  private signal: RealtimeChannel | null = null;
  private peers = new Map<string, PeerSlot>();
  private localStream: MediaStream | null = null;
  private localVideoTrack: MediaStreamTrack | null = null;
  private localScreenTrack: MediaStreamTrack | null = null;
  /** Only true after a screen track is live+unmuted — Discord-like “actually sharing”. */
  private screenLive = false;
  /** Increments on each successful local screen start (restart-safe for remotes). */
  private screenEpoch = 0;
  /** Only true after a camera track is live+unmuted. */
  private cameraLive = false;
  private muted = false;
  private deafened = false;
  private outputDeviceId = "";
  private outputVolume = 1;
  /** Peers with either-direction block — no audio in or out. */
  private blockedPeerIds = new Set<string>();
  private closed = false;
  private started = false;
  private readyOnce = false;
  private audioPlaybackBlocked = false;
  /** Poll timers waiting for a muted receiver track to become renderable after announce. */
  private pendingVideoPublish = new Map<string, number>();

  constructor(opts: VoiceMeshOptions) {
    this.opts = opts;
  }

  /** Connect to a peer discovered after `start` (e.g. late group-call joiner). */
  async connectPeer(peerId: string) {
    if (!this.started || this.closed) return;
    if (!peerId || peerId === this.opts.userId) return;
    await this.ensurePeer(peerId);
  }

  /** User gesture path when autoplay blocked remote peer audio. */
  unlockRemoteAudio() {
    if (this.peers.size === 0) {
      this.setAudioPlaybackBlocked(false);
      return;
    }
    for (const [, slot] of this.peers) {
      if (!slot.audioEl.srcObject) continue;
      void slot.audioEl.play().then(
        () => this.setAudioPlaybackBlocked(false),
        () => this.setAudioPlaybackBlocked(true),
      );
    }
  }

  async start(existingPeerIds: string[] = []) {
    if (this.started || this.closed) return;
    this.started = true;
    const { supabase, channelId, userId } = this.opts;

    const prefix = this.opts.topicPrefix ?? "voice-rtc";
    const topic = `${prefix}:${channelId}`;
    // Drop any stale reused channel so subscribe() always fires SUBSCRIBED + hello.
    for (const existing of [...supabase.getChannels()]) {
      const t = existing.topic ?? "";
      const sub = (existing as { subTopic?: string }).subTopic ?? "";
      if (sub === topic || t === topic || t === `realtime:${topic}`) {
        void supabase.removeChannel(existing);
      }
    }
    const onReady = () => {
      // subscribe() + already-joined reuse can both fire — only hello once.
      if (this.closed || this.readyOnce) return;
      this.readyOnce = true;
      void this.send({ kind: "hello", from: userId });
      for (const peerId of existingPeerIds) {
        if (peerId !== userId) void this.ensurePeer(peerId);
      }
      void this.announceMedia();
    };
    this.signal = supabase
      .channel(topic, {
        config: { broadcast: { self: false } },
      })
      .on("broadcast", { event: "signal" }, ({ payload }) => {
        void this.onSignal(payload as SignalPayload);
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED" || this.closed) return;
        onReady();
      });
    // If supabase-js reused a still-joined channel, subscribe() skips the callback.
    if (
      this.signal &&
      (this.signal as { state?: string }).state === "joined"
    ) {
      onReady();
    }
  }

  async stop() {
    if (this.closed) return;
    this.closed = true;
    for (const timer of this.pendingVideoPublish.values()) {
      window.clearInterval(timer);
    }
    this.pendingVideoPublish.clear();
    const userId = this.opts.userId;
    if (this.signal) {
      try {
        await this.signal.send({
          type: "broadcast",
          event: "signal",
          payload: { kind: "goodbye", from: userId } satisfies SignalPayload,
        });
      } catch {
        /* ignore */
      }
      const supabase = this.opts.supabase;
      void supabase.removeChannel(this.signal);
      this.signal = null;
    }
    for (const peerId of [...this.peers.keys()]) {
      this.closePeer(peerId);
    }
    this.localStream = null;
    this.cameraLive = false;
    this.screenLive = false;
    if (this.localVideoTrack) {
      try {
        this.localVideoTrack.stop();
      } catch {
        /* ignore */
      }
      this.localVideoTrack = null;
    }
    if (this.localScreenTrack) {
      try {
        this.localScreenTrack.stop();
      } catch {
        /* ignore */
      }
      this.localScreenTrack = null;
    }
    this.started = false;
  }

  /** Attach or replace the outbound mic stream (tracks kept alive; mute uses enabled). */
  async setLocalStream(stream: MediaStream | null) {
    this.localStream = stream;
    if (!stream) {
      for (const peerId of this.peers.keys()) {
        await this.applyOutboundToPeer(peerId);
      }
      return;
    }

    const track = stream.getAudioTracks()[0] ?? null;
    if (track) track.enabled = !this.muted;

    for (const peerId of this.peers.keys()) {
      await this.applyOutboundToPeer(peerId);
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    const track = this.localStream?.getAudioTracks()[0];
    if (track) track.enabled = !muted;
  }

  /** Camera or null to stop. Returns false if the track never became live. */
  async setLocalVideoTrack(track: MediaStreamTrack | null): Promise<boolean> {
    if (this.localVideoTrack && this.localVideoTrack !== track) {
      try {
        this.localVideoTrack.stop();
      } catch {
        /* ignore */
      }
    }
    this.localVideoTrack = track;
    this.cameraLive = false;
    if (track && "contentHint" in track) {
      try {
        (track as MediaStreamTrack & { contentHint: string }).contentHint =
          "motion";
      } catch {
        /* ignore */
      }
    }
    for (const peerId of this.peers.keys()) {
      await this.applyVideoToPeer(peerId, "camera");
    }
    if (!track) {
      await this.announceMedia();
      return true;
    }
    track.addEventListener(
      "ended",
      () => {
        if (this.localVideoTrack === track) {
          void this.setLocalVideoTrack(null);
        }
      },
      { once: true },
    );
    const ok = await waitUntilTrackLive(track);
    if (!ok || this.localVideoTrack !== track || this.closed) {
      if (this.localVideoTrack === track) this.localVideoTrack = null;
      this.cameraLive = false;
      for (const peerId of this.peers.keys()) {
        await this.applyVideoToPeer(peerId, "camera");
      }
      await this.announceMedia();
      return false;
    }
    this.cameraLive = true;
    await this.renegotiateLocalMedia();
    await this.announceMedia();
    return true;
  }

  /**
   * Screen share or null to stop.
   * Peers are only told `screen: true` after the capture track is literally live
   * (unmuted) — same as Discord, so cancel / failed capture never spawns tiles.
   *
   * Restart path: announce off + clear sender → attach new track → wait live →
   * re-replace → bump screenEpoch → announce on. Remotes re-bind on epoch change
   * even when Chromium leaves the receiver track muted after replaceTrack(null).
   *
   * First share (no prior live screen): skip replaceTrack(null)/announce-off so
   * Chromium does not flip the m-line to recvonly before the new track attaches.
   */
  async setLocalScreenTrack(track: MediaStreamTrack | null): Promise<boolean> {
    const hadPriorScreen = this.screenLive && !!this.localScreenTrack;
    if (this.localScreenTrack && this.localScreenTrack !== track) {
      try {
        this.localScreenTrack.stop();
      } catch {
        /* ignore */
      }
    }

    if (!track) {
      this.localScreenTrack = null;
      this.screenLive = false;
      for (const peerId of this.peers.keys()) {
        await this.applyVideoToPeer(peerId, "screen");
      }
      await this.announceMedia();
      console.debug("[voice-mesh] screen stopped");
      return true;
    }

    // Restart only: clear + announce off so remotes drop the old tile first.
    if (hadPriorScreen) {
      this.localScreenTrack = null;
      this.screenLive = false;
      for (const peerId of this.peers.keys()) {
        await this.applyVideoToPeer(peerId, "screen");
      }
      await this.announceMedia();
    }

    this.localScreenTrack = track;
    if ("contentHint" in track) {
      try {
        (track as MediaStreamTrack & { contentHint: string }).contentHint =
          "detail";
      } catch {
        /* ignore */
      }
    }
    track.addEventListener(
      "ended",
      () => {
        if (this.localScreenTrack === track) {
          void this.setLocalScreenTrack(null);
        }
      },
      { once: true },
    );
    const ok = await waitUntilTrackLive(track);
    if (!ok || this.localScreenTrack !== track || this.closed) {
      if (this.localScreenTrack === track) this.localScreenTrack = null;
      this.screenLive = false;
      try {
        track.stop();
      } catch {
        /* ignore */
      }
      for (const peerId of this.peers.keys()) {
        await this.applyVideoToPeer(peerId, "screen");
      }
      await this.announceMedia();
      console.debug("[voice-mesh] screen start failed (track never live)");
      return false;
    }
    // Attach + ensure sendrecv so remotes get real RTP (not a muted black track).
    for (const peerId of this.peers.keys()) {
      await this.applyVideoToPeer(peerId, "screen");
    }
    this.screenEpoch += 1;
    this.screenLive = true;
    console.debug("[voice-mesh] screen start", {
      epoch: this.screenEpoch,
      peers: this.peers.size,
      restart: hadPriorScreen,
    });
    // Direction flips need a fresh offer — both peers may offer (Perfect Negotiation).
    await this.renegotiateLocalMedia();
    await this.announceMedia();
    // Late unmute / negotiation: nudge remotes once packets are flowing.
    window.setTimeout(() => {
      if (this.closed || !this.screenLive || this.localScreenTrack !== track) return;
      void this.announceMedia();
      void this.renegotiateLocalMedia();
    }, 500);
    // Recover if the first offer was skipped while signaling was unstable.
    window.setTimeout(() => {
      if (this.closed || !this.screenLive || this.localScreenTrack !== track) return;
      void this.renegotiateLocalMedia();
    }, 1500);
    return true;
  }

  setDeafened(deafened: boolean) {
    this.deafened = deafened;
    this.applyRemoteAudio();
  }

  setOutputDeviceId(deviceId: string) {
    this.outputDeviceId = deviceId;
    this.applyRemoteAudio();
  }

  setOutputVolume(volume: number) {
    this.outputVolume = Math.min(1, Math.max(0, volume));
    this.applyRemoteAudio();
  }

  /** Mute remote audio and stop sending mic to these peer user IDs. */
  setBlockedPeerIds(ids: Iterable<string>) {
    this.blockedPeerIds = new Set(ids);
    this.applyRemoteAudio();
    for (const peerId of this.peers.keys()) {
      void this.applyOutboundToPeer(peerId);
    }
  }

  peerIds() {
    return [...this.peers.keys()];
  }

  peerCount() {
    return this.peers.size;
  }

  private isAudioBlocked(peerId: string) {
    return this.blockedPeerIds.has(peerId);
  }

  private async announceMedia() {
    const payload = {
      kind: "media" as const,
      from: this.opts.userId,
      // Only advertise sources that are actually producing frames.
      camera: this.cameraLive && !!this.localVideoTrack,
      screen: this.screenLive && !!this.localScreenTrack,
      screenEpoch: this.screenLive ? this.screenEpoch : 0,
    };
    console.debug("[voice-mesh] announce media", payload);
    await this.send(payload);
  }

  private setAudioPlaybackBlocked(blocked: boolean) {
    if (this.audioPlaybackBlocked === blocked) return;
    this.audioPlaybackBlocked = blocked;
    this.opts.onAudioPlaybackBlocked?.(blocked);
  }

  private playPeerAudio(slot: PeerSlot, stream: MediaStream) {
    slot.audioEl.srcObject = stream;
    this.applyRemoteAudio();
    void slot.audioEl.play().then(
      () => this.setAudioPlaybackBlocked(false),
      () => this.setAudioPlaybackBlocked(true),
    );
  }

  /**
   * Renegotiate after local camera/screen attach.
   * Both peers may offer; Perfect Negotiation drops glare on the impolite side.
   */
  private async renegotiateLocalMedia() {
    for (const [peerId, slot] of this.peers) {
      if (slot.makingOffer || slot.pc.signalingState !== "stable") continue;
      console.debug("[voice-mesh] renegotiate offer", {
        peerId,
        polite: slot.polite,
      });
      await this.makeOffer(peerId, slot);
    }
  }

  /** Watcher recovery when screen/camera was announced but RTP never unmutes. */
  private scheduleWatcherRenegotiate(peerId: string, kind: "camera" | "screen") {
    window.setTimeout(() => {
      if (this.closed) return;
      const slot = this.peers.get(peerId);
      if (!slot) return;
      const wanted = kind === "screen" ? slot.remoteScreen : slot.remoteCamera;
      if (!wanted) return;
      const track =
        kind === "screen"
          ? slot.screenTransceiver.receiver.track
          : slot.cameraTransceiver.receiver.track;
      // Already receiving frames — nothing to fix.
      if (isTrackLive(track) && !track.muted) return;
      if (slot.makingOffer || slot.pc.signalingState !== "stable") return;
      console.debug("[voice-mesh] watcher re-offer after muted media", {
        peerId,
        kind,
      });
      void this.makeOffer(peerId, slot);
    }, 1000);
  }

  private async applyOutboundToPeer(peerId: string) {
    const slot = this.peers.get(peerId);
    if (!slot) return;
    const blocked = this.isAudioBlocked(peerId);
    const track =
      !blocked && this.localStream
        ? (this.localStream.getAudioTracks()[0] ?? null)
        : null;
    if (track) track.enabled = !this.muted;

    try {
      await slot.audioTransceiver.sender.replaceTrack(track);
      if (track && slot.audioTransceiver.direction !== "sendrecv") {
        slot.audioTransceiver.direction = "sendrecv";
      }
    } catch (error) {
      console.warn("[voice-mesh] audio replaceTrack failed", error);
    }
    await this.applyVideoToPeer(peerId, "camera");
    await this.applyVideoToPeer(peerId, "screen");
  }

  private async applyVideoToPeer(
    peerId: string,
    kind: "camera" | "screen",
  ) {
    const slot = this.peers.get(peerId);
    if (!slot) return;
    const track =
      kind === "camera" ? this.localVideoTrack : this.localScreenTrack;
    const transceiver =
      kind === "camera" ? slot.cameraTransceiver : slot.screenTransceiver;
    try {
      await transceiver.sender.replaceTrack(track);
      // After replaceTrack(null), Chromium may flip the m-line to recvonly and
      // leave remotes with a forever-muted (black) receiver on the next share.
      // Re-assert sendrecv when attaching a track so RTP actually flows.
      if (track && transceiver.direction !== "sendrecv") {
        transceiver.direction = "sendrecv";
      }
      console.debug("[voice-mesh] replaceTrack", {
        peerId,
        kind,
        hasTrack: !!track,
        direction: transceiver.direction,
      });
    } catch (error) {
      console.warn("[voice-mesh] replaceTrack failed", kind, error);
    }
  }

  /**
   * Publish a remote video track to UI.
   * Announced screen/camera tiles mount even while Chromium still has the
   * receiver muted (no RTP yet) — MediaVideo rebinds on unmute.
   */
  private publishRemoteVideo(
    peerId: string,
    kind: "camera" | "screen",
    track: MediaStreamTrack | null,
    opts?: { allowMuted?: boolean },
  ) {
    if (!track) {
      console.debug("[voice-mesh] publish clear", { peerId, kind });
      this.opts.onRemoteVideo?.(peerId, null, kind);
      return;
    }
    if (!isTrackLive(track)) {
      console.debug("[voice-mesh] publish skip (not live)", { peerId, kind });
      this.opts.onRemoteVideo?.(peerId, null, kind);
      return;
    }
    if (track.muted && !opts?.allowMuted) {
      console.debug("[voice-mesh] publish skip (muted)", { peerId, kind });
      this.opts.onRemoteVideo?.(peerId, null, kind);
      return;
    }
    console.debug("[voice-mesh] publish stream", {
      peerId,
      kind,
      muted: track.muted,
    });
    this.opts.onRemoteVideo?.(peerId, new MediaStream([track]), kind);
  }

  private clearPendingVideoPublish(peerId: string, kind: "camera" | "screen") {
    const key = `${peerId}:${kind}`;
    const timer = this.pendingVideoPublish.get(key);
    if (timer != null) {
      window.clearInterval(timer);
      this.pendingVideoPublish.delete(key);
    }
  }

  /** Poll until frames flow; still force-publish a live muted track on timeout. */
  private armPendingVideoPublish(peerId: string, kind: "camera" | "screen") {
    this.clearPendingVideoPublish(peerId, kind);
    const key = `${peerId}:${kind}`;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const slot = this.peers.get(peerId);
      if (!slot || this.closed) {
        this.clearPendingVideoPublish(peerId, kind);
        return;
      }
      const wanted = kind === "screen" ? slot.remoteScreen : slot.remoteCamera;
      if (!wanted) {
        this.clearPendingVideoPublish(peerId, kind);
        return;
      }
      const track =
        kind === "screen"
          ? slot.screenTransceiver.receiver.track
          : slot.cameraTransceiver.receiver.track;
      if (isTrackLive(track) && !track.muted) {
        this.publishRemoteVideo(peerId, kind, track, { allowMuted: true });
        this.clearPendingVideoPublish(peerId, kind);
        return;
      }
      if (Date.now() - started > 10000) {
        // Don't abandon a live announced track — mount the tile anyway.
        if (isTrackLive(track)) {
          this.publishRemoteVideo(peerId, kind, track, { allowMuted: true });
        }
        this.clearPendingVideoPublish(peerId, kind);
      }
    }, 100);
    this.pendingVideoPublish.set(key, timer);
  }

  private syncRemoteMediaFromAnnounce(
    peerId: string,
    camera: boolean,
    screen: boolean,
    screenEpoch = 0,
  ) {
    const slot = this.peers.get(peerId);
    if (!slot) return;
    slot.remoteCamera = camera;
    slot.remoteScreen = screen;
    if (screen && screenEpoch > 0) slot.remoteScreenEpoch = screenEpoch;

    if (!camera) {
      this.clearPendingVideoPublish(peerId, "camera");
      this.publishRemoteVideo(peerId, "camera", null);
    } else {
      const track = slot.cameraTransceiver.receiver.track;
      if (isTrackLive(track)) {
        // Mount immediately even if still muted — UI waits for frames.
        this.publishRemoteVideo(peerId, "camera", track, { allowMuted: true });
        if (track.muted) this.armPendingVideoPublish(peerId, "camera");
        else this.clearPendingVideoPublish(peerId, "camera");
      } else {
        this.armPendingVideoPublish(peerId, "camera");
      }
      this.scheduleWatcherRenegotiate(peerId, "camera");
    }

    if (!screen) {
      this.clearPendingVideoPublish(peerId, "screen");
      this.publishRemoteVideo(peerId, "screen", null);
    } else {
      const track = slot.screenTransceiver.receiver.track;
      if (isTrackLive(track)) {
        this.publishRemoteVideo(peerId, "screen", track, { allowMuted: true });
        if (track.muted) this.armPendingVideoPublish(peerId, "screen");
        else this.clearPendingVideoPublish(peerId, "screen");
      } else {
        this.armPendingVideoPublish(peerId, "screen");
      }
      this.scheduleWatcherRenegotiate(peerId, "screen");
    }
  }

  private applyRemoteAudio() {
    for (const [peerId, slot] of this.peers) {
      const blocked = this.isAudioBlocked(peerId) || this.deafened;
      const volume = blocked ? 0 : this.outputVolume;
      slot.audioEl.muted = blocked;
      slot.audioEl.volume = volume;
      if (this.outputDeviceId && "setSinkId" in slot.audioEl) {
        void (
          slot.audioEl as HTMLAudioElement & {
            setSinkId: (id: string) => Promise<void>;
          }
        )
          .setSinkId(this.outputDeviceId)
          .catch(() => undefined);
      }
    }
  }

  private async send(payload: SignalPayload) {
    if (!this.signal || this.closed) return;
    try {
      await this.signal.send({
        type: "broadcast",
        event: "signal",
        payload,
      });
    } catch (error) {
      console.warn("[voice-mesh] signal send failed", error);
    }
  }

  private async flushIce(slot: PeerSlot) {
    if (!slot.pc.remoteDescription) return;
    const pending = slot.pendingIce.splice(0, slot.pendingIce.length);
    for (const candidate of pending) {
      try {
        await slot.pc.addIceCandidate(candidate);
      } catch (error) {
        if (!slot.ignoreOffer) {
          console.warn("[voice-mesh] ice flush error", error);
        }
      }
    }
  }

  private async onSignal(payload: SignalPayload) {
    if (this.closed || !payload?.from || payload.from === this.opts.userId) return;

    if (payload.kind === "hello") {
      const existing = this.peers.get(payload.from);
      if (existing) {
        if (
          !existing.polite &&
          existing.pc.connectionState !== "connected" &&
          existing.pc.signalingState === "stable"
        ) {
          await this.makeOffer(payload.from, existing);
        }
        await this.announceMedia();
        return;
      }
      await this.ensurePeer(payload.from);
      await this.announceMedia();
      return;
    }
    if (payload.kind === "goodbye") {
      this.closePeer(payload.from);
      return;
    }
    if (payload.kind === "media") {
      await this.ensurePeer(payload.from);
      const slot = this.peers.get(payload.from);
      const prevScreen = slot?.remoteScreen ?? false;
      const prevCamera = slot?.remoteCamera ?? false;
      const prevEpoch = slot?.remoteScreenEpoch ?? 0;
      const nextEpoch =
        typeof payload.screenEpoch === "number" ? payload.screenEpoch : 0;
      console.debug("[voice-mesh] media announce in", {
        from: payload.from,
        camera: !!payload.camera,
        screen: !!payload.screen,
        screenEpoch: nextEpoch,
      });
      this.syncRemoteMediaFromAnnounce(
        payload.from,
        !!payload.camera,
        !!payload.screen,
        nextEpoch,
      );
      // Re-offer when remote starts/restarts media, or when a repeat announce
      // arrives while the receiver is still muted (first offer may have been
      // skipped while signalingState was not stable).
      const startedMedia =
        (!!payload.screen && !prevScreen) ||
        (!!payload.camera && !prevCamera) ||
        (!!payload.screen && nextEpoch > 0 && nextEpoch !== prevEpoch);
      const screenTrack = slot?.screenTransceiver.receiver.track;
      const cameraTrack = slot?.cameraTransceiver.receiver.track;
      const stillNeedsRtp =
        (!!payload.screen &&
          (!isTrackLive(screenTrack) || !!screenTrack?.muted)) ||
        (!!payload.camera &&
          (!isTrackLive(cameraTrack) || !!cameraTrack?.muted));
      // Impolite-only immediate offer cuts glare storms at 3+ peers; polite
      // watchers recover via scheduleWatcherRenegotiate + sharer renegotiate.
      if (
        (startedMedia || stillNeedsRtp) &&
        slot &&
        !slot.polite &&
        !slot.makingOffer &&
        slot.pc.signalingState === "stable"
      ) {
        console.debug("[voice-mesh] media-driven offer", {
          peerId: payload.from,
          startedMedia,
          stillNeedsRtp,
        });
        await this.makeOffer(payload.from, slot);
      }
      return;
    }
    if (payload.kind === "offer" || payload.kind === "answer" || payload.kind === "ice") {
      if (payload.to !== this.opts.userId) return;
      await this.ensurePeer(payload.from);
      const slot = this.peers.get(payload.from);
      if (!slot) return;

      if (payload.kind === "ice") {
        if (!payload.candidate) return;
        // Queue until remote description exists — early ICE is common with 3+ peers.
        if (!slot.pc.remoteDescription) {
          slot.pendingIce.push(payload.candidate);
          return;
        }
        try {
          await slot.pc.addIceCandidate(payload.candidate);
        } catch (error) {
          if (!slot.ignoreOffer) console.warn("[voice-mesh] ice error", error);
        }
        return;
      }

      const pc = slot.pc;
      try {
        if (payload.kind === "offer") {
          const offerCollision =
            slot.makingOffer || pc.signalingState !== "stable";
          slot.ignoreOffer = !slot.polite && offerCollision;
          if (slot.ignoreOffer) return;
          await pc.setRemoteDescription(payload.sdp);
          await this.flushIce(slot);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await this.send({
            kind: "answer",
            from: this.opts.userId,
            to: payload.from,
            sdp: {
              type: pc.localDescription!.type,
              sdp: pc.localDescription!.sdp,
            },
          });
        } else {
          await pc.setRemoteDescription(payload.sdp);
          await this.flushIce(slot);
        }
      } catch (error) {
        console.warn("[voice-mesh] sdp error", error);
        this.opts.onError?.("Voice peer negotiation failed.");
      }
    }
  }

  private async ensurePeer(peerId: string) {
    if (this.closed || peerId === this.opts.userId || this.peers.has(peerId)) return;

    const polite = this.opts.userId > peerId;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    audioEl.setAttribute("playsinline", "true");
    audioEl.dataset.peerId = peerId;
    document.body.appendChild(audioEl);

    // Fixed m-line order everywhere: audio → camera → screen. Never addTrack later
    // (that appends m-lines and breaks subsequent offer/answer order).
    const audioTransceiver = pc.addTransceiver("audio", {
      direction: "sendrecv",
    });
    const cameraTransceiver = pc.addTransceiver("video", {
      direction: "sendrecv",
    });
    const screenTransceiver = pc.addTransceiver("video", {
      direction: "sendrecv",
    });

    const slot: PeerSlot = {
      pc,
      makingOffer: false,
      ignoreOffer: false,
      polite,
      audioEl,
      audioTransceiver,
      cameraTransceiver,
      screenTransceiver,
      pendingIce: [],
      remoteCamera: false,
      remoteScreen: false,
      remoteScreenEpoch: 0,
    };
    this.peers.set(peerId, slot);
    this.opts.onPeerCount?.(this.peers.size);
    this.opts.onPeerJoined?.(peerId);
    this.applyRemoteAudio();

    pc.onnegotiationneeded = () => {
      if (slot.makingOffer || slot.pc.signalingState !== "stable") return;
      // Impolite always offers; polite only when needed (Perfect Negotiation).
      void this.makeOffer(peerId, slot);
    };

    pc.onicecandidate = (event) => {
      void this.send({
        kind: "ice",
        from: this.opts.userId,
        to: peerId,
        candidate: event.candidate ? event.candidate.toJSON() : null,
      });
    };

    pc.ontrack = (event) => {
      const track = event.track;
      if (track.kind === "video") {
        const transceiver = event.transceiver;
        let kind: "camera" | "screen" =
          transceiver === slot.screenTransceiver ||
          transceiver?.sender === slot.screenTransceiver.sender
            ? "screen"
            : "camera";
        if (
          transceiver !== slot.cameraTransceiver &&
          transceiver !== slot.screenTransceiver
        ) {
          const videoTx = pc
            .getTransceivers()
            .filter(
              (t) =>
                t === slot.cameraTransceiver ||
                t === slot.screenTransceiver ||
                t.receiver.track?.kind === "video",
            );
          const index = videoTx.indexOf(transceiver);
          if (index >= 1) kind = "screen";
          else if (index === 0) kind = "camera";
        }

        // Surface once announced — even if Chromium still has the track muted
        // (no RTP yet). MediaVideo rebinds on unmute.
        const announced =
          kind === "screen" ? slot.remoteScreen : slot.remoteCamera;
        console.debug("[voice-mesh] ontrack video", {
          peerId,
          kind,
          announced,
          muted: track.muted,
          readyState: track.readyState,
        });
        if (announced && isTrackLive(track)) {
          this.publishRemoteVideo(peerId, kind, track, { allowMuted: true });
          if (track.muted) this.armPendingVideoPublish(peerId, kind);
          else this.clearPendingVideoPublish(peerId, kind);
        } else if (announced) {
          this.armPendingVideoPublish(peerId, kind);
        }

        track.addEventListener("ended", () => {
          const wanted =
            kind === "screen" ? slot.remoteScreen : slot.remoteCamera;
          // Renegotiation can end a track while share is still wanted — wait for the next.
          if (!wanted) this.publishRemoteVideo(peerId, kind, null);
          else this.armPendingVideoPublish(peerId, kind);
        });
        track.addEventListener("mute", () => {
          // replaceTrack(null) mutes without ending — only clear if share was announced off.
          const wanted =
            kind === "screen" ? slot.remoteScreen : slot.remoteCamera;
          if (!wanted) this.publishRemoteVideo(peerId, kind, null);
        });
        track.addEventListener("unmute", () => {
          const stillWanted =
            kind === "screen" ? slot.remoteScreen : slot.remoteCamera;
          if (stillWanted && isTrackLive(track)) {
            this.publishRemoteVideo(peerId, kind, track, { allowMuted: true });
            this.clearPendingVideoPublish(peerId, kind);
          }
        });
        return;
      }
      const [stream] = event.streams;
      if (stream) {
        this.playPeerAudio(slot, stream);
      } else if (track) {
        this.playPeerAudio(slot, new MediaStream([track]));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        this.closePeer(peerId);
        void this.send({ kind: "hello", from: this.opts.userId });
      }
    };

    // Attach mic via replaceTrack on the pre-created audio transceiver (no addTrack).
    await this.applyOutboundToPeer(peerId);

    if (!polite) {
      await this.makeOffer(peerId, slot);
    }
  }

  private async makeOffer(peerId: string, slot: PeerSlot) {
    const pc = slot.pc;
    try {
      slot.makingOffer = true;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.send({
        kind: "offer",
        from: this.opts.userId,
        to: peerId,
        sdp: {
          type: pc.localDescription!.type,
          sdp: pc.localDescription!.sdp,
        },
      });
    } catch (error) {
      console.warn("[voice-mesh] offer failed", error);
    } finally {
      slot.makingOffer = false;
    }
  }

  private closePeer(peerId: string) {
    const slot = this.peers.get(peerId);
    if (!slot) return;
    // Capture before delete — skip leave callbacks while tearing down locally.
    const notifyLeft = !this.closed;
    this.peers.delete(peerId);
    this.clearPendingVideoPublish(peerId, "camera");
    this.clearPendingVideoPublish(peerId, "screen");
    this.opts.onRemoteVideo?.(peerId, null, "camera");
    this.opts.onRemoteVideo?.(peerId, null, "screen");
    try {
      slot.pc.close();
    } catch {
      /* ignore */
    }
    slot.audioEl.pause();
    slot.audioEl.srcObject = null;
    slot.audioEl.remove();
    this.opts.onPeerCount?.(this.peers.size);
    this.opts.onSpeaking?.(peerId, false);
    if (notifyLeft) this.opts.onPeerLeft?.(peerId);
  }
}
