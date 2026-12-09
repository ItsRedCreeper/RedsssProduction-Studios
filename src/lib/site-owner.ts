import { FUNDING_OWNER_USER_ID } from "@/lib/funding";

/** Site owner — same account as funding/reports owner. */
export const SITE_OWNER_USER_ID = FUNDING_OWNER_USER_ID;

export function isSiteOwnerUserId(userId: string | null | undefined) {
  return !!userId && userId === SITE_OWNER_USER_ID;
}
