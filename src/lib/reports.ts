import { createClient } from "@/lib/supabase/client";
import { getClientUser } from "@/lib/supabase/auth-user";

export const REPORTS_OWNER_USERNAME = "Red Creeper";

export type ReportVisibility = "public" | "private";
export type ReportStatus =
  | "open"
  | "in_progress"
  | "done"
  | "closed"
  | "wontfix";

export const REPORT_STATUSES: ReportStatus[] = [
  "open",
  "in_progress",
  "done",
  "closed",
  "wontfix",
];

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  open: "Open",
  in_progress: "In Progress",
  done: "Done",
  closed: "Closed",
  wontfix: "Wontfix",
};

export type ReportAuthor = {
  id: string;
  username: string;
  avatar_url: string | null;
};

export type ReportListItem = {
  id: string;
  created_at: string;
  user_id: string;
  title: string;
  description: string;
  visibility: ReportVisibility;
  status: ReportStatus;
  author: ReportAuthor | null;
  /** True when the submitter's username is the reports owner. */
  authored_by_owner: boolean;
  upvote_count: number;
  comment_count: number;
  viewer_upvoted: boolean;
};

export type ReportComment = {
  id: string;
  report_id: string;
  user_id: string;
  body: string;
  created_at: string;
  author: ReportAuthor | null;
  is_owner_comment: boolean;
};

export function isReportsOwnerUsername(username: string | null | undefined) {
  return username === REPORTS_OWNER_USERNAME;
}

function asVisibility(value: string): ReportVisibility {
  return value === "public" ? "public" : "private";
}

function asStatus(value: string): ReportStatus {
  if (
    value === "open" ||
    value === "in_progress" ||
    value === "done" ||
    value === "closed" ||
    value === "wontfix"
  ) {
    return value;
  }
  return "open";
}

async function loadAuthorsByIds(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, ReportAuthor>();
  if (unique.length === 0) return map;
  const supabase = createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, username, avatar_url")
    .in("id", unique);
  for (const row of data ?? []) {
    map.set(row.id, {
      id: row.id,
      username: row.username,
      avatar_url: row.avatar_url,
    });
  }
  return map;
}

export async function loadReports(opts: {
  viewerId: string;
  visibility?: "all" | ReportVisibility;
  status?: "all" | ReportStatus;
  sort?: "newest" | "upvotes";
}): Promise<{ reports: ReportListItem[]; error: string | null }> {
  const supabase = createClient();
  let query = supabase
    .from("reports")
    .select("id, created_at, user_id, title, description, visibility, status");

  if (opts.visibility === "public" || opts.visibility === "private") {
    query = query.eq("visibility", opts.visibility);
  }
  if (opts.status && opts.status !== "all") {
    query = query.eq("status", opts.status);
  }

  query = query.order("created_at", { ascending: false });

  const { data, error } = await query;
  if (error) return { reports: [], error: error.message };

  const rows = data ?? [];
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return { reports: [], error: null };

  const authors = await loadAuthorsByIds(rows.map((row) => row.user_id));

  const [{ data: votes }, { data: comments }, { data: myVotes }] =
    await Promise.all([
      supabase.from("report_votes").select("report_id").in("report_id", ids),
      supabase.from("report_comments").select("report_id").in("report_id", ids),
      supabase
        .from("report_votes")
        .select("report_id")
        .eq("user_id", opts.viewerId)
        .in("report_id", ids),
    ]);

  const upvoteCounts = new Map<string, number>();
  for (const vote of votes ?? []) {
    upvoteCounts.set(
      vote.report_id,
      (upvoteCounts.get(vote.report_id) ?? 0) + 1,
    );
  }
  const commentCounts = new Map<string, number>();
  for (const comment of comments ?? []) {
    commentCounts.set(
      comment.report_id,
      (commentCounts.get(comment.report_id) ?? 0) + 1,
    );
  }
  const myVoteSet = new Set((myVotes ?? []).map((row) => row.report_id));

  let reports: ReportListItem[] = rows.map((row) => {
    const visibility = asVisibility(String(row.visibility));
    const author = authors.get(row.user_id) ?? null;
    return {
      id: row.id,
      created_at: row.created_at,
      user_id: row.user_id,
      title: row.title,
      description: row.description,
      visibility,
      status: asStatus(String(row.status)),
      author,
      authored_by_owner: isReportsOwnerUsername(author?.username),
      upvote_count: visibility === "public" ? (upvoteCounts.get(row.id) ?? 0) : 0,
      comment_count: commentCounts.get(row.id) ?? 0,
      viewer_upvoted: myVoteSet.has(row.id),
    };
  });

  if (opts.sort === "upvotes") {
    reports = [...reports].sort((a, b) => {
      if (b.upvote_count !== a.upvote_count) {
        return b.upvote_count - a.upvote_count;
      }
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  }

  return { reports, error: null };
}

export async function loadReportDetail(
  reportId: string,
  viewerId: string,
): Promise<{
  report: ReportListItem | null;
  comments: ReportComment[];
  error: string | null;
}> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("reports")
    .select("id, created_at, user_id, title, description, visibility, status")
    .eq("id", reportId)
    .maybeSingle();

  if (error) return { report: null, comments: [], error: error.message };
  if (!data) return { report: null, comments: [], error: "Report not found." };

  const [{ count: upvoteCount }, { data: myVote }, { data: commentRows }] =
    await Promise.all([
      supabase
        .from("report_votes")
        .select("*", { count: "exact", head: true })
        .eq("report_id", reportId),
      supabase
        .from("report_votes")
        .select("report_id")
        .eq("report_id", reportId)
        .eq("user_id", viewerId)
        .maybeSingle(),
      supabase
        .from("report_comments")
        .select("id, report_id, user_id, body, created_at")
        .eq("report_id", reportId)
        .order("created_at", { ascending: true }),
    ]);

  const commentAuthorIds = (commentRows ?? []).map((row) => row.user_id);
  const allAuthors = await loadAuthorsByIds([data.user_id, ...commentAuthorIds]);

  const visibility = asVisibility(String(data.visibility));
  const author = allAuthors.get(data.user_id) ?? null;
  const report: ReportListItem = {
    id: data.id,
    created_at: data.created_at,
    user_id: data.user_id,
    title: data.title,
    description: data.description,
    visibility,
    status: asStatus(String(data.status)),
    author,
    authored_by_owner: isReportsOwnerUsername(author?.username),
    upvote_count: visibility === "public" ? (upvoteCount ?? 0) : 0,
    comment_count: (commentRows ?? []).length,
    viewer_upvoted: !!myVote,
  };

  const comments: ReportComment[] = (commentRows ?? []).map((row) => {
    const author = allAuthors.get(row.user_id) ?? null;
    return {
      id: row.id,
      report_id: row.report_id,
      user_id: row.user_id,
      body: row.body,
      created_at: row.created_at,
      author,
      is_owner_comment: isReportsOwnerUsername(author?.username),
    };
  });

  return { report, comments, error: null };
}

export async function createReport(input: {
  title: string;
  description: string;
  visibility: ReportVisibility;
}): Promise<{ id: string | null; error: string | null }> {
  const user = await getClientUser();
  if (!user) return { id: null, error: "You must be signed in." };

  const title = input.title.trim();
  const description = input.description.trim();
  if (!title) return { id: null, error: "Title is required." };
  if (!description) return { id: null, error: "Description is required." };

  const supabase = createClient();
  const { data, error } = await supabase
    .from("reports")
    .insert({
      user_id: user.id,
      title,
      description,
      visibility: input.visibility,
      status: "open",
      type: null,
      extra: {},
    })
    .select("id")
    .single();

  if (error) return { id: null, error: error.message };
  return { id: data.id, error: null };
}

export async function updateReportStatus(
  reportId: string,
  status: ReportStatus,
): Promise<{ error: string | null }> {
  const supabase = createClient();
  const { error } = await supabase
    .from("reports")
    .update({ status })
    .eq("id", reportId);
  return { error: error?.message ?? null };
}

export async function updateReportContent(
  reportId: string,
  input: {
    title: string;
    description: string;
    visibility: ReportVisibility;
  },
): Promise<{ error: string | null }> {
  const title = input.title.trim();
  const description = input.description.trim();
  if (!title) return { error: "Title is required." };
  if (!description) return { error: "Description is required." };

  const supabase = createClient();
  const { error } = await supabase
    .from("reports")
    .update({
      title,
      description,
      visibility: input.visibility,
    })
    .eq("id", reportId);
  return { error: error?.message ?? null };
}

export async function deleteReport(
  reportId: string,
): Promise<{ error: string | null }> {
  const supabase = createClient();
  const { error } = await supabase.from("reports").delete().eq("id", reportId);
  return { error: error?.message ?? null };
}

export async function toggleReportUpvote(
  reportId: string,
  currentlyUpvoted: boolean,
): Promise<{ error: string | null }> {
  const user = await getClientUser();
  if (!user) return { error: "You must be signed in." };

  const supabase = createClient();
  if (currentlyUpvoted) {
    const { error } = await supabase
      .from("report_votes")
      .delete()
      .eq("report_id", reportId)
      .eq("user_id", user.id);
    return { error: error?.message ?? null };
  }

  const { error } = await supabase.from("report_votes").insert({
    report_id: reportId,
    user_id: user.id,
  });
  return { error: error?.message ?? null };
}

export async function addReportComment(
  reportId: string,
  body: string,
): Promise<{ error: string | null }> {
  const user = await getClientUser();
  if (!user) return { error: "You must be signed in." };

  const trimmed = body.trim();
  if (!trimmed) return { error: "Comment cannot be empty." };

  const supabase = createClient();
  const { error } = await supabase.from("report_comments").insert({
    report_id: reportId,
    user_id: user.id,
    body: trimmed,
  });
  return { error: error?.message ?? null };
}
