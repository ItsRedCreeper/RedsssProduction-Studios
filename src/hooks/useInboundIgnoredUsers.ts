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
let bootTimer: number | null = null;
let pollTimer: number | null = null;
let wakeBound = false;

function emit() {
  for (const listener of listeners) listener();
}

function setSnapshot(next: Snapshot) {
  snapshot = next;
  emit();
}

async function refreshInboundIgnores(userId: string) {
  const generation = ++loadGeneration;
  const supabase = createClient();
  const { data, error } = await supabase.rpc("list_inbound_ignorers");
  if (generation !== loadGeneration) return;
  if (snapshot.userId !== userId) return;
  if (error) {
    window.setTimeout(() => {
      if (snapshot.userId === userId && !snapshot.ready) {
        void refreshInboundIgnores(userId);
      }
    }, 1000);
    return;
  }
  setSnapshot({
    ids: Array.isArray(data) ? data : [],
    userId,
    ready: true,
  });
}

function ensureInboundIgnoreStore(userId: string | null) {
  if (typeof window === "undefined") return;
  if (bootTimer) {
    window.clearTimeout(bootTimer);
    bootTimer = null;
  }
  if (pollTimer) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  if (!userId) {
    startedForUser = null;
    loadGeneration += 1;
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

  bootTimer = window.setTimeout(() => {
    bootTimer = null;
    void refreshInboundIgnores(userId);
    pollTimer = window.setInterval(() => {
      void refreshInboundIgnores(userId);
    }, 4_000);
  }, 400);
  bindInboundIgnoreWake();
}

function bindInboundIgnoreWake() {
  if (wakeBound || typeof window === "undefined") return;
  wakeBound = true;
  function onWake() {
    const id = snapshot.userId;
    if (!id) return;
    if (document.visibilityState === "hidden" || !navigator.onLine) return;
    void refreshInboundIgnores(id);
  }
  window.addEventListener("online", onWake);
  document.addEventListener("visibilitychange", onWake);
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

/** People who have ignored the current user. ignored_users SELECT cannot see those rows. */
export function useInboundIgnoredUsers() {
  const { user } = useCurrentProfile();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    ensureInboundIgnoreStore(user?.id ?? null);
  }, [user?.id]);

  useId();

  return {
    inboundIgnoredIds: state.ids,
    inboundIgnoreReady: state.ready,
  };
}
