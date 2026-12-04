"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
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
 * Bare `/messenger` is only an entry hop. Use a soft client replace so the
 * app-shell VoiceCallProviders (and LiveKit / screen share) stay mounted —
 * `window.location.replace` was a full document navigation that killed voice.
 * `router.replace` also keeps this interstitial out of the history stack.
 */
export function MessengerEntry() {
  const router = useRouter();
  const [target] = useState(resolveEntryTarget);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    router.replace(target);
    const timer = window.setTimeout(() => setStuck(true), 2500);
    return () => window.clearTimeout(timer);
  }, [target, router]);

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
