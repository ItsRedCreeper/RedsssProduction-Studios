"use client";

import { StatusPresenceBadge } from "@/components/messenger/StatusPresenceBadge";
import { useUserPresence } from "@/components/presence/PresenceFeed";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";

type LiveStatusDotProps = {
  userId: string;
  /** Fallback when feed hasn't loaded yet. */
  status?: string | null;
  lastSeenAt?: string | null;
  typing?: boolean;
  ringClassName?: string;
  className?: string;
  /** Dot size — big profile uses lg. */
  size?: "sm" | "md" | "lg";
  /** Restricted cards stay Offline even if a stale feed row is still live. */
  forceOffline?: boolean;
};

/**
 * Avatar status circle that follows PresenceFeed (realtime + poll).
 * Prefer this anywhere a status dot should update live.
 */
export function LiveStatusDot({
  userId,
  status = null,
  lastSeenAt = null,
  typing = false,
  ringClassName,
  className = "",
  size = "sm",
  forceOffline = false,
}: LiveStatusDotProps) {
  const live = useUserPresence(userId);
  const { hidesPresence } = useInboundBlockedUsers();
  const { isBlocked } = useBlockedUsers();
  const hidden = forceOffline || hidesPresence(userId) || isBlocked(userId);

  // A feed snapshot is already redacted. Null last-seen means Offline/Invisible,
  // so hydrate-time Online props must not win.
  const mergedStatus = live ? (live.status ?? null) : (status ?? null);
  const mergedLastSeen = live ? (live.lastSeenAt ?? null) : (lastSeenAt ?? null);

  return (
    <StatusPresenceBadge
      status={hidden ? "offline" : mergedStatus}
      lastSeenAt={hidden ? null : mergedLastSeen}
      typing={hidden ? false : typing}
      ringClassName={ringClassName}
      className={className}
      size={size}
    />
  );
}
