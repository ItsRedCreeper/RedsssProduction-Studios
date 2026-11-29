# Cursor Status

**Last updated:** 2026-11-28 (sticky video-only after audio NotReadableError)

## Latest user log

```
getDisplayMedia threw name=NotReadableError message=Could not start audio source
constraints={"video":{"displaySurface":"browser"},"audio":true,"systemAudio":"exclude"}
audio-related failure — armed video-only for next Share click
```

So even the tab-oriented request failed after the picker. That almost always means Chrome took the **WASAPI loopback** path (Window / Entire Screen / window audio), which breaks on many Windows output devices (especially 7.1 headsets). True **Chrome Tab + Share tab audio** does not use that loopback and can still work.

## App behavior now

1. First Share: try tab-oriented audio (`displaySurface: browser`, `systemAudio: exclude`, `monitorTypeSurfaces: exclude`)
2. On `NotReadableError`: sticky **video-only** for the rest of the session + toast with stereo-device / tab-audio guidance
3. Next Share clicks: single video picker (works)
4. Reload page to try audio again

## How to get shared audio on this PC

| Goal | What to do |
| --- | --- |
| Browser tab sound | Share → **Chrome Tab** → enable **Share tab audio** → Share |
| Game / whole PC sound | Set Windows default playback to a **stereo** device (speakers, “Chat” headset endpoint, or disable 7.1), then share Entire Screen with system audio — Chrome cannot loopback many 7.1 devices |

## Localhost health
**Healthy**

## Blockers
- System/window audio is a Chrome + Windows device limitation when loopback fails — not fixable in app code beyond video fallback and guidance
