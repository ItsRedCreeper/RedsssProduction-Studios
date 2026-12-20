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
}: LiveStatusDotProps) {
  const live = useUserPresence(userId);
  const { hidesPresence } = useInboundBlockedUsers();
  const { isBlocked } = useBlockedUsers();
  const hidden = hidesPresence(userId) || isBlocked(userId);

  const propSeen = lastSeenAt ? Date.parse(lastSeenAt) : Number.NaN;
  const liveSeen = live?.lastSeenAt ? Date.parse(live.lastSeenAt) : Number.NaN;
  const propStatus = status?.toLowerCase() ?? null;
  const liveStatus = live?.status?.toLowerCase() ?? null;
  // Heartbeat can bump last_seen without the feed having the new manual status
  // yet. Prefer an explicit prop status on mismatch unless live is clearly newer.
  const statusMismatch =
    propStatus != null && liveStatus != null && propStatus !== liveStatus;
  const liveClearlyNewer =
    !Number.isNaN(propSeen) &&
    !Number.isNaN(liveSeen) &&
    liveSeen > propSeen + 4_000;
  const preferProps =
    status != null &&
    (statusMismatch
      ? !liveClearlyNewer
      : !Number.isNaN(propSeen) &&
        (Number.isNaN(liveSeen) || propSeen >= liveSeen));

  const mergedStatus = preferProps
    ? status
    : (live?.status ?? status ?? null);
  const mergedLastSeen = preferProps
    ? (lastSeenAt ?? live?.lastSeenAt ?? null)
    : (live?.lastSeenAt ?? lastSeenAt ?? null);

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
