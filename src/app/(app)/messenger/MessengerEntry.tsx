"use client";

import { useEffect, useState } from "react";
import {
  messengerHomePath,
  recallMessengerPath,
} from "@/lib/messenger-routes";

function resolveEntryTarget() {
  const last = recallMessengerPath();
  if (
    last &&
    /^\/messenger\/(channels|discover)(\/|$)/.test(last) &&
    last !== "/messenger" &&
    last !== "/messenger/"
  ) {
    return last;
  }
  return messengerHomePath();
}

/**
 * Bare `/messenger` is only an entry hop. Soft client navigations can leave
 * this interstitial stuck in history on back/forward — hard-replace instead.
 */
export function MessengerEntry() {
  const [target] = useState(resolveEntryTarget);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    window.location.replace(target);
    const timer = window.setTimeout(() => setStuck(true), 2500);
    return () => window.clearTimeout(timer);
  }, [target]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[var(--ms-chat)] px-4 text-sm text-[var(--ms-text-muted)]">
      <p>Opening messenger…</p>
      {stuck ? (
        <a
          href={target}
          className="font-semibold text-white underline-offset-2 hover:underline"
        >
          Continue
        </a>
      ) : null}
    </div>
  );
}
