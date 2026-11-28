"use client";

import { useCallback, useEffect, useState } from "react";
import {
  defaultMediaQualityPrefs,
  readMediaQualityPrefs,
  writeMediaQualityPrefs,
  type CameraQualityId,
  type MediaQualityPrefs,
  type ScreenQualityId,
} from "@/lib/livekit/mediaQualityPrefs";

export function useMediaQualityPrefs() {
  const [prefs, setPrefs] = useState<MediaQualityPrefs>(defaultMediaQualityPrefs);

  useEffect(() => {
    setPrefs(readMediaQualityPrefs());
  }, []);

  const update = useCallback((patch: Partial<MediaQualityPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      writeMediaQualityPrefs(next);
      return next;
    });
  }, []);

  const setCameraQuality = useCallback(
    (cameraQuality: CameraQualityId) => update({ cameraQuality }),
    [update],
  );

  const setScreenQuality = useCallback(
    (screenQuality: ScreenQualityId) => update({ screenQuality }),
    [update],
  );

  const setShareAudio = useCallback(
    (shareAudio: boolean) => update({ shareAudio }),
    [update],
  );

  return {
    prefs,
    setCameraQuality,
    setScreenQuality,
    setShareAudio,
  };
}
