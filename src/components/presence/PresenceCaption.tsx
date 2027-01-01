"use client";

import { useEffect } from "react";
import { statusDotClass } from "@/components/messenger/data";
import { HoverTip } from "@/components/ui/HoverTip";
import {
  presenceCaption,
  resolveDisplayStatus,
} from "@/lib/presence";
import {
  useOptionalPresenceFeed,
  useUserPresence,
} from "@/components/presence/PresenceFeed";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";

type PresenceCaptionProps = {
  userId: string;
  status?: string | null;
  lastSeenAt?: string | null;
  customStatus?: string | null;
  /** When provided, skip feed activity (rare). */
  activityLabel?: string | null;
  className?: string;
  showDot?: boolean;
  dotClassName?: string;
  /** Public preview: do not subscribe to or display live presence. */
  hideLive?: boolean;
  /**
   * Truncation for the caption text. Use `group-hover:truncate` when a parent
   * `group` shows action buttons only on hover.
   */
  truncateClassName?: string;
};

export function PresenceCaption({
  userId,
  status = null,
  lastSeenAt = null,
  customStatus = null,
  activityLabel: activityLabelProp,
  className = "",
  showDot = false,
  dotClassName = "h-2 w-2",
  truncateClassName = "truncate",
  hideLive = false,
}: PresenceCaptionProps) {
  const feed = useOptionalPresenceFeed();
  const live = useUserPresence(userId);
  const { user, profile } = useCurrentProfile();
  const { hidesPresence } = useInboundBlockedUsers();
  const { isBlocked } = useBlockedUsers();
  const hidden = hideLive || hidesPresence(userId) || isBlocked(userId);
  const viewerIsSelf = !!user?.id && user.id === userId;
  const selfManual = viewerIsSelf ? (profile?.manual_status ?? null) : null;
  const selfInvisible =
    viewerIsSelf &&
    ((selfManual ?? "").toLowerCase() === "offline" ||
      (selfManual ?? "").toLowerCase() === "invisible");

  useEffect(() => {
    if (hideLive || !feed || !userId) return;
    feed.watch(userId);
  }, [feed, userId, hideLive]);

  // A feed snapshot is already redacted. Null last-seen or status text is
  // authoritative (Invisible, Offline, cleared status), not a missing value.
  const mergedStatus = live ? (live.status ?? null) : (status ?? null);
  const mergedLastSeen = live ? (live.lastSeenAt ?? null) : (lastSeenAt ?? null);
  const mergedCustom = live ? (live.statusText ?? null) : (customStatus ?? null);
  // Live feed owns activity text (self sees true private server / DM labels).
  const mergedActivity =
    live?.activityLabel ??
    (activityLabelProp !== undefined ? activityLabelProp : null);

  const displayStatus = hidden
    ? "offline"
    : selfInvisible
      ? "invisible"
      : resolveDisplayStatus(mergedStatus, mergedLastSeen);
  const caption = hidden
    ? presenceCaption({
        status: "offline",
        lastSeenAt: null,
        activityLabel: null,
        customStatus: null,
      })
    : presenceCaption({
        status: mergedStatus,
        lastSeenAt: mergedLastSeen,
        activityLabel: mergedActivity,
        customStatus: mergedCustom,
        viewerIsSelf,
        manualStatus: selfManual,
      });

  const tone =
    displayStatus === "offline" || displayStatus === "invisible"
      ? "text-[#6d6f78]"
      : displayStatus === "idle"
        ? "text-[#f0b232]"
        : displayStatus === "dnd"
          ? "text-[#f23f43]"
          : "text-[#23a559]";

  return (
    <span
      className={`flex w-full min-w-0 max-w-full items-center gap-1.5 ${className}`}
    >
      {showDot && (
        <span
          className={`shrink-0 rounded-full ${dotClassName} ${statusDotClass(displayStatus)}`}
          aria-hidden
        />
      )}
      <HoverTip
        label={caption}
        onlyIfTruncated
        delayMs={40}
        className="min-w-0 flex-1"
      >
        <span className={`block text-xs ${tone} ${truncateClassName}`}>
          {caption}
        </span>
      </HoverTip>
    </span>
  );
}
