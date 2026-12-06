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

export type FundingContribution = {
  id: string;
  name: string;
  amount: number;
  method: FundingMethod;
  note: string | null;
  created_at: string;
  created_by: string | null;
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

function mapRow(row: {
  id: string;
  name: string;
  amount: number | string;
  method: string;
  note: string | null;
  created_at: string;
  created_by: string | null;
}): FundingContribution {
  return {
    id: row.id,
    name: row.name,
    amount: typeof row.amount === "number" ? row.amount : Number(row.amount),
    method: asMethod(row.method),
    note: row.note,
    created_at: row.created_at,
    created_by: row.created_by,
  };
}

export async function loadRecentFundingContributions(
  limit = 8,
): Promise<{ contributions: FundingContribution[]; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("funding_contributions")
    .select("id, name, amount, method, note, created_at, created_by")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) return { contributions: [], error: error.message };
  return {
    contributions: (data ?? []).map(mapRow),
    error: null,
  };
}

export async function addCashContribution(input: {
  name: string;
  amountUsd: number | string;
  note?: string;
}): Promise<{ contribution: FundingContribution | null; error: string | null }> {
  const user = await getClientUser();
  if (!user) return { contribution: null, error: "You must be signed in." };
  if (!isFundingOwnerUserId(user.id)) {
    return { contribution: null, error: "Only the owner can add cash contributions." };
  }

  const name = input.name.trim();
  if (!name) return { contribution: null, error: "Name is required." };
  if (name.length > 120) {
    return { contribution: null, error: "Name is too long." };
  }

  const amount = parseFundingAmountUsd(input.amountUsd);
  if (amount == null) {
    return { contribution: null, error: "Enter an amount between $1 and $10,000." };
  }

  const note = input.note?.trim() || null;
  if (note && note.length > 500) {
    return { contribution: null, error: "Note is too long." };
  }

  const supabase = createClient();
  const { data, error } = await supabase
    .from("funding_contributions")
    .insert({
      name,
      amount,
      method: "cash",
      note,
      created_by: user.id,
    })
    .select("id, name, amount, method, note, created_at, created_by")
    .single();

  if (error) return { contribution: null, error: error.message };
  return { contribution: mapRow(data), error: null };
}

export function formatFundingMethod(method: FundingMethod) {
  return method === "online" ? "Online" : "Cash";
}
