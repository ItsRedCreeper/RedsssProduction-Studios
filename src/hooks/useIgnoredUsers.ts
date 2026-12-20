"use client";

import { useCallback, useEffect, useId, useMemo, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import {
  ignoreUser as ignoreUserRpc,
  loadIgnoredIds,
  unignoreUser as unignoreUserRpc,
} from "@/lib/ignoring";

const IGNORED_CHANGED_EVENT = "redsss-ignored-changed";

export function notifyIgnoredChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(IGNORED_CHANGED_EVENT));
}

type Snapshot = {
  ids: string[];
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

function emit() {
  for (const listener of listeners) listener();
}

function setSnapshot(next: Snapshot) {
  snapshot = next;
  emit();
}

async function refreshIgnored(userId: string) {
  if (loadPromise) {
    dirtyWhileLoading = true;
    return loadPromise;
  }
  const generation = ++loadGeneration;
  loadPromise = (async () => {
    do {
      dirtyWhileLoading = false;
      const { ids: next, error } = await loadIgnoredIds();
      if (generation !== loadGeneration) return;
      if (snapshot.userId !== userId) return;
      // Fail closed: keep prior ids on error so a 504 does not unhide everyone.
      // A failed first load stays loading and retries so ignored DMs stay hidden.
      if (error) {
        if (snapshot.loading) {
          window.setTimeout(() => {
            if (snapshot.userId === userId && snapshot.loading) {
              void refreshIgnored(userId);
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
      void refreshIgnored(snapshot.userId);
    }
  });
  return loadPromise;
}

let bootTimer: number | null = null;

function ensureIgnoredStore(userId: string | null) {
  if (typeof window === "undefined") return;
  if (bootTimer) {
    window.clearTimeout(bootTimer);
    bootTimer = null;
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

  bootTimer = window.setTimeout(() => {
    bootTimer = null;
    void refreshIgnored(userId);

    if (realtimeChannel) {
      const supabase = createClient();
      void supabase.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
    const supabase = createClient();
    realtimeChannel = supabase
      .channel(`ignored-users:shared:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ignored_users",
          filter: `ignorer_id=eq.${userId}`,
        },
        () => {
          void refreshIgnored(userId);
        },
      )
      .subscribe();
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

/** Live set of user IDs the current user has ignored. Shared across mounts. */
export function useIgnoredUsers() {
  const { user } = useCurrentProfile();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    ensureIgnoredStore(user?.id ?? null);
  }, [user?.id]);

  useEffect(() => {
    function onChanged() {
      const id = snapshot.userId;
      if (id) void refreshIgnored(id);
    }
    window.addEventListener(IGNORED_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(IGNORED_CHANGED_EVENT, onChanged);
  }, []);

  useId();

  const ignoredSet = useMemo(() => new Set(state.ids), [state.ids]);

  const isIgnored = useCallback(
    (userId: string | null | undefined) =>
      !!userId && ignoredSet.has(userId),
    [ignoredSet],
  );

  const refresh = useCallback(async () => {
    const id = user?.id;
    if (!id) {
      setSnapshot({ ids: [], loading: false, userId: null });
      return;
    }
    await refreshIgnored(id);
  }, [user?.id]);

  const ignoreUser = useCallback(async (targetId: string) => {
    const { error } = await ignoreUserRpc(targetId);
    if (!error) {
      if (snapshot.userId) {
        setSnapshot({
          ...snapshot,
          ids: snapshot.ids.includes(targetId)
            ? snapshot.ids
            : [...snapshot.ids, targetId],
        });
      }
      notifyIgnoredChanged();
    }
    return { error };
  }, []);

  const unignoreUser = useCallback(async (targetId: string) => {
    const { error } = await unignoreUserRpc(targetId);
    if (!error) {
      if (snapshot.userId) {
        setSnapshot({
          ...snapshot,
          ids: snapshot.ids.filter((id) => id !== targetId),
        });
      }
      notifyIgnoredChanged();
    }
    return { error };
  }, []);

  return {
    ignoredIds: state.ids,
    ignoredSet,
    isIgnored,
    ignoreUser,
    unignoreUser,
    refresh,
    loading: state.loading,
  };
}
