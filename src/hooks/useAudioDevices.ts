"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

const INPUT_KEY = "redsss-voice-input-device";
const OUTPUT_KEY = "redsss-voice-output-device";
const INPUT_VOL_KEY = "redsss-voice-input-volume";
const OUTPUT_VOL_KEY = "redsss-voice-output-volume";

export type AudioDeviceChoice = {
  deviceId: string;
  label: string;
};

function readStored(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function readVolume(key: string, fallback = 1) {
  const raw = readStored(key);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

export function isVirtualAudioLabel(label: string) {
  return /virtual|oculus|vb-?audio|cable|stereo mix|what.?u.?hear|obs.*virtual/i.test(
    label,
  );
}

/** Prefer a real hardware mic over Windows "default" aliases that point at virtual devices. */
export function pickPreferredInputDevice(devices: AudioDeviceChoice[]) {
  if (devices.length === 0) return "";
  const concrete = devices.filter(
    (device) => device.deviceId !== "default" && device.deviceId !== "communications",
  );
  const real = concrete.filter((device) => !isVirtualAudioLabel(device.label));
  if (real[0]) return real[0].deviceId;
  if (concrete[0]) return concrete[0].deviceId;
  return devices[0]?.deviceId ?? "";
}

function resolveSelection(
  stored: string,
  devices: AudioDeviceChoice[],
  kind: "input" | "output",
): string {
  if (stored && devices.some((device) => device.deviceId === stored)) {
    return stored;
  }
  // First-time only: skip virtual defaults when possible.
  if (kind === "input") return pickPreferredInputDevice(devices);
  const browserDefault = devices.find((device) => device.deviceId === "default");
  if (browserDefault) return browserDefault.deviceId;
  return devices[0]?.deviceId ?? "";
}

const AUDIO_PREFS_EVENT = "redsss-audio-prefs-changed";

type AudioPrefsSnapshot = {
  inputDeviceId: string;
  outputDeviceId: string;
  inputVolume: number;
  outputVolume: number;
  hydrated: boolean;
};

let audioPrefs: AudioPrefsSnapshot = {
  inputDeviceId: "",
  outputDeviceId: "",
  inputVolume: 1,
  outputVolume: 1,
  hydrated: false,
};
const audioPrefsListeners = new Set<() => void>();

function emitAudioPrefs() {
  for (const listener of audioPrefsListeners) listener();
}

function hydrateAudioPrefs() {
  if (audioPrefs.hydrated || typeof window === "undefined") return;
  audioPrefs = {
    inputDeviceId: readStored(INPUT_KEY),
    outputDeviceId: readStored(OUTPUT_KEY),
    inputVolume: readVolume(INPUT_VOL_KEY, 1),
    outputVolume: readVolume(OUTPUT_VOL_KEY, 1),
    hydrated: true,
  };
}

function subscribeAudioPrefs(onStoreChange: () => void) {
  audioPrefsListeners.add(onStoreChange);
  return () => {
    audioPrefsListeners.delete(onStoreChange);
  };
}

function getAudioPrefsSnapshot() {
  hydrateAudioPrefs();
  return audioPrefs;
}

const serverAudioPrefs: AudioPrefsSnapshot = {
  inputDeviceId: "",
  outputDeviceId: "",
  inputVolume: 1,
  outputVolume: 1,
  hydrated: false,
};

function getServerAudioPrefsSnapshot() {
  return serverAudioPrefs;
}

function writeAudioPrefs(patch: Partial<AudioPrefsSnapshot>) {
  hydrateAudioPrefs();
  audioPrefs = { ...audioPrefs, ...patch, hydrated: true };
  emitAudioPrefs();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUDIO_PREFS_EVENT));
  }
}

export function useAudioDevices() {
  const [inputs, setInputs] = useState<AudioDeviceChoice[]>([]);
  const [outputs, setOutputs] = useState<AudioDeviceChoice[]>([]);
  const prefs = useSyncExternalStore(
    subscribeAudioPrefs,
    getAudioPrefsSnapshot,
    getServerAudioPrefsSnapshot,
  );
  const [ready, setReady] = useState(false);

  useEffect(() => {
    hydrateAudioPrefs();
    emitAudioPrefs();
    function onStorage() {
      audioPrefs = {
        inputDeviceId: readStored(INPUT_KEY),
        outputDeviceId: readStored(OUTPUT_KEY),
        inputVolume: readVolume(INPUT_VOL_KEY, 1),
        outputVolume: readVolume(OUTPUT_VOL_KEY, 1),
        hydrated: true,
      };
      emitAudioPrefs();
    }
    function onPrefsEvent() {
      emitAudioPrefs();
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener(AUDIO_PREFS_EVENT, onPrefsEvent);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(AUDIO_PREFS_EVENT, onPrefsEvent);
    };
  }, []);

  const refresh = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      setInputs([]);
      setOutputs([]);
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const nextInputs = devices
        .filter((device) => device.kind === "audioinput")
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Microphone ${index + 1}`,
        }));
      const nextOutputs = devices
        .filter((device) => device.kind === "audiooutput")
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Speaker ${index + 1}`,
        }));
      setInputs(nextInputs);
      setOutputs(nextOutputs);

      const currentInput = getAudioPrefsSnapshot().inputDeviceId;
      const storedInput = readStored(INPUT_KEY);
      if (storedInput && nextInputs.some((device) => device.deviceId === storedInput)) {
        if (storedInput !== currentInput) writeAudioPrefs({ inputDeviceId: storedInput });
      } else if (storedInput) {
        const next = resolveSelection("", nextInputs, "input");
        writeAudioPrefs({ inputDeviceId: next || storedInput });
      } else {
        const next = resolveSelection("", nextInputs, "input");
        if (next) writeStored(INPUT_KEY, next);
        writeAudioPrefs({ inputDeviceId: next || currentInput });
      }
      const currentOutput = getAudioPrefsSnapshot().outputDeviceId;
      const storedOutput = readStored(OUTPUT_KEY);
      if (
        storedOutput &&
        nextOutputs.some((device) => device.deviceId === storedOutput)
      ) {
        if (storedOutput !== currentOutput) {
          writeAudioPrefs({ outputDeviceId: storedOutput });
        }
      } else if (storedOutput) {
        const next = resolveSelection("", nextOutputs, "output");
        writeAudioPrefs({ outputDeviceId: next || storedOutput });
      } else {
        const next = resolveSelection("", nextOutputs, "output");
        if (next) writeStored(OUTPUT_KEY, next);
        writeAudioPrefs({ outputDeviceId: next || currentOutput });
      }
      setReady(true);
    } catch {
      setInputs([]);
      setOutputs([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
    if (!navigator.mediaDevices?.addEventListener) return;
    const onChange = () => void refresh();
    navigator.mediaDevices.addEventListener("devicechange", onChange);
    return () => navigator.mediaDevices.removeEventListener("devicechange", onChange);
  }, [refresh]);

  const setInputDeviceId = useCallback((deviceId: string) => {
    writeStored(INPUT_KEY, deviceId);
    writeAudioPrefs({ inputDeviceId: deviceId });
  }, []);

  const setOutputDeviceId = useCallback((deviceId: string) => {
    writeStored(OUTPUT_KEY, deviceId);
    writeAudioPrefs({ outputDeviceId: deviceId });
  }, []);

  const setInputVolume = useCallback((value: number) => {
    const next = Math.min(1, Math.max(0, value));
    writeStored(INPUT_VOL_KEY, String(next));
    writeAudioPrefs({ inputVolume: next });
  }, []);

  const setOutputVolume = useCallback((value: number) => {
    const next = Math.min(1, Math.max(0, value));
    writeStored(OUTPUT_VOL_KEY, String(next));
    writeAudioPrefs({ outputVolume: next });
  }, []);

  return useMemo(
    () => ({
      ready: ready && prefs.hydrated,
      inputs,
      outputs,
      inputDeviceId: prefs.inputDeviceId,
      outputDeviceId: prefs.outputDeviceId,
      inputVolume: prefs.inputVolume,
      outputVolume: prefs.outputVolume,
      setInputDeviceId,
      setOutputDeviceId,
      setInputVolume,
      setOutputVolume,
      refresh,
    }),
    [
      ready,
      prefs,
      inputs,
      outputs,
      setInputDeviceId,
      setOutputDeviceId,
      setInputVolume,
      setOutputVolume,
      refresh,
    ],
  );
}
