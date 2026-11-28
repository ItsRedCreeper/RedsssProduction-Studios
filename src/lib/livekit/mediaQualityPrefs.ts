"use client";

import type { VideoEncoding, VideoResolution } from "livekit-client";

export type CameraQualityId = "720p30" | "1080p30";
export type ScreenQualityId = "1080p30" | "4k60";

export type CameraQualityPreset = {
  id: CameraQualityId;
  label: string;
  resolution: VideoResolution;
  encoding: VideoEncoding;
};

export type ScreenQualityPreset = {
  id: ScreenQualityId;
  label: string;
  resolution: VideoResolution;
  encoding: VideoEncoding;
};

export const CAMERA_QUALITY_PRESETS: Record<
  CameraQualityId,
  CameraQualityPreset
> = {
  "720p30": {
    id: "720p30",
    label: "720p 30",
    resolution: { width: 1280, height: 720, frameRate: 30 },
    encoding: { maxBitrate: 1_700_000, maxFramerate: 30 },
  },
  "1080p30": {
    id: "1080p30",
    label: "1080p 30",
    resolution: { width: 1920, height: 1080, frameRate: 30 },
    encoding: { maxBitrate: 4_000_000, maxFramerate: 30 },
  },
};

export const SCREEN_QUALITY_PRESETS: Record<
  ScreenQualityId,
  ScreenQualityPreset
> = {
  "1080p30": {
    id: "1080p30",
    label: "1080p 30",
    resolution: { width: 1920, height: 1080, frameRate: 30 },
    encoding: { maxBitrate: 5_000_000, maxFramerate: 30 },
  },
  "4k60": {
    id: "4k60",
    label: "4K 60",
    resolution: { width: 3840, height: 2160, frameRate: 60 },
    encoding: { maxBitrate: 12_000_000, maxFramerate: 60 },
  },
};

export const DEFAULT_CAMERA_QUALITY: CameraQualityId = "720p30";
export const DEFAULT_SCREEN_QUALITY: ScreenQualityId = "1080p30";
export const DEFAULT_SHARE_AUDIO = false;

const STORAGE_KEY = "rps.voice.mediaQuality.v1";

export type MediaQualityPrefs = {
  cameraQuality: CameraQualityId;
  screenQuality: ScreenQualityId;
  shareAudio: boolean;
};

function isCameraQualityId(value: unknown): value is CameraQualityId {
  return value === "720p30" || value === "1080p30";
}

function isScreenQualityId(value: unknown): value is ScreenQualityId {
  return value === "1080p30" || value === "4k60";
}

export function defaultMediaQualityPrefs(): MediaQualityPrefs {
  return {
    cameraQuality: DEFAULT_CAMERA_QUALITY,
    screenQuality: DEFAULT_SCREEN_QUALITY,
    shareAudio: DEFAULT_SHARE_AUDIO,
  };
}

export function readMediaQualityPrefs(): MediaQualityPrefs {
  const fallback = defaultMediaQualityPrefs();
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MediaQualityPrefs>;
    return {
      cameraQuality: isCameraQualityId(parsed.cameraQuality)
        ? parsed.cameraQuality
        : fallback.cameraQuality,
      screenQuality: isScreenQualityId(parsed.screenQuality)
        ? parsed.screenQuality
        : fallback.screenQuality,
      shareAudio:
        typeof parsed.shareAudio === "boolean"
          ? parsed.shareAudio
          : fallback.shareAudio,
    };
  } catch {
    return fallback;
  }
}

export function writeMediaQualityPrefs(prefs: MediaQualityPrefs) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore quota / private mode */
  }
}

export function cameraPreset(id: CameraQualityId): CameraQualityPreset {
  return CAMERA_QUALITY_PRESETS[id];
}

export function screenPreset(id: ScreenQualityId): ScreenQualityPreset {
  return SCREEN_QUALITY_PRESETS[id];
}
