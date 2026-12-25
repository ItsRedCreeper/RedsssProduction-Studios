"use client";

import { useEffect, useId, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";

type Snapshot = {
  ids: string[];
  userId: string | null;
  /** False until the first successful load for the current user. */
  ready: boolean;
};

let snapshot: Snapshot = { ids: [], userId: null, ready: false };
const listeners = new Set<() => void>();
let startedForUser: string | null = null;
let loadGeneration = 0;
let realtimeChannel: ReturnType<ReturnType<typeof createClient>["channel"]> | null =
  null;
let bootTimer: number | null = null;
let lastResubscribeAt = 0;
let remountTimer: number | null = null;
let wakeBound = false;

function emit() {
  for (const listener of listeners) listener();
}

function setSnapshot(next: Snapshot) {
  snapshot = next;
  emit();
}

async function refreshInbound(userId: string) {
  const generation = ++loadGeneration;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("blocked_users")
    .select("blocker_id")
    .eq("blocked_id", userId);
  if (generation !== loadGeneration) return;
  if (snapshot.userId !== userId) return;
  if (error) {
    // Fail closed: keep the list unloaded so hidden peers stay hidden.
    window.setTimeout(() => {
      if (snapshot.userId === userId && !snapshot.ready) void refreshInbound(userId);
    }, 1000);
    return;
  }
  setSnapshot({
    ids: (data ?? []).map((row) => row.blocker_id),
    userId,
    ready: true,
  });
}

function subscribeInboundChannel(userId: string) {
  if (realtimeChannel) {
    const supabase = createClient();
    void supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  const supabase = createClient();
  realtimeChannel = supabase
    .channel(`blocked-users:inbound:${userId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "blocked_users",
        filter: `blocked_id=eq.${userId}`,
      },
      () => {
        void refreshInbound(userId);
      },
    )
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        remountInboundChannel(userId);
      }
    });
}

function remountInboundChannel(userId: string) {
  if (snapshot.userId !== userId) return;
  void refreshInbound(userId);
  const now = Date.now();
  if (now - lastResubscribeAt < 5_000) {
    if (remountTimer == null) {
      remountTimer = window.setTimeout(() => {
        remountTimer = null;
        if (snapshot.userId === userId) remountInboundChannel(userId);
      }, 5_000 - (now - lastResubscribeAt));
    }
    return;
  }
  lastResubscribeAt = now;
  subscribeInboundChannel(userId);
}

function bindInboundWake() {
  if (wakeBound || typeof window === "undefined") return;
  wakeBound = true;
  function onWake() {
    const id = snapshot.userId;
    if (!id) return;
    if (document.visibilityState === "hidden" || !navigator.onLine) return;
    remountInboundChannel(id);
  }
  window.addEventListener("online", onWake);
  document.addEventListener("visibilitychange", onWake);
}

function ensureInboundStore(userId: string | null) {
  if (typeof window === "undefined") return;
  if (bootTimer) {
    window.clearTimeout(bootTimer);
    bootTimer = null;
  }
  if (remountTimer) {
    window.clearTimeout(remountTimer);
    remountTimer = null;
  }
  if (!userId) {
    startedForUser = null;
    loadGeneration += 1;
    if (realtimeChannel) {
      const supabase = createClient();
      void supabase.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
    setSnapshot({ ids: [], userId: null, ready: false });
    return;
  }
  if (startedForUser === userId) return;
  startedForUser = userId;
  setSnapshot({
    ids: snapshot.userId === userId ? snapshot.ids : [],
    userId,
    ready: snapshot.userId === userId ? snapshot.ready : false,
  });
  bindInboundWake();

  bootTimer = window.setTimeout(() => {
    bootTimer = null;
    void refreshInbound(userId);
    subscribeInboundChannel(userId);
  }, 400);
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

function getSnapshot() {
  return snapshot;
}

const serverSnapshot: Snapshot = { ids: [], userId: null, ready: false };

function getServerSnapshot() {
  return serverSnapshot;
}

/** People who have blocked the current user. Used to hide their presence. */
export function useInboundBlockedUsers() {
  const { user } = useCurrentProfile();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    ensureInboundStore(user?.id ?? null);
  }, [user?.id]);

  useId();

  return {
    inboundBlockedIds: state.ids,
    inboundReady: state.ready,
    hidesPresence: (userId: string | null | undefined) =>
      !!userId &&
      userId !== user?.id &&
      (!state.ready || state.ids.includes(userId)),
  };
}
