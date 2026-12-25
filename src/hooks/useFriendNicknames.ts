"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { createClient } from "@/lib/supabase/client";
import {
  loadFriendNicknames,
  setFriendNickname as setNicknameRpc,
  type NicknameMap,
} from "@/lib/nicknames";

const NICKNAMES_CHANGED_EVENT = "redsss-nicknames-changed";

export function notifyNicknamesChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(NICKNAMES_CHANGED_EVENT));
}

export function useFriendNicknames() {
  const { user } = useCurrentProfile();
  const viewerId = user?.id ?? null;
  const [map, setMap] = useState<NicknameMap>({});
  const [loading, setLoading] = useState(true);
  const reqRef = useRef(0);
  const viewerRef = useRef<string | null>(viewerId);
  viewerRef.current = viewerId;
  const lastNicknameResubAtRef = useRef(0);
  const [nicknameEpoch, setNicknameEpoch] = useState(0);

  const refresh = useCallback(async () => {
    const uid = viewerRef.current;
    const reqId = ++reqRef.current;
    if (!uid) {
      setMap({});
      setLoading(false);
      return;
    }
    const { map: next, error } = await loadFriendNicknames();
    if (reqId !== reqRef.current || viewerRef.current !== uid) return;
    if (!error) setMap(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    reqRef.current += 1;
    setMap({});
    if (!viewerId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    // Defer past messenger server/message boot (avoids PostgREST 504 stampede).
    const boot = window.setTimeout(() => {
      void refresh();
    }, 400);
    function onChanged() {
      void refresh();
    }
    window.addEventListener(NICKNAMES_CHANGED_EVENT, onChanged);
    const supabase = createClient();
    const channel = supabase
      .channel(`friend-nicknames:${viewerId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "friend_nicknames",
          filter: `user_id=eq.${viewerId}`,
        },
        () => {
          void refresh();
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void refresh();
          const now = Date.now();
          if (now - lastNicknameResubAtRef.current < 5_000) return;
          lastNicknameResubAtRef.current = now;
          setNicknameEpoch((n) => n + 1);
        }
      });
    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      void refresh();
      const now = Date.now();
      if (now - lastNicknameResubAtRef.current < 5_000) return;
      lastNicknameResubAtRef.current = now;
      setNicknameEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      reqRef.current += 1;
      window.clearTimeout(boot);
      window.removeEventListener(NICKNAMES_CHANGED_EVENT, onChanged);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [viewerId, refresh, nicknameEpoch]);

  const nicknameFor = useCallback(
    (userId: string | null | undefined) =>
      userId ? map[userId] ?? null : null,
    [map],
  );

  const setNickname = useCallback(async (friendId: string, nickname: string) => {
    const { error } = await setNicknameRpc(friendId, nickname);
    if (!error) {
      const cleaned = nickname.trim();
      setMap((prev) => {
        const next = { ...prev };
        if (!cleaned) delete next[friendId];
        else next[friendId] = cleaned;
        return next;
      });
      notifyNicknamesChanged();
    }
    return { error };
  }, []);

  return useMemo(
    () => ({
      nicknames: map,
      nicknameFor,
      setNickname,
      refresh,
      loading,
    }),
    [map, nicknameFor, setNickname, refresh, loading],
  );
}
