import { USERNAME_MAX, USERNAME_MIN } from "@/lib/field-limits";
import { reservedUsernameSkeleton } from "@/lib/username-skeleton";

const RESERVED_BROADCAST = new Set([
  "everyone",
  "here",
  "@everyone",
  "@here",
]);

const HIDDEN_USERNAME_CHARS =
  /[\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F\u2060-\u206F\u3000\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/;

const DEFAULT_IGNORABLE =
  /[\p{Cf}\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu;

export function normalizeUsername(value: string) {
  return value.trim();
}

function reservedUsernameKey(value: string) {
  return reservedUsernameSkeleton(
    value.normalize("NFKC").replace(DEFAULT_IGNORABLE, "").toLowerCase(),
  );
}

export function usernameValidationError(
  value: string,
  options?: { allowOwnerName?: boolean },
) {
  const trimmed = normalizeUsername(value);
  if (/[\t\n\r]/.test(value) || /[\t\n\r]/.test(trimmed)) {
    return "Username cannot include tabs or line breaks.";
  }
  if (HIDDEN_USERNAME_CHARS.test(trimmed) || HIDDEN_USERNAME_CHARS.test(trimmed.normalize("NFKC"))) {
    return "Username cannot include hidden spacing characters.";
  }
  if (trimmed.length < USERNAME_MIN) {
    return `Username must be at least ${USERNAME_MIN} characters.`;
  }
  if (trimmed.length > USERNAME_MAX) {
    return `Username must be ${USERNAME_MAX} characters or fewer.`;
  }
  const reservedKey = reservedUsernameKey(trimmed);
  if (RESERVED_BROADCAST.has(reservedKey)) {
    return "That username is reserved.";
  }
  if (!options?.allowOwnerName && reservedKey === "red creeper") {
    return "That username is reserved.";
  }
  return null;
}
