import { avatarLetter } from "@/lib/avatar";
import { profileAssetSrc } from "@/lib/profile-asset";

type UserAvatarProps = {
  username: string;
  avatarUrl?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
  /** Discord-style green speaking ring */
  speaking?: boolean;
  /** Solid fill for letter fallback (e.g. voice tiles). */
  fallbackColor?: string | null;
};

const sizeClasses = {
  xs: "h-4 w-4 text-[8px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-11 w-11 text-sm",
} as const;

export function UserAvatar({
  username,
  avatarUrl,
  size = "md",
  className = "",
  speaking = false,
  fallbackColor = null,
}: UserAvatarProps) {
  // Soft green speaking ring — box-shadow so it doesn't clip the avatar.
  const speakingClass = speaking
    ? "shadow-[0_0_0_2px_var(--ms-rail,#1a1b1e),0_0_0_4px_#23a559] transition-shadow duration-100"
    : "";

  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={profileAssetSrc(avatarUrl)}
        alt=""
        data-speaking={speaking ? "true" : undefined}
        className={`${sizeClasses[size]} shrink-0 rounded-full object-cover ${speakingClass} ${className}`}
      />
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full font-bold ${
        fallbackColor ? "text-white" : "bg-surface-raised text-accent"
      } ${sizeClasses[size]} ${speakingClass} ${className}`}
      style={fallbackColor ? { backgroundColor: fallbackColor } : undefined}
      data-speaking={speaking ? "true" : undefined}
      aria-hidden
    >
      {avatarLetter(username)}
    </div>
  );
}
