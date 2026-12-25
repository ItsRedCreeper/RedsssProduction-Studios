"use client";

import { useCallback, useEffect, useId, useMemo, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import {
  blockUser as blockUserRpc,
  loadBlockedIds,
  unblockUser as unblockUserRpc,
} from "@/lib/blocking";

const BLOCKED_CHANGED_EVENT = "redsss-blocked-changed";

export function notifyBlockedChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(BLOCKED_CHANGED_EVENT));
}

type Snapshot = {
  ids: string[];
  /** True until the first successful load for the current user finishes. */
  loading: boolean;
  userId: string | null;
};

let snapshot: Snapshot = { ids: [], loading: true, userId: null };
const listeners = new Set<() => void>();
let loadPromise: Promise<void> | null = null;
let loadGeneration = 0;
let dirtyWhileLoading = false;
let startedForUser: string | null = null;
let realtimeChannel: ReturnType<ReturnType<typeof createClient>["channel"]> | null =
  null;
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

async function refreshBlocked(userId: string) {
  if (loadPromise) {
    dirtyWhileLoading = true;
    return loadPromise;
  }
  const generation = ++loadGeneration;
  loadPromise = (async () => {
    do {
      dirtyWhileLoading = false;
      const { ids: next, error } = await loadBlockedIds();
      if (generation !== loadGeneration) return;
      if (snapshot.userId !== userId) return;
      // Fail closed: keep prior ids on error so a 504 does not unhide everyone.
      // A failed first load stays loading and retries so blocked DMs stay hidden.
      if (error) {
        if (snapshot.loading) {
          window.setTimeout(() => {
            if (snapshot.userId === userId && snapshot.loading) {
              void refreshBlocked(userId);
            }
          }, 1000);
          return;
        }
        setSnapshot({
          ids: snapshot.ids,
          loading: false,
          userId,
        });
        return;
      }
      setSnapshot({ ids: next, loading: false, userId });
    } while (dirtyWhileLoading && generation === loadGeneration);
  })().finally(() => {
    if (generation !== loadGeneration) return;
    loadPromise = null;
    if (dirtyWhileLoading && snapshot.userId) {
      void refreshBlocked(snapshot.userId);
    }
  });
  return loadPromise;
}

let bootTimer: number | null = null;

function subscribeBlockedChannel(userId: string) {
  if (realtimeChannel) {
    const supabase = createClient();
    void supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  const supabase = createClient();
  realtimeChannel = supabase
    .channel(`blocked-users:shared:${userId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "blocked_users",
        filter: `blocker_id=eq.${userId}`,
      },
      () => {
        void refreshBlocked(userId);
      },
    )
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        remountBlockedChannel(userId);
      }
    });
}

function remountBlockedChannel(userId: string) {
  if (snapshot.userId !== userId) return;
  void refreshBlocked(userId);
  const now = Date.now();
  if (now - lastResubscribeAt < 5_000) {
    if (remountTimer == null) {
      remountTimer = window.setTimeout(() => {
        remountTimer = null;
        if (snapshot.userId === userId) remountBlockedChannel(userId);
      }, 5_000 - (now - lastResubscribeAt));
    }
    return;
  }
  lastResubscribeAt = now;
  subscribeBlockedChannel(userId);
}

function bindBlockedWake() {
  if (wakeBound || typeof window === "undefined") return;
  wakeBound = true;
  function onWake() {
    const id = snapshot.userId;
    if (!id) return;
    if (document.visibilityState === "hidden" || !navigator.onLine) return;
    remountBlockedChannel(id);
  }
  window.addEventListener("online", onWake);
  document.addEventListener("visibilitychange", onWake);
}

function ensureBlockedStore(userId: string | null) {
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
    dirtyWhileLoading = false;
    loadPromise = null;
    if (realtimeChannel) {
      const supabase = createClient();
      void supabase.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
    setSnapshot({ ids: [], loading: false, userId: null });
    return;
  }
  if (startedForUser === userId) return;
  startedForUser = userId;
  loadGeneration += 1;
  dirtyWhileLoading = false;
  loadPromise = null;
  if (realtimeChannel) {
    const supabase = createClient();
    void supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  setSnapshot({
    ids: snapshot.userId === userId ? snapshot.ids : [],
    loading: true,
    userId,
  });
  bindBlockedWake();

  // Defer past messenger server/message boot (avoids PostgREST 504 stampede).
  bootTimer = window.setTimeout(() => {
    bootTimer = null;
    void refreshBlocked(userId);
    subscribeBlockedChannel(userId);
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

const serverSnapshot: Snapshot = { ids: [], loading: true, userId: null };

function getServerSnapshot() {
  return serverSnapshot;
}

/** Live set of user IDs the current user has blocked. Shared across mounts. */
export function useBlockedUsers() {
  const { user } = useCurrentProfile();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    ensureBlockedStore(user?.id ?? null);
  }, [user?.id]);

  useEffect(() => {
    function onChanged() {
      const id = snapshot.userId;
      if (id) void refreshBlocked(id);
    }
    window.addEventListener(BLOCKED_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(BLOCKED_CHANGED_EVENT, onChanged);
  }, []);

  // Keep a unique id available for any future per-instance needs without
  // creating duplicate realtime topics.
  useId();

  const blockedSet = useMemo(() => new Set(state.ids), [state.ids]);

  const isBlocked = useCallback(
    (userId: string | null | undefined) => {
      if (!userId) return false;
      return blockedSet.has(userId);
    },
    [blockedSet],
  );

  const refresh = useCallback(async () => {
    const id = user?.id;
    if (!id) {
      setSnapshot({ ids: [], loading: false, userId: null });
      return;
    }
    await refreshBlocked(id);
  }, [user?.id]);

  const blockUser = useCallback(async (targetId: string) => {
    const { error } = await blockUserRpc(targetId);
    if (!error) {
      if (snapshot.userId) {
        setSnapshot({
          ...snapshot,
          ids: snapshot.ids.includes(targetId)
            ? snapshot.ids
            : [...snapshot.ids, targetId],
        });
      }
      notifyBlockedChanged();
    }
    return { error };
  }, []);

  const unblockUser = useCallback(async (targetId: string) => {
    const { error } = await unblockUserRpc(targetId);
    if (!error) {
      if (snapshot.userId) {
        setSnapshot({
          ...snapshot,
          ids: snapshot.ids.filter((id) => id !== targetId),
        });
      }
      notifyBlockedChanged();
    }
    return { error };
  }, []);

  return {
    blockedIds: state.ids,
    blockedSet,
    isBlocked,
    loading: state.loading,
    refresh,
    blockUser,
    unblockUser,
  };
}
