"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Bell,
  LogOut,
  Menu,
  MessagesSquare,
  Settings,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SiteLogo } from "@/components/layout/SiteLogo";
import type { FriendListItem } from "@/components/layout/FriendsPanel";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import {
  CLOSE_PHONE_SHEET_EVENT,
  CLOSE_SITE_NAV_EVENT,
} from "@/lib/overlay-escape";
import { createClient } from "@/lib/supabase/client";
import { useOptionalVoiceSession } from "@/components/messenger/voice/voiceSessionContext";
import { useOptionalCallSession } from "@/components/messenger/voice/callSessionContext";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import { NavVoiceMenu } from "@/components/messenger/mini/NavVoiceMenu";
import { useProfileUi } from "@/components/profile/ProfileProvider";
import { navLinksForViewer } from "@/lib/nav";
import { loginPath } from "@/lib/login-url";
import {
  passwordResetUiLocked,
  subscribePasswordResetUi,
} from "@/lib/password-reset-ui";
import { writeOfflineAndClosePresence } from "@/lib/presence";
import { messengerDmPath, messengerHomePath } from "@/lib/messenger-routes";
import { ensureDmConversation } from "@/lib/friends";
import { HoverTip } from "@/components/ui/HoverTip";
import { UserPresenceBar } from "@/components/messenger/UserPresenceBar";
import { useOptionalUnread } from "@/components/notifications/UnreadProvider";
import { retryPendingOtherSessionRevoke } from "@/lib/other-session-revoke";
import { formatUnreadCount, UNREAD_BADGE_RED } from "@/lib/unread";

const FriendsPanel = dynamic(
  () =>
    import("@/components/layout/FriendsPanel").then((m) => ({
      default: m.FriendsPanel,
    })),
  { ssr: false },
);
const NotificationsPanel = dynamic(
  () =>
    import("@/components/layout/NotificationsPanel").then((m) => ({
      default: m.NotificationsPanel,
    })),
  { ssr: false },
);
const AccountSettingsModal = dynamic(
  () =>
    import("@/components/settings/AccountSettingsModal").then((m) => ({
      default: m.AccountSettingsModal,
    })),
  { ssr: false },
);

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Navbar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, loading: profileLoading } = useCurrentProfile();
  const voice = useOptionalVoiceSession();
  const call = useOptionalCallSession();
  const callRef = useRef(call);
  callRef.current = call;
  const mini = useOptionalMiniMessenger();
  const profileUi = useProfileUi();
  const voiceConnected = !!voice?.connection || !!call?.connection;
  // Prefer live speaking flags; for DM calls fall back to mic level while unmuted.
  const speaking = (() => {
    if (voice?.connection) {
      if (voice.muted || voice.deafened) return false;
      return !!voice.selfSpeaking || voice.micLevel > 0.08;
    }
    if (call?.connection) {
      if (call.muted || call.deafened) return false;
      return call.micLevel > 0.08;
    }
    return false;
  })();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const messengerBtnRef = useRef<HTMLButtonElement | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const unreadFeed = useOptionalUnread();
  const bellCount = unreadFeed?.bellCount ?? unreadNotifications;
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const passwordResetLocked = useSyncExternalStore(
    subscribePasswordResetUi,
    passwordResetUiLocked,
    () => false,
  );
  const passwordResetLockedRef = useRef(passwordResetLocked);
  passwordResetLockedRef.current = passwordResetLocked;
  const [toast, setToast] = useState<string | null>(null);
  // While session is hydrating, keep full nav (auth gate already protects routes).
  const sessionPending = profileLoading && !user;
  const navLinks = navLinksForViewer(!!user || profileLoading);

  useEscapeToClose(navOpen, () => setNavOpen(false));
  useEscapeToClose(voiceMenuOpen, () => setVoiceMenuOpen(false));

  useEffect(() => {
    const closeNav = () => {
      setNavOpen(false);
      setVoiceMenuOpen(false);
    };
    window.addEventListener(CLOSE_SITE_NAV_EVENT, closeNav);
    return () => window.removeEventListener(CLOSE_SITE_NAV_EVENT, closeNav);
  }, []);

  useEffect(() => {
    setNavOpen(false);
    setVoiceMenuOpen(false);
    setNotificationsOpen(false);
    if (!passwordResetLockedRef.current) setAccountSettingsOpen(false);
  }, [pathname]);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (mq.matches) setNavOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!voiceConnected) setVoiceMenuOpen(false);
  }, [voiceConnected]);

  useEffect(() => {
    if (!user?.id) return;
    void retryPendingOtherSessionRevoke(user.id);
  }, [user?.id]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Sign-out / session loss — don't leave friends/settings/notifications open.
  useEffect(() => {
    if (user || profileLoading) return;
    profileUi.closeFriends();
    setNotificationsOpen(false);
    setAccountSettingsOpen(false);
    setNavOpen(false);
  }, [user, profileLoading, profileUi]);

  useEffect(() => {
    if (navLinks.length === 0) setNavOpen(false);
  }, [navLinks.length]);

  const handleMessage = useCallback(
    (friend: FriendListItem) => {
      profileUi.closeFriends();
      void (async () => {
        const { conversationId, error } = await ensureDmConversation(friend.id);
        if (!conversationId) {
          setToast(error ?? "Could not open that conversation.");
          return;
        }
        const href = messengerDmPath(conversationId);
        // Prefer floating messenger when available so Friends → Message
        // doesn't yank the user off Games/Home/etc.
        if (mini?.allowed) {
          mini.setPath(href);
          mini.openPanel();
          return;
        }
        router.push(href);
      })();
    },
    [profileUi, router, mini],
  );

  const handleCall = useCallback(
    (friend: FriendListItem) => {
      profileUi.closeFriends();
      void (async () => {
        const { conversationId, error } = await ensureDmConversation(friend.id);
        if (!conversationId) {
          setToast(error ?? "Could not start a call.");
          return;
        }
        const href = messengerDmPath(conversationId);
        if (mini?.allowed) {
          mini.setPath(href);
          mini.openPanel();
        } else if (!pathname.startsWith("/messenger")) {
          router.push(href);
        }
        // Voice stack may still be lazy-loading off /messenger — wait for startCall.
        const tryStart = async () => {
          const start = callRef.current?.startCall;
          if (!start) return false;
          return start({
            conversationId,
            label: friend.username,
            peerUserIds: [friend.id],
            peerNames: { [friend.id]: friend.username },
            isGroup: false,
          });
        };
        if (await tryStart()) return;
        const startedAt = Date.now();
        let started = false;
        while (!started && Date.now() - startedAt < 8000) {
          await new Promise((resolve) => window.setTimeout(resolve, 150));
          started = await tryStart();
        }
        if (!started) {
          setToast(
            callRef.current?.startCall
              ? "Could not start the call. Try again."
              : "Voice is still loading — open Messenger and try again.",
          );
        }
      })();
    },
    [profileUi, router, mini, pathname],
  );

  async function handleSignOut() {
    const {
      releaseAndClearAccountSession,
      markAccountSignOut,
    } = await import("@/lib/account-session");
    markAccountSignOut();
    await writeOfflineAndClosePresence();
    // Drop voice/call seats before auth dies so ghost occupants don't linger.
    try {
      await call?.leaveCall?.();
    } catch {
      /* ignore */
    }
    try {
      await voice?.leaveVoice?.();
    } catch {
      /* ignore */
    }
    await releaseAndClearAccountSession();
    const supabase = createClient();
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      await supabase.auth.signOut({ scope: "local" });
    }
    window.location.assign(loginPath("/"));
  }

  return (
    <>
      <header
        data-site-header=""
        className={`relative shrink-0 overflow-visible border-b border-[var(--ms-border,#1e1f22)] bg-[var(--ms-rail,#1a1b1e)]/95 backdrop-blur-md ${navOpen || voiceMenuOpen ? "z-[96]" : "z-30"}`}
      >
        <div className="mx-auto flex h-14 w-full min-w-0 max-w-[1600px] items-center gap-2 px-2 sm:gap-3 sm:px-5">
          {navLinks.length > 0 ? (
            <button
              type="button"
              suppressHydrationWarning
              className="rounded-md p-2 text-muted hover:bg-surface-hover hover:text-foreground lg:hidden"
              aria-label={navOpen ? "Close menu" : "Open menu"}
              aria-expanded={navOpen}
              onClick={() => {
                setVoiceMenuOpen(false);
                setNavOpen((open) => {
                  const next = !open;
                  if (next) {
                    window.dispatchEvent(new Event(CLOSE_PHONE_SHEET_EVENT));
                  }
                  return next;
                });
              }}
            >
              {navOpen ? (
                <X className="h-5 w-5" strokeWidth={1.75} />
              ) : (
                <Menu className="h-5 w-5" strokeWidth={1.75} />
              )}
            </button>
          ) : null}
          <Link
            href="/"
            suppressHydrationWarning
            className="flex min-w-0 shrink items-center gap-2 transition-opacity hover:opacity-90 sm:gap-2.5"
          >
            <SiteLogo />
            <HoverTip
              label="RedsssProduction Studios"
              onlyIfTruncated
              delayMs={40}
              className="min-w-0 max-w-[11rem] sm:max-w-[14rem] md:max-w-[18rem] lg:max-w-none"
            >
              <span className="hidden truncate text-sm font-semibold tracking-tight text-foreground min-[360px]:block">
                RedsssProduction Studios
              </span>
            </HoverTip>
          </Link>

          <nav
            className="hidden min-w-0 flex-1 items-center justify-center gap-0.5 lg:flex"
            aria-label="Primary"
            suppressHydrationWarning
          >
            {navLinks.map((link) => {
              const active = isActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  suppressHydrationWarning
                  className={`relative shrink-0 rounded-md px-2 py-1.5 text-sm font-medium transition-colors xl:px-3 ${
                    active
                      ? "text-accent"
                      : "text-muted hover:bg-surface-hover hover:text-foreground"
                  }`}
                >
                  {link.label}
                  {active && (
                    <span className="absolute inset-x-2 -bottom-[calc(0.5rem+1px)] h-0.5 rounded-full bg-accent" />
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex min-w-0 shrink-0 items-center gap-0.5 sm:gap-2">
            {mini?.allowed && user ? (
              <div className="relative">
                <HoverTip
                  label={voiceConnected ? "Voice controls" : "Messenger"}
                >
                  <button
                    ref={messengerBtnRef}
                    type="button"
                    className={`relative rounded-md p-2 transition-colors ${
                      mini.open || voiceMenuOpen
                        ? "bg-accent-muted text-accent"
                        : "text-muted hover:bg-surface-hover hover:text-foreground"
                    }`}
                    aria-label={
                      voiceConnected
                        ? "Voice controls"
                        : "Open messenger"
                    }
                    aria-expanded={voiceConnected ? voiceMenuOpen : mini.open}
                    aria-haspopup={voiceConnected ? "menu" : undefined}
                    onClick={() => {
                      setNavOpen(false);
                      if (voiceConnected) {
                        setVoiceMenuOpen((open) => {
                          const next = !open;
                          if (next) {
                            window.dispatchEvent(
                              new Event(CLOSE_PHONE_SHEET_EVENT),
                            );
                          }
                          return next;
                        });
                        return;
                      }
                      mini.togglePanel();
                    }}
                  >
                    <MessagesSquare className="h-5 w-5" strokeWidth={1.75} />
                    {voiceConnected ? (
                      <span
                        className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--ms-connected,#23a559)] ring-2 ring-[var(--ms-rail,#1a1b1e)]"
                        aria-label="Connected to voice"
                      />
                    ) : null}
                  </button>
                </HoverTip>
                <NavVoiceMenu
                  open={voiceMenuOpen}
                  anchorRef={messengerBtnRef}
                  onClose={() => setVoiceMenuOpen(false)}
                  onOpenMessenger={() => {
                    setNavOpen(false);
                    setVoiceMenuOpen(false);
                    mini.openPanel();
                  }}
                />
              </div>
            ) : null}
            {user ? (
              <>
                <HoverTip label="Notifications">
                  <button
                    type="button"
                    className={`relative rounded-md p-2 transition-colors ${
                      notificationsOpen
                        ? "bg-accent-muted text-accent"
                        : "text-muted hover:bg-surface-hover hover:text-foreground"
                    }`}
                    aria-label="Notifications"
                    aria-expanded={notificationsOpen}
                    onClick={() => {
                      setNavOpen(false);
                      setVoiceMenuOpen(false);
                      if (profileUi.friendsOpen) profileUi.closeFriends();
                      if (accountSettingsOpen && !passwordResetLocked) {
                        setAccountSettingsOpen(false);
                      }
                      setNotificationsOpen((open) => !open);
                    }}
                  >
                    <Bell className="h-5 w-5" strokeWidth={1.75} />
                    {bellCount > 0 && (
                      <span
                        className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white"
                        style={{ backgroundColor: UNREAD_BADGE_RED }}
                      >
                        {formatUnreadCount(bellCount)}
                      </span>
                    )}
                  </button>
                </HoverTip>
                <HoverTip label="Friends">
                  <button
                    type="button"
                    className={`rounded-md p-2 transition-colors ${
                      profileUi.friendsOpen
                        ? "bg-accent-muted text-accent"
                        : "text-muted hover:bg-surface-hover hover:text-foreground"
                    }`}
                    aria-label="Friends"
                    aria-expanded={profileUi.friendsOpen}
                    onClick={() => {
                      setNavOpen(false);
                      setVoiceMenuOpen(false);
                      setNotificationsOpen(false);
                      if (accountSettingsOpen && !passwordResetLocked) {
                        setAccountSettingsOpen(false);
                      }
                      if (profileUi.friendsOpen) profileUi.closeFriends();
                      else profileUi.openFriends("friends");
                    }}
                  >
                    <Users className="h-5 w-5" strokeWidth={1.75} />
                  </button>
                </HoverTip>
              </>
            ) : null}

            <div className="ml-1 flex items-center gap-1.5 sm:gap-2">
              {user ? (
                <>
                  <HoverTip label="Account settings">
                    <button
                      type="button"
                      className={`rounded-md p-2 transition-colors ${
                        accountSettingsOpen
                          ? "bg-accent-muted text-accent"
                          : "text-muted hover:bg-surface-hover hover:text-foreground"
                      }`}
                      aria-label="Account settings"
                      aria-expanded={accountSettingsOpen}
                      onClick={() => {
                        setNavOpen(false);
                        setVoiceMenuOpen(false);
                        setNotificationsOpen(false);
                        if (profileUi.friendsOpen) profileUi.closeFriends();
                        setAccountSettingsOpen((open) =>
                          open && passwordResetLocked ? true : !open,
                        );
                      }}
                    >
                      <Settings className="h-5 w-5" strokeWidth={1.75} />
                    </button>
                  </HoverTip>
                  <UserPresenceBar speaking={speaking} />
                  <HoverTip label="Log Out" delayMs={40}>
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                      aria-label="Sign out"
                    >
                      <LogOut className="h-4 w-4" strokeWidth={2} />
                    </button>
                  </HoverTip>
                </>
              ) : sessionPending ? (
                <span
                  className="inline-block h-8 w-16 animate-pulse rounded-md bg-white/10"
                  aria-hidden
                />
              ) : (
                <Link
                  href={`/login?next=${encodeURIComponent(
                    `${pathname || "/"}${
                      searchParams.toString()
                        ? `?${searchParams.toString()}`
                        : ""
                    }`,
                  )}`}
                  className="rounded-md bg-accent px-2.5 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
                >
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </div>

        {navOpen && navLinks.length > 0 ? (
          <nav
            className="absolute inset-x-0 top-full z-40 border-b border-[var(--ms-border,#1e1f22)] bg-[var(--ms-rail,#1a1b1e)] py-1 shadow-xl shadow-black/40 lg:hidden"
            aria-label="Primary mobile"
          >
            {navLinks.map((link) => {
              const active = isActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`block px-4 py-2.5 text-sm font-medium ${
                    active
                      ? "bg-accent-muted text-accent"
                      : "text-muted hover:bg-surface-hover hover:text-foreground"
                  }`}
                  onClick={() => setNavOpen(false)}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        ) : null}
      </header>

      {user && profileUi.friendsOpen ? (
        <FriendsPanel
          open={profileUi.friendsOpen}
          onClose={profileUi.closeFriends}
          onMessage={handleMessage}
          onCall={handleCall}
          userId={user.id}
          initialTab={profileUi.friendsTab}
        />
      ) : null}

      {notificationsOpen ? (
        <NotificationsPanel
          open={notificationsOpen}
          onClose={() => setNotificationsOpen(false)}
          userId={user?.id ?? null}
          onUnreadChange={setUnreadNotifications}
          onOpenFriends={(tab) => {
            setNotificationsOpen(false);
            profileUi.openFriends(tab);
          }}
        />
      ) : null}

      {accountSettingsOpen ? (
        <AccountSettingsModal
          open={accountSettingsOpen}
          user={user}
          onClose={() => setAccountSettingsOpen(false)}
        />
      ) : null}

      {toast && (
        <div
          className="fixed bottom-6 left-1/2 z-[95] -translate-x-1/2 rounded-lg border border-border bg-surface-raised px-4 py-2.5 text-sm text-foreground shadow-lg shadow-black/40"
          role="status"
        >
          {toast}
        </div>
      )}
    </>
  );
}
