"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  defaultMediaQualityPrefs,
  readMediaQualityPrefs,
  writeMediaQualityPrefs,
  type CameraQualityId,
  type MediaQualityPrefs,
  type ScreenQualityId,
} from "@/lib/livekit/mediaQualityPrefs";

const QUALITY_EVENT = "redsss-media-quality-changed";

let snapshot: MediaQualityPrefs = defaultMediaQualityPrefs();
let hydrated = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  snapshot = readMediaQualityPrefs();
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

function getSnapshot() {
  hydrate();
  return snapshot;
}

function getServerSnapshot() {
  return defaultMediaQualityPrefs();
}

function writePrefs(next: MediaQualityPrefs) {
  snapshot = next;
  writeMediaQualityPrefs(next);
  emit();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(QUALITY_EVENT));
  }
}

export function useMediaQualityPrefs() {
  const prefs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    hydrate();
    emit();
    function onStorage() {
      snapshot = readMediaQualityPrefs();
      emit();
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener(QUALITY_EVENT, onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(QUALITY_EVENT, onStorage);
    };
  }, []);

  const update = useCallback((patch: Partial<MediaQualityPrefs>) => {
    writePrefs({ ...getSnapshot(), ...patch });
  }, []);

  const setCameraQuality = useCallback(
    (cameraQuality: CameraQualityId) => update({ cameraQuality }),
    [update],
  );

  const setScreenQuality = useCallback(
    (screenQuality: ScreenQualityId) => update({ screenQuality }),
    [update],
  );

  return {
    prefs,
    setCameraQuality,
    setScreenQuality,
  };
}
