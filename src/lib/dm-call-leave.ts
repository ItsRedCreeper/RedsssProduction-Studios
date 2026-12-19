/** Lets voice join await DM-call teardown so two LiveKit sessions cannot overlap. */

type LeaveDmCall = () => Promise<void>;

let leaveDmCall: LeaveDmCall | null = null;

export function registerLeaveDmCall(fn: LeaveDmCall | null) {
  leaveDmCall = fn;
}

export async function leaveDmCallForVoice() {
  if (!leaveDmCall) return;
  await leaveDmCall();
}
