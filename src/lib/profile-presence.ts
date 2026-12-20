import { createClient } from "@/lib/supabase/client";

export type ProfilePresence = {
  id: string;
  status: string;
  status_text: string | null;
  last_seen_at: string | null;
  manual_status: string | null;
  manual_status_expires_at: string | null;
  status_text_expires_at: string | null;
};

const EMPTY_PRESENCE: Omit<ProfilePresence, "id"> = {
  status: "offline",
  status_text: null,
  last_seen_at: null,
  manual_status: "offline",
  manual_status_expires_at: null,
  status_text_expires_at: null,
};

export async function loadProfilePresence(ids: string[]) {
  const loaded = await loadProfilePresenceResult(ids);
  return loaded.map;
}

export async function loadProfilePresenceResult(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, ProfilePresence>();
  if (unique.length === 0) return { map, error: null as string | null };
  const supabase = createClient();
  const { data, error } = await supabase.rpc("get_profile_presence", {
    p_user_ids: unique,
  });
  if (error) return { map, error: error.message };
  for (const row of data ?? []) {
    map.set(row.id, {
      id: row.id,
      status: row.status ?? "offline",
      status_text: row.status_text ?? null,
      last_seen_at: row.last_seen_at ?? null,
      manual_status: row.manual_status ?? null,
      manual_status_expires_at: row.manual_status_expires_at ?? null,
      status_text_expires_at: row.status_text_expires_at ?? null,
    });
  }
  return { map, error: null as string | null };
}

export function presenceOrOffline(
  map: Map<string, ProfilePresence>,
  id: string,
): Omit<ProfilePresence, "id"> {
  const row = map.get(id);
  if (!row) return EMPTY_PRESENCE;
  return {
    status: row.status,
    status_text: row.status_text,
    last_seen_at: row.last_seen_at,
    manual_status: row.manual_status,
    manual_status_expires_at: row.manual_status_expires_at,
    status_text_expires_at: row.status_text_expires_at,
  };
}
