"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Compass, Eye, Search, Sparkles, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import {
  serverInitials,
  serverInitialsClass,
} from "@/lib/server-initials";
import { ResizableSidebar } from "@/components/messenger/ResizableSidebar";
import type { Tables } from "@/lib/supabase/database.types";
import { serverAssetSrc } from "@/lib/server-asset";

type DiscoverPaneProps = {
  onJoined: (serverId: string) => void;
  onOpenServer: (serverId: string) => void;
  onPreviewServer: (serverId: string) => void;
  footer?: ReactNode;
  sidebarWidth: number;
  onSidebarResizeStart: (event: PointerEvent<HTMLElement>) => void;
};

type ServerStats = {
  member_count: number;
  online_count: number;
};

const CATEGORIES = [
  { id: "featured", label: "Featured", icon: Sparkles },
  { id: "all", label: "All Public", icon: Compass },
] as const;

export function DiscoverPane({
  onJoined,
  onOpenServer,
  onPreviewServer,
  footer,
  sidebarWidth,
  onSidebarResizeStart,
}: DiscoverPaneProps) {
  const { user } = useCurrentProfile();
  const [servers, setServers] = useState<Tables<"servers">[]>([]);
  const [statsById, setStatsById] = useState<Record<string, ServerStats>>({});
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [membershipReady, setMembershipReady] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("featured");
  const [loading, setLoading] = useState(true);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [discoverLiveEpoch, setDiscoverLiveEpoch] = useState(0);
  const lastDiscoverResubAtRef = useRef(0);

  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    let cancelled = false;
    let loadRequest = 0;
    let statsRequest = 0;
    let statsTimer: number | null = null;
    let listError: string | null = null;
    let statsError: string | null = null;
    setMembershipReady(false);

    async function refreshStats() {
      const requestId = ++statsRequest;
      const statsRes = await supabase.rpc("discover_server_stats");
      if (cancelled || requestId !== statsRequest) return;
      if (statsRes.error) {
        statsError = statsRes.error.message;
        setError(listError ?? statsError);
        return;
      }
      statsError = null;
      setError(listError);
      const nextStats: Record<string, ServerStats> = {};
      for (const row of statsRes.data ?? []) {
        nextStats[row.server_id] = {
          member_count: Number(row.member_count) || 0,
          online_count: Number(row.online_count) || 0,
        };
      }
      setStatsById(nextStats);
    }

    async function load(opts?: { silent?: boolean }) {
      if (!user) return;
      const requestId = ++loadRequest;
      if (!opts?.silent) {
        setLoading(true);
        setError(null);
      }

      const [publicRes, membershipRes] = await Promise.all([
        supabase
          .from("servers")
          .select("*")
          .eq("is_public", true)
          .order("created_at", { ascending: false }),
        supabase
          .from("server_members")
          .select("server_id")
          .eq("user_id", user.id),
      ]);

      if (cancelled || requestId !== loadRequest) return;

      if (publicRes.error) {
        listError = publicRes.error.message;
        setError(listError);
      } else {
        setServers(publicRes.data ?? []);
      }

      if (membershipRes.error) {
        listError = membershipRes.error.message;
        setError(listError);
      } else {
        setMemberIds((membershipRes.data ?? []).map((row) => row.server_id));
        setMembershipReady(true);
      }
      if (!publicRes.error && !membershipRes.error) {
        listError = null;
        setError(statsError);
      }
      await refreshStats();
      if (!cancelled && requestId === loadRequest) setLoading(false);
    }

    void load();

    let statsDebounce: number | null = null;
    function scheduleStatsRefresh() {
      if (statsDebounce) window.clearTimeout(statsDebounce);
      statsDebounce = window.setTimeout(() => {
        void refreshStats();
      }, 400);
    }

    const channel = supabase
      .channel(`discover-stats:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "server_members" },
        (payload) => {
          const row =
            payload.eventType === "DELETE"
              ? (payload.old as { user_id?: string; server_id?: string } | null)
              : (payload.new as { user_id?: string; server_id?: string } | null);
          if (row?.user_id === user.id && row.server_id) {
            if (payload.eventType === "DELETE") {
              setMemberIds((current) =>
                current.filter((id) => id !== row.server_id),
              );
              setJoiningId((current) =>
                current === row.server_id ? null : current,
              );
            } else if (payload.eventType === "INSERT" && row.server_id) {
              setMemberIds((current) =>
                current.includes(row.server_id!)
                  ? current
                  : [...current, row.server_id!],
              );
            }
          }
          scheduleStatsRefresh();
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles" },
        () => scheduleStatsRefresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "servers" },
        () => {
          void load({ silent: true });
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void load({ silent: true });
          const now = Date.now();
          if (now - lastDiscoverResubAtRef.current < 5_000) return;
          lastDiscoverResubAtRef.current = now;
          setDiscoverLiveEpoch((n) => n + 1);
        }
      });

    statsTimer = window.setInterval(() => {
      void refreshStats();
    }, 10_000);

    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      void load({ silent: true });
      const now = Date.now();
      if (now - lastDiscoverResubAtRef.current < 5_000) return;
      lastDiscoverResubAtRef.current = now;
      setDiscoverLiveEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      cancelled = true;
      if (statsDebounce) window.clearTimeout(statsDebounce);
      if (statsTimer) window.clearInterval(statsTimer);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [user, discoverLiveEpoch]);

  async function joinServer(serverId: string) {
    if (!user) return;
    if (joiningId) return;
    setJoiningId(serverId);
    setError(null);
    const supabase = createClient();
    const { joinServerWithDefaultRole } = await import(
      "@/lib/server-membership"
    );
    const { error: joinError, alreadyMember } = await joinServerWithDefaultRole(
      supabase,
      serverId,
      user.id,
    );
    setJoiningId(null);

    if (joinError) {
      setError(joinError);
      return;
    }

    setMemberIds((current) =>
      current.includes(serverId) ? current : [...current, serverId],
    );
    if (!alreadyMember) {
      setStatsById((prev) => {
        const current = prev[serverId] ?? { member_count: 0, online_count: 0 };
        return {
          ...prev,
          [serverId]: {
            member_count: current.member_count + 1,
            online_count: current.online_count + 1,
          },
        };
      });
    }
    onJoined(serverId);
  }

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let list = servers.filter((server) => {
      if (!needle) return true;
      return `${server.name} ${server.description ?? ""}`
        .toLowerCase()
        .includes(needle);
    });

    if (category === "featured") {
      list = [...list].sort((a, b) => {
        const aCount = statsById[a.id]?.member_count ?? 0;
        const bCount = statsById[b.id]?.member_count ?? 0;
        if (bCount !== aCount) return bCount - aCount;
        return a.name.localeCompare(b.name);
      });
    } else {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    }

    return list;
  }, [servers, query, category, statsById]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <ResizableSidebar width={sidebarWidth} onResizeStart={onSidebarResizeStart}>
        <aside className="flex h-full w-full flex-col bg-[var(--ms-sidebar)]">
          <div className="messenger-header flex h-12 shrink-0 items-center bg-[var(--ms-sidebar)] px-4 text-[15px] font-semibold tracking-tight text-white">
            Discover
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
            <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
              Browse
            </p>
            <ul className="space-y-0.5">
              {CATEGORIES.map((item) => {
                const Icon = item.icon;
                const active = category === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setCategory(item.id)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[15px] ${
                        active
                          ? "messenger-row-active text-white"
                          : "text-[var(--ms-text-muted)] hover:bg-white/5 hover:text-[var(--ms-text)]"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${active ? "text-accent" : ""}`}
                        strokeWidth={1.75}
                      />
                      {item.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          {footer}
        </aside>
      </ResizableSidebar>

      <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--ms-chat)]">
        <div className="messenger-header relative shrink-0 overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(220,38,38,0.22),_transparent_55%),linear-gradient(135deg,#1a1b1e_0%,#2b2d31_45%,#111214_100%)]" />
          <div className="relative px-5 py-6 sm:px-8 sm:py-8">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-lg shadow-black/40 ring-2 ring-accent/40">
                <Compass className="h-5 w-5" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  Find your community
                </h1>
                <p className="mt-1 max-w-xl text-sm text-[#b5bac1]">
                  Browse and join public Redsss servers.
                </p>
              </div>
            </div>
            <label className="relative mt-5 block max-w-xl">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ms-text-muted)]"
                strokeWidth={2}
              />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Explore public servers"
                className="w-full rounded-xl border border-transparent bg-[var(--ms-border)]/90 py-3 pl-10 pr-4 text-sm text-foreground outline-none ring-1 ring-[#3f4147] placeholder:text-[var(--ms-text-faint)] focus:ring-2 focus:ring-accent/50"
              />
            </label>
          </div>
        </div>

        <div className="flex gap-1 overflow-x-auto border-b border-black/20 px-3 py-2 [scrollbar-width:none] sm:hidden [&::-webkit-scrollbar]:hidden">
          {CATEGORIES.map((item) => {
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setCategory(item.id)}
                className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium ${
                  active
                    ? "bg-accent/20 text-white ring-1 ring-accent/40"
                    : "bg-[var(--ms-sidebar)] text-[var(--ms-text-muted)] hover:bg-[#35373c]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8">
          {error && (
            <p className="mb-4 rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
              {error}
            </p>
          )}

          <div className="mb-4 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">
                {category === "featured" ? "Featured" : "All public servers"}
              </h2>
              <p className="text-xs text-[var(--ms-text-muted)]">
                {loading
                  ? "Loading…"
                  : category === "featured"
                    ? "Sorted by most members"
                    : `A–Z · ${filtered.length} server${filtered.length === 1 ? "" : "s"}`}
              </p>
            </div>
          </div>

          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <div
                  key={index}
                  className="h-52 animate-pulse rounded-2xl bg-[var(--ms-sidebar)]"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#3f4147] bg-[var(--ms-sidebar)]/50 px-6 py-16 text-center">
              <Compass className="mx-auto mb-3 h-8 w-8 text-accent/70" strokeWidth={1.5} />
              <p className="text-sm font-medium text-white">No public servers found</p>
              <p className="mt-1 text-xs text-[var(--ms-text-muted)]">
                No matches yet. Create a server and make it discoverable in
                Server Settings.
              </p>
            </div>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((server) => {
                const joined = memberIds.includes(server.id);
                const stats = statsById[server.id] ?? {
                  member_count: 0,
                  online_count: 0,
                };
                return (
                  <li
                    key={server.id}
                    className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[var(--ms-sidebar)] transition-colors hover:border-accent/40 hover:ring-1 hover:ring-accent/20"
                  >
                    <div className="h-24 bg-[linear-gradient(135deg,rgba(220,38,38,0.35),#1e1f22_55%,#111214)]" />
                    <div className="relative flex flex-1 flex-col px-4 pb-4 pt-0">
                      <div className="-mt-7 mb-3 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-[var(--ms-chat)] text-sm font-bold text-white ring-4 ring-[#2b2d31]">
                        {server.icon_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={serverAssetSrc(server.icon_url)}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className={serverInitialsClass(server.name)}>
                            {serverInitials(server.name)}
                          </span>
                        )}
                      </div>
                      <h3 className="truncate text-base font-semibold tracking-tight text-white">
                        {server.name}
                      </h3>
                      <p className="mt-1 line-clamp-2 min-h-[2.5rem] text-sm text-[#b5bac1]">
                        {server.description || "No description yet."}
                      </p>
                      <div className="mt-3 flex items-center gap-3 text-xs text-[var(--ms-text-muted)]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-[var(--ms-connected)]" />
                          {stats.online_count.toLocaleString()} Online
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Users className="h-3.5 w-3.5" strokeWidth={2} />
                          {stats.member_count.toLocaleString()} Member
                          {stats.member_count === 1 ? "" : "s"}
                        </span>
                      </div>
                      <div className="mt-4 flex gap-2">
                        {!membershipReady ? (
                          <button
                            type="button"
                            disabled
                            className="inline-flex flex-1 items-center justify-center rounded-lg bg-[#4e5058] px-3 py-2 text-sm font-semibold text-white opacity-60"
                          >
                            Checking membership…
                          </button>
                        ) : (
                          <>
                            {!joined && (
                              <button
                                type="button"
                                onClick={() => onPreviewServer(server.id)}
                                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#4e5058] px-3 py-2 text-sm font-semibold text-white hover:bg-[#5c5e66]"
                              >
                                <Eye className="h-4 w-4" strokeWidth={1.75} />
                                Preview
                              </button>
                            )}
                            {joined ? (
                              <button
                                type="button"
                                onClick={() => onOpenServer(server.id)}
                                className="inline-flex flex-1 items-center justify-center rounded-lg bg-[#4e5058] px-3 py-2 text-sm font-semibold text-white hover:bg-[#5c5e66]"
                              >
                                Open
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={joiningId === server.id}
                                onClick={() => void joinServer(server.id)}
                                className="inline-flex flex-1 items-center justify-center rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
                              >
                                {joiningId === server.id ? "Joining…" : "Join Server"}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
