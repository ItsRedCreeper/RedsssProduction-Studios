import { randomBytes } from "crypto";
import { PASSWORD_MIN } from "@/lib/field-limits";

export type PasswordResetStatus = "open" | "processing" | "handled";

export type PasswordResetRequestRow = {
  id: string;
  user_id: string;
  identifier: string;
  status: PasswordResetStatus;
  created_at: string;
  handled_at: string | null;
  handled_by: string | null;
  username: string | null;
};

/** Strong temp password that meets site length rules. */
export function generateTemporaryPassword(length = 16): string {
  const size = Math.max(length, PASSWORD_MIN, 12);
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@$%*?";
  const bytes = randomBytes(size);
  let out = "";
  for (let i = 0; i < size; i += 1) {
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return out;
}
