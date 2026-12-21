let mountedCount = 0;

/** MessengerShell calls this on mount so session expiry can wait for the real shell. */
export function markMessengerShellMounted() {
  mountedCount += 1;
  return () => {
    mountedCount = Math.max(0, mountedCount - 1);
  };
}

export function isMessengerShellMounted() {
  return mountedCount > 0;
}
