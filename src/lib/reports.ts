import { createClient } from "@/lib/supabase/client";
import { getClientUser } from "@/lib/supabase/auth-user";
import type { Json } from "@/lib/supabase/database.types";

export type ReportType = "bug" | "player" | "idea";

export type SubmitReportInput = {
  type: ReportType;
  title: string | null;
  description: string;
  extra?: Record<string, Json | undefined>;
};

export async function submitReport(input: SubmitReportInput) {
  const user = await getClientUser();
  if (!user) {
    return { error: "You must be signed in to submit a report." };
  }

  const description = input.description.trim();
  if (!description) {
    return { error: "Description is required." };
  }

  const title = input.title?.trim() || null;
  const extra: Record<string, Json> = {};
  if (input.extra) {
    for (const [key, value] of Object.entries(input.extra)) {
      if (value === undefined) continue;
      extra[key] = value;
    }
  }

  const supabase = createClient();
  const { error } = await supabase.from("reports").insert({
    user_id: user.id,
    type: input.type,
    title,
    description,
    extra,
  });

  if (error) {
    if (
      error.message.toLowerCase().includes("reports") &&
      (error.code === "42P01" ||
        error.message.toLowerCase().includes("does not exist") ||
        error.message.toLowerCase().includes("schema cache"))
    ) {
      return {
        error:
          "Reports table is not set up yet. Run sql/create_reports.sql in the Supabase SQL editor.",
      };
    }
    return { error: error.message };
  }

  return { error: null as string | null };
}
