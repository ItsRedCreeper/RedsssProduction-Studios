"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { Tables } from "@/lib/supabase/database.types";
import { loadProfilePresenceResult } from "@/lib/profile-presence";

export type CurrentProfile = Tables<"profiles">;

export const PROFILE_UPDATED_EVENT = "redsss-profile-updated";
const PROFILE_UPDATED_CHANNEL = "redsss-profile-updated";

export function notifyProfileUpdated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
  try {
    const channel = new BroadcastChannel(PROFILE_UPDATED_CHANNEL);
    channel.postMessage("updated");
    channel.close();
  } catch {
    /* BroadcastChannel can be unavailable in some embeds. */
  }
}

type Snapshot = {
  user: User | null;
  profile: CurrentProfile | null;
  loading: boolean;
};

const serverSnapshot: Snapshot = {
  user: null,
  profile: null,
  loading: true,
};

let snapshot: Snapshot = serverSnapshot;
const listeners = new Set<() => void>();
let started = false;
let profileInflight: Promise<void> | null = null;
let profileUserId: string | null = null;
let profileFetchGen = 0;

function emit() {
  for (const listener of listeners) listener();
}

function setSnapshot(next: Snapshot) {
  snapshot = next;
  emit();
}

async function fetchProfile(userId: string) {
  if (profileInflight && profileUserId === userId) return profileInflight;
  profileUserId = userId;
  const generation = ++profileFetchGen;
  profileInflight = (async () => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("profiles")
      .select(
        "id, username, avatar_url, created_at, bio, banner_url, banner_color, profile_tags",
      )
      .eq("id", userId)
      .maybeSingle();
    if (snapshot.user?.id !== userId || generation !== profileFetchGen) return;
    if (error) {
      // A failed profile read must not hide the signed-in account chip.
      if (snapshot.profile?.id === userId) {
        setSnapshot({ ...snapshot, loading: false });
      }
      window.setTimeout(() => {
        if (snapshot.user?.id === userId) void fetchProfile(userId);
      }, 800);
      return;
    }
    if (!data) {
      setSnapshot({ ...snapshot, profile: null, loading: false });
      return;
    }
    const loaded = await loadProfilePresenceResult([userId]);
    if (snapshot.user?.id !== userId || generation !== profileFetchGen) return;
    if (loaded.error) {
      // A failed presence read must not invent Online or rewrite Invisible.
      if (snapshot.profile?.id === userId) {
        setSnapshot({ ...snapshot, loading: false });
        return;
      }
      window.setTimeout(() => {
        if (snapshot.user?.id === userId && !snapshot.profile) {
          void fetchProfile(userId);
        }
      }, 800);
      return;
    }
    const presence = loaded.map.get(userId);
    setSnapshot({
      ...snapshot,
      profile: {
        ...data,
        status: presence?.status ?? snapshot.profile?.status ?? "offline",
        status_text: presence?.status_text ?? null,
        last_seen_at: presence?.last_seen_at ?? null,
        manual_status:
          presence?.manual_status ?? snapshot.profile?.manual_status ?? "offline",
        manual_status_expires_at: presence?.manual_status_expires_at ?? null,
        status_text_expires_at: presence?.status_text_expires_at ?? null,
      },
      loading: false,
    });
  })().finally(() => {
    if (generation === profileFetchGen) profileInflight = null;
  });
  return profileInflight;
}

function applyUser(nextUser: User | null) {
  const prev = snapshot.user;
  const sameUser = prev?.id === nextUser?.id;
  const keepUserRef =
    sameUser &&
    prev?.email === nextUser?.email &&
    prev?.updated_at === nextUser?.updated_at &&
    (prev?.identities?.length ?? 0) === (nextUser?.identities?.length ?? 0);
  const resolvedUser = keepUserRef ? prev : nextUser;
  const resolvedProfile = sameUser ? snapshot.profile : null;
  if (
    snapshot.user !== resolvedUser ||
    snapshot.profile !== resolvedProfile ||
    snapshot.loading
  ) {
    setSnapshot({
      user: resolvedUser,
      profile: resolvedProfile,
      loading: false,
    });
  }
  if (nextUser && (!sameUser || !snapshot.profile)) {
    void fetchProfile(nextUser.id);
  }
}

function ensureStarted() {
  if (started || typeof window === "undefined") return;
  started = true;

  const supabase = createClient();

  // Local session first — avoids N parallel /auth/v1/user network calls when
  // Navbar, Voice, Call, Unread, Presence, and MessengerShell all mount.
  void supabase.auth.getSession().then(({ data: { session } }) => {
    if (snapshot.user) return;
    applyUser(session?.user ?? null);
  });

  supabase.auth.onAuthStateChange((_event, session) => {
    applyUser(session?.user ?? null);
  });

  function onUpdated() {
    const id = snapshot.user?.id;
    if (id) {
      // Force a refresh even if one just finished.
      profileUserId = null;
      profileFetchGen += 1;
      void fetchProfile(id);
    }
  }

  window.addEventListener(PROFILE_UPDATED_EVENT, onUpdated);
  window.addEventListener("focus", onUpdated);
  try {
    const channel = new BroadcastChannel(PROFILE_UPDATED_CHANNEL);
    channel.addEventListener("message", onUpdated);
  } catch {
    /* ignore */
  }
}

function subscribe(onStoreChange: () => void) {
  ensureStarted();
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

function getSnapshot() {
  return snapshot;
}

function getServerSnapshot() {
  return serverSnapshot;
}

export function useCurrentProfile() {
  const state = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const refreshProfile = useCallback(async (userId: string) => {
    profileUserId = null;
    await fetchProfile(userId);
  }, []);

  return {
    user: state.user,
    profile: state.profile,
    loading: state.loading,
    refreshProfile,
  };
}
