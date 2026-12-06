import { createClient } from "@/lib/supabase/client";
import { getClientUser } from "@/lib/supabase/auth-user";
import { parseFundingAmountUsd } from "@/lib/stripe";

/**
 * Site funding owner — change this UUID if the owner account changes.
 * Matches Red Creeper (`profiles.username = 'Red Creeper'`).
 */
export const FUNDING_OWNER_USER_ID =
  "4b77ae68-aac8-42df-b392-1ef80b187100";

export const FUNDING_OWNER_USERNAME = "Red Creeper";

export type FundingMethod = "cash" | "online";

export type FundingFunderProfile = {
  id: string;
  username: string;
  avatar_url: string | null;
};

export type FundingContribution = {
  id: string;
  user_id: string;
  amount: number;
  method: FundingMethod;
  created_at: string;
  username: string;
  avatar_url: string | null;
};

export function isFundingOwnerUserId(userId: string | null | undefined) {
  return !!userId && userId === FUNDING_OWNER_USER_ID;
}

export function isFundingOwnerUsername(username: string | null | undefined) {
  return username === FUNDING_OWNER_USERNAME;
}

function asMethod(value: string): FundingMethod {
  return value === "online" ? "online" : "cash";
}

export async function loadRecentFundingContributions(
  limit = 8,
): Promise<{ contributions: FundingContribution[]; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc(
    "list_recent_funding_contributions",
    { lim: limit },
  );

  if (error) return { contributions: [], error: error.message };

  return {
    contributions: (data ?? []).map((row) => ({
      id: row.id,
      user_id: row.user_id,
      amount: typeof row.amount === "number" ? row.amount : Number(row.amount),
      method: asMethod(String(row.method)),
      created_at: row.created_at,
      username: row.username,
      avatar_url: row.avatar_url,
    })),
    error: null,
  };
}

/** All site profiles for the owner cash picker (authenticated). */
export async function loadFundingPickerUsers(): Promise<{
  users: FundingFunderProfile[];
  error: string | null;
}> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, avatar_url")
    .order("username", { ascending: true });

  if (error) return { users: [], error: error.message };
  return {
    users: (data ?? []).map((row) => ({
      id: row.id,
      username: row.username,
      avatar_url: row.avatar_url,
    })),
    error: null,
  };
}

export async function addCashContribution(input: {
  userId: string;
  amountUsd: number | string;
  note?: string;
}): Promise<{ contribution: FundingContribution | null; error: string | null }> {
  const user = await getClientUser();
  if (!user) return { contribution: null, error: "You must be signed in." };
  if (!isFundingOwnerUserId(user.id)) {
    return {
      contribution: null,
      error: "Only the owner can add cash contributions.",
    };
  }

  const userId = input.userId.trim();
  if (!userId) return { contribution: null, error: "Select a user." };

  const amount = parseFundingAmountUsd(input.amountUsd);
  if (amount == null) {
    return {
      contribution: null,
      error: "Enter an amount between $1 and $10,000.",
    };
  }

  const note = input.note?.trim() || null;
  if (note && note.length > 500) {
    return { contribution: null, error: "Note is too long." };
  }

  const supabase = createClient();

  // Confirm the contributor profile exists and grab display fields.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, username, avatar_url")
    .eq("id", userId)
    .maybeSingle();

  if (profileError || !profile) {
    return { contribution: null, error: "That user could not be found." };
  }

  const { data, error } = await supabase
    .from("funding_contributions")
    .insert({
      user_id: userId,
      name: profile.username,
      amount,
      method: "cash",
      note,
      created_by: user.id,
    })
    .select("id, user_id, amount, method, created_at")
    .single();

  if (error) return { contribution: null, error: error.message };

  return {
    contribution: {
      id: data.id,
      user_id: data.user_id,
      amount: typeof data.amount === "number" ? data.amount : Number(data.amount),
      method: asMethod(String(data.method)),
      created_at: data.created_at,
      username: profile.username,
      avatar_url: profile.avatar_url,
    },
    error: null,
  };
}

/**
 * Shape for a future Stripe webhook / success handler (service role):
 * insert { user_id, amount, method: 'online', created_by } into
 * funding_contributions so the public last-funders RPC picks it up with
 * avatar + username from profiles.
 */
export type OnlineContributionInsert = {
  user_id: string;
  amount: number;
  method: "online";
  name?: string | null;
  note?: string | null;
  created_by: string;
};
