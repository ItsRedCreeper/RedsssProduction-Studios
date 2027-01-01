const REVEAL_KEY = "redsss-owner-temp-password";

export type RevealedTempPassword = {
  requestId: string;
  username: string | null;
  password: string;
};

let generateBusy = false;
let revealedPending = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribePasswordResetUi(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

export function setPasswordResetGenerateBusy(busy: boolean) {
  generateBusy = busy;
  emit();
}

export function setPasswordResetRevealPending(pending: boolean) {
  revealedPending = pending;
  emit();
}

/** Account Settings must stay open while Generate is running or a temp password is still on screen. */
export function passwordResetUiLocked() {
  return generateBusy || revealedPending || !!readRevealedTempPassword();
}

export function readRevealedTempPassword(): RevealedTempPassword | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(REVEAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RevealedTempPassword;
    if (
      !parsed ||
      typeof parsed.requestId !== "string" ||
      typeof parsed.password !== "string" ||
      !parsed.password
    ) {
      return null;
    }
    return {
      requestId: parsed.requestId,
      username: typeof parsed.username === "string" ? parsed.username : null,
      password: parsed.password,
    };
  } catch {
    return null;
  }
}

export function writeRevealedTempPassword(value: RevealedTempPassword | null) {
  revealedPending = !!value;
  if (typeof window !== "undefined") {
    try {
      if (!value) {
        window.sessionStorage.removeItem(REVEAL_KEY);
      } else {
        window.sessionStorage.setItem(REVEAL_KEY, JSON.stringify(value));
      }
    } catch {
      // Ignore quota / private-mode failures; in-memory lock still applies.
    }
  }
  emit();
}
