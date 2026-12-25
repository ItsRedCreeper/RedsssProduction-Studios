import { USERNAME_MAX, USERNAME_MIN } from "@/lib/field-limits";

const RESERVED_BROADCAST = new Set([
  "everyone",
  "here",
  "@everyone",
  "@here",
]);

const HIDDEN_USERNAME_CHARS =
  /[\u00A0\u1680\u2000-\u200F\u2028-\u202F\u205F\u2060\u3000\uFEFF]/;

export function normalizeUsername(value: string) {
  return value.trim();
}

export function usernameValidationError(
  value: string,
  options?: { allowOwnerName?: boolean },
) {
  const trimmed = normalizeUsername(value);
  if (HIDDEN_USERNAME_CHARS.test(trimmed)) {
    return "Username cannot include hidden spacing characters.";
  }
  if (trimmed.length < USERNAME_MIN) {
    return `Username must be at least ${USERNAME_MIN} characters.`;
  }
  if (trimmed.length > USERNAME_MAX) {
    return `Username must be ${USERNAME_MAX} characters or fewer.`;
  }
  const lowered = trimmed.toLowerCase();
  if (RESERVED_BROADCAST.has(lowered)) {
    return "That username is reserved.";
  }
  if (!options?.allowOwnerName && lowered === "red creeper") {
    return "That username is reserved.";
  }
  return null;
}
