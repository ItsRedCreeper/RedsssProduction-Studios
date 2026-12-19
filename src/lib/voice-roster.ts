import { createClient } from "@/lib/supabase/client";
import type { VoiceState } from "@/components/messenger/types";

export const VOICE_ROSTER_EVENT = "roster";

export type VoiceRosterPayload =
  | { type: "upsert"; state: VoiceState }
  | {
      type: "remove";
      user_id: string;
      server_id: string;
      channel_id?: string | null;
    };

export function voiceRosterTopic(channelId: string) {
  return `voice-roster:${channelId}`;
}

function matchRosterChannel(
  ch: { topic?: string; subTopic?: string },
  topic: string,
) {
  const t = ch.topic ?? "";
  const sub = ch.subTopic ?? "";
  return sub === topic || t === topic || t === `realtime:${topic}`;
}

/**
 * Fan out join/leave/mute so other clients update before postgres_changes + REST.
 *
 * Never removeChannel on this topic — supabase-js reuses RealtimeChannel by topic,
 * so tearing one down kills MessengerShell's listener (and can disturb speaking/rtc).
 */
export async function publishVoiceRoster(
  serverId: string,
  payload: VoiceRosterPayload,
) {
  if (!serverId) return;
  const channelId =
    payload.type === "upsert" ? payload.state.channel_id : payload.channel_id;
  if (!channelId) return;
  const topic = voiceRosterTopic(channelId);
  const supabase = createClient();
  let channel = supabase
    .getChannels()
    .find((ch) => matchRosterChannel(ch, topic));

  if (!channel) {
    // channel() reuses by topic if MessengerShell already opened it.
    channel = supabase.channel(topic, {
      config: { private: true, broadcast: { self: true } },
    });
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => resolve(), 600);
      channel!.subscribe((status) => {
        if (
          status === "SUBSCRIBED" ||
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT"
        ) {
          window.clearTimeout(timer);
          resolve();
        }
      });
    });
  }

  try {
    // Members without View Channel still share this server topic. Send only
    // the identity needed to refetch voice_states under row security.
    const safePayload: VoiceRosterPayload =
      payload.type === "upsert"
        ? {
            type: "upsert",
            state: {
              user_id: payload.state.user_id,
              server_id: payload.state.server_id,
              channel_id: "",
              muted: false,
              deafened: false,
              camera_on: false,
              screen_on: false,
              speaking: false,
              updated_at: payload.state.updated_at,
            },
          }
        : {
            type: "remove",
            user_id: payload.user_id,
            server_id: payload.server_id,
          };
    await channel.send({
      type: "broadcast",
      event: VOICE_ROSTER_EVENT,
      payload: safePayload,
    });
  } catch {
    /* postgres_changes remains the fallback */
  }
}
