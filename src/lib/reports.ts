import { createClient } from "@/lib/supabase/client";
import { getClientUser } from "@/lib/supabase/auth-user";
import type { Json } from "@/lib/supabase/database.types";
import { SITE_OWNER_USER_ID } from "@/lib/site-owner";

export const REPORTS_OWNER_USERNAME = "Red Creeper";
export const REPORTS_OWNER_USER_ID = SITE_OWNER_USER_ID;
export const REPORT_ATTACHMENT_BUCKET = "report-attachments";
export const REPORT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const REPORT_ATTACHMENT_MAX_COUNT = 8;
export const REPORT_COMMENT_ATTACHMENT_MAX_COUNT = 4;

export type ReportVisibility = "public" | "private";
export type ReportStatus =
  | "open"
  | "in_progress"
  | "done"
  | "closed"
  | "wontfix";
export type ReportCategory = "bug" | "feature" | "player";
export type ReportVoteDirection = 1 | -1;
export type ReportSortMode =
  | "newest"
  | "upvotes"
  | "downvotes"
  | "score";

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
  wontfix: "Won't Fix",
};

export const REPORT_CATEGORIES: ReportCategory[] = [
  "bug",
  "feature",
  "player",
];

export const REPORT_CATEGORY_LABELS: Record<ReportCategory, string> = {
  bug: "Bug",
  feature: "Feature",
  player: "Player",
};

export type BugDetails = {
  steps: string;
  expected: string;
  actual: string;
  location: string;
};

export type PlayerDetails = {
  reported_username: string;
  what_happened: string;
  context: string;
};

export type FeatureDetails = Record<string, never>;

export type ReportDetails =
  | { category: "bug"; fields: BugDetails }
  | { category: "feature"; fields: FeatureDetails }
  | { category: "player"; fields: PlayerDetails };

export type ReportAuthor = {
  id: string;
  username: string;
  avatar_url: string | null;
};

export type ReportAttachment = {
  id: string;
  report_id: string;
  comment_id: string | null;
  storage_path: string;
  mime_type: string;
  byte_size: number | null;
  sort_order: number;
  url: string | null;
};

export type ReportListItem = {
  id: string;
  created_at: string;
  user_id: string;
  title: string;
  description: string;
  visibility: ReportVisibility;
  status: ReportStatus;
  category: ReportCategory;
  details: BugDetails | PlayerDetails | FeatureDetails;
  author: ReportAuthor | null;
  /** True when the submitter's username is the reports owner. */
  authored_by_owner: boolean;
  upvote_count: number;
  downvote_count: number;
  score: number;
  comment_count: number;
  viewer_vote: ReportVoteDirection | null;
  attachment_count: number;
};

export type ReportComment = {
  id: string;
  report_id: string;
  user_id: string;
  body: string;
  created_at: string;
  author: ReportAuthor | null;
  is_owner_comment: boolean;
  attachments: ReportAttachment[];
};

export function isReportsOwnerUsername(username: string | null | undefined) {
  return username === REPORTS_OWNER_USERNAME;
}

export function isReportsOwnerUserId(userId: string | null | undefined) {
  return !!userId && userId === REPORTS_OWNER_USER_ID;
}

/** Flatten searchable text from a report (title, description, category extras). */
export function reportSearchHaystack(report: ReportListItem): string {
  const parts: string[] = [
    report.title,
    report.description,
    REPORT_CATEGORY_LABELS[report.category],
  ];
  if (report.category === "bug") {
    const d = report.details as BugDetails;
    parts.push(d.steps, d.expected, d.actual, d.location);
  } else if (report.category === "player") {
    const d = report.details as PlayerDetails;
    parts.push(d.reported_username, d.what_happened, d.context);
  }
  return parts.filter(Boolean).join("\n").toLowerCase();
}

export function reportMatchesSearch(
  report: ReportListItem,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = reportSearchHaystack(report);
  return q.split(/\s+/).every((token) => haystack.includes(token));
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

function asCategory(value: string): ReportCategory {
  if (value === "bug" || value === "feature" || value === "player") {
    return value;
  }
  return "feature";
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function emptyBugDetails(): BugDetails {
  return { steps: "", expected: "", actual: "", location: "" };
}

export function emptyPlayerDetails(): PlayerDetails {
  return { reported_username: "", what_happened: "", context: "" };
}

export function parseReportDetails(
  category: ReportCategory,
  extra: unknown,
): BugDetails | PlayerDetails | FeatureDetails {
  const raw = asRecord(extra);
  if (category === "bug") {
    return {
      steps: asString(raw.steps),
      expected: asString(raw.expected),
      actual: asString(raw.actual),
      location: asString(raw.location),
    };
  }
  if (category === "player") {
    return {
      reported_username: asString(raw.reported_username),
      what_happened: asString(raw.what_happened),
      context: asString(raw.context),
    };
  }
  return {};
}

export function serializeReportDetails(
  category: ReportCategory,
  details: BugDetails | PlayerDetails | FeatureDetails,
): Json {
  if (category === "bug") {
    const d = details as BugDetails;
    return {
      steps: d.steps.trim(),
      expected: d.expected.trim(),
      actual: d.actual.trim(),
      location: d.location.trim(),
    };
  }
  if (category === "player") {
    const d = details as PlayerDetails;
    return {
      reported_username: d.reported_username.trim(),
      what_happened: d.what_happened.trim(),
      context: d.context.trim(),
    };
  }
  return {};
}

export function validateCategoryDetails(
  category: ReportCategory,
  details: BugDetails | PlayerDetails | FeatureDetails,
): string | null {
  if (category === "bug") {
    const d = details as BugDetails;
    if (!d.steps.trim()) return "Steps to reproduce are required.";
    if (!d.expected.trim()) return "Expected behavior is required.";
    if (!d.actual.trim()) return "Actual behavior is required.";
    if (!d.location.trim()) return "Location is required.";
    if (d.steps.trim().length > 4000) {
      return "Steps must be 4000 characters or fewer.";
    }
    if (d.expected.trim().length > 2000) {
      return "Expected behavior must be 2000 characters or fewer.";
    }
    if (d.actual.trim().length > 2000) {
      return "Actual behavior must be 2000 characters or fewer.";
    }
    if (d.location.trim().length > 200) {
      return "Location must be 200 characters or fewer.";
    }
    return null;
  }
  if (category === "player") {
    const d = details as PlayerDetails;
    if (!d.reported_username.trim()) {
      return "Username of the person being reported is required.";
    }
    if (!d.what_happened.trim()) return "What happened is required.";
    if (!d.context.trim()) return "Where / context is required.";
    if (d.reported_username.trim().length > 64) {
      return "Username must be 64 characters or fewer.";
    }
    if (d.what_happened.trim().length > 4000) {
      return "What happened must be 4000 characters or fewer.";
    }
    if (d.context.trim().length > 200) {
      return "Where / context must be 200 characters or fewer.";
    }
    return null;
  }
  return null;
}

async function loadAuthorsByIds(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, ReportAuthor>();
  if (unique.length === 0) return { authors: map, error: null as string | null };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, avatar_url")
    .in("id", unique);
  if (error) return { authors: map, error: error.message };
  for (const row of data ?? []) {
    map.set(row.id, {
      id: row.id,
      username: row.username,
      avatar_url: row.avatar_url,
    });
  }
  return { authors: map, error: null as string | null };
}

type VoteRow = { report_id: string; direction: number };

function tallyVotes(votes: VoteRow[] | null) {
  const up = new Map<string, number>();
  const down = new Map<string, number>();
  for (const vote of votes ?? []) {
    if (vote.direction === 1) {
      up.set(vote.report_id, (up.get(vote.report_id) ?? 0) + 1);
    } else if (vote.direction === -1) {
      down.set(vote.report_id, (down.get(vote.report_id) ?? 0) + 1);
    }
  }
  return { up, down };
}

function safeFileName(name: string) {
  return name.replace(/[^\w.\-]+/g, "_").slice(0, 80) || "image";
}

async function signAttachmentPaths(
  paths: string[],
): Promise<{ urls: Map<string, string>; error: string | null }> {
  const urls = new Map<string, string>();
  if (paths.length === 0) return { urls, error: null };
  const supabase = createClient();
  const { data, error } = await supabase.storage
    .from(REPORT_ATTACHMENT_BUCKET)
    .createSignedUrls(paths, 60 * 60);
  if (error) return { urls, error: error.message };
  for (const row of data ?? []) {
    if (row.path && row.signedUrl) {
      urls.set(row.path, row.signedUrl);
    }
  }
  // A missing object should not hide the rest of the report. The insert
  // policy now rejects paths that are not in report-attachments.
  return { urls, error: null };
}

export async function loadReports(opts: {
  viewerId: string;
  visibility?: "all" | ReportVisibility;
  category?: "all" | ReportCategory;
  status?: "all" | ReportStatus;
  sort?: ReportSortMode;
}): Promise<{ reports: ReportListItem[]; error: string | null }> {
  const supabase = createClient();
  let query = supabase
    .from("reports")
    .select(
      "id, created_at, user_id, title, description, visibility, status, category, extra",
    );

  if (opts.visibility === "public" || opts.visibility === "private") {
    query = query.eq("visibility", opts.visibility);
  }
  if (opts.category && opts.category !== "all") {
    query = query.eq("category", opts.category);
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

  const { authors, error: authorsError } = await loadAuthorsByIds(
    rows.map((row) => row.user_id),
  );
  if (authorsError) return { reports: [], error: authorsError };

  const [
    { data: votes, error: votesError },
    { data: comments, error: commentsError },
    { data: myVotes, error: myVotesError },
    { data: atts, error: attsError },
  ] = await Promise.all([
    supabase
      .from("report_votes")
      .select("report_id, direction")
      .in("report_id", ids),
    supabase.from("report_comments").select("report_id").in("report_id", ids),
    supabase
      .from("report_votes")
      .select("report_id, direction")
      .eq("user_id", opts.viewerId)
      .in("report_id", ids),
    supabase
      .from("report_attachments")
      .select("report_id, comment_id")
      .in("report_id", ids)
      .is("comment_id", null),
  ]);
  const listError =
    votesError?.message ||
    commentsError?.message ||
    myVotesError?.message ||
    attsError?.message ||
    null;
  if (listError) return { reports: [], error: listError };

  const { up: upvoteCounts, down: downvoteCounts } = tallyVotes(
    (votes ?? []) as VoteRow[],
  );
  const commentCounts = new Map<string, number>();
  for (const comment of comments ?? []) {
    commentCounts.set(
      comment.report_id,
      (commentCounts.get(comment.report_id) ?? 0) + 1,
    );
  }
  const attachmentCounts = new Map<string, number>();
  for (const att of atts ?? []) {
    attachmentCounts.set(
      att.report_id,
      (attachmentCounts.get(att.report_id) ?? 0) + 1,
    );
  }
  const myVoteMap = new Map<string, ReportVoteDirection>();
  for (const vote of myVotes ?? []) {
    if (vote.direction === 1 || vote.direction === -1) {
      myVoteMap.set(vote.report_id, vote.direction);
    }
  }

  let reports: ReportListItem[] = rows.map((row) => {
    const visibility = asVisibility(String(row.visibility));
    const category = asCategory(String(row.category));
    const author = authors.get(row.user_id) ?? null;
    const upvote_count =
      visibility === "public" ? (upvoteCounts.get(row.id) ?? 0) : 0;
    const downvote_count =
      visibility === "public" ? (downvoteCounts.get(row.id) ?? 0) : 0;
    return {
      id: row.id,
      created_at: row.created_at,
      user_id: row.user_id,
      title: row.title,
      description: row.description,
      visibility,
      status: asStatus(String(row.status)),
      category,
      details: parseReportDetails(category, row.extra),
      author,
      authored_by_owner: isReportsOwnerUserId(row.user_id),
      upvote_count,
      downvote_count,
      score: upvote_count - downvote_count,
      comment_count: commentCounts.get(row.id) ?? 0,
      viewer_vote: myVoteMap.get(row.id) ?? null,
      attachment_count: attachmentCounts.get(row.id) ?? 0,
    };
  });

  if (opts.sort === "upvotes") {
    reports = [...reports].sort((a, b) => {
      if (b.upvote_count !== a.upvote_count) {
        return b.upvote_count - a.upvote_count;
      }
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  } else if (opts.sort === "downvotes") {
    reports = [...reports].sort((a, b) => {
      if (b.downvote_count !== a.downvote_count) {
        return b.downvote_count - a.downvote_count;
      }
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  } else if (opts.sort === "score") {
    reports = [...reports].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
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
  attachments: ReportAttachment[];
  error: string | null;
}> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("reports")
    .select(
      "id, created_at, user_id, title, description, visibility, status, category, extra",
    )
    .eq("id", reportId)
    .maybeSingle();

  if (error) {
    return { report: null, comments: [], attachments: [], error: error.message };
  }
  if (!data) {
    return {
      report: null,
      comments: [],
      attachments: [],
      error: "Report not found.",
    };
  }

  const [
    { data: voteRows, error: voteError },
    { data: myVote, error: myVoteError },
    { data: commentRows, error: commentError },
    { data: attachmentRows, error: attachmentError },
  ] = await Promise.all([
    supabase
      .from("report_votes")
      .select("direction")
      .eq("report_id", reportId),
    supabase
      .from("report_votes")
      .select("direction")
      .eq("report_id", reportId)
      .eq("user_id", viewerId)
      .maybeSingle(),
    supabase
      .from("report_comments")
      .select("id, report_id, user_id, body, created_at")
      .eq("report_id", reportId)
      .order("created_at", { ascending: true }),
    supabase
      .from("report_attachments")
      .select(
        "id, report_id, comment_id, storage_path, mime_type, byte_size, sort_order",
      )
      .eq("report_id", reportId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
  ]);
  const detailError =
    voteError?.message ||
    myVoteError?.message ||
    commentError?.message ||
    attachmentError?.message ||
    null;
  if (detailError) {
    return {
      report: null,
      comments: [],
      attachments: [],
      error: detailError,
    };
  }

  const commentAuthorIds = (commentRows ?? []).map((row) => row.user_id);
  const { authors: allAuthors, error: authorsError } = await loadAuthorsByIds([
    data.user_id,
    ...commentAuthorIds,
  ]);
  if (authorsError) {
    return {
      report: null,
      comments: [],
      attachments: [],
      error: authorsError,
    };
  }

  let upvote_count = 0;
  let downvote_count = 0;
  for (const vote of voteRows ?? []) {
    if (vote.direction === 1) upvote_count += 1;
    else if (vote.direction === -1) downvote_count += 1;
  }

  const visibility = asVisibility(String(data.visibility));
  const category = asCategory(String(data.category));
  const author = allAuthors.get(data.user_id) ?? null;
  const viewer_vote =
    myVote?.direction === 1 || myVote?.direction === -1
      ? (myVote.direction as ReportVoteDirection)
      : null;

  const paths = (attachmentRows ?? []).map((row) => row.storage_path);
  const signed = await signAttachmentPaths(paths);
  if (signed.error) {
    return {
      report: null,
      comments: [],
      attachments: [],
      error: signed.error,
    };
  }

  const mappedAttachments: ReportAttachment[] = (attachmentRows ?? []).map(
    (row) => ({
      id: row.id,
      report_id: row.report_id,
      comment_id: row.comment_id ?? null,
      storage_path: row.storage_path,
      mime_type: row.mime_type,
      byte_size: row.byte_size,
      sort_order: row.sort_order,
      url: signed.urls.get(row.storage_path) ?? null,
    }),
  );

  const reportAttachments = mappedAttachments.filter((row) => !row.comment_id);
  const attachmentsByComment = new Map<string, ReportAttachment[]>();
  for (const att of mappedAttachments) {
    if (!att.comment_id) continue;
    const list = attachmentsByComment.get(att.comment_id) ?? [];
    list.push(att);
    attachmentsByComment.set(att.comment_id, list);
  }

  const report: ReportListItem = {
    id: data.id,
    created_at: data.created_at,
    user_id: data.user_id,
    title: data.title,
    description: data.description,
    visibility,
    status: asStatus(String(data.status)),
    category,
    details: parseReportDetails(category, data.extra),
    author,
    authored_by_owner: isReportsOwnerUserId(data.user_id),
    upvote_count: visibility === "public" ? upvote_count : 0,
    downvote_count: visibility === "public" ? downvote_count : 0,
    score: visibility === "public" ? upvote_count - downvote_count : 0,
    comment_count: (commentRows ?? []).length,
    viewer_vote: visibility === "public" ? viewer_vote : null,
    attachment_count: reportAttachments.length,
  };

  const comments: ReportComment[] = (commentRows ?? []).map((row) => {
    const commentAuthor = allAuthors.get(row.user_id) ?? null;
    return {
      id: row.id,
      report_id: row.report_id,
      user_id: row.user_id,
      body: row.body,
      created_at: row.created_at,
      author: commentAuthor,
      is_owner_comment: isReportsOwnerUserId(row.user_id),
      attachments: attachmentsByComment.get(row.id) ?? [],
    };
  });

  return { report, comments, attachments: reportAttachments, error: null };
}

export async function createReport(input: {
  title: string;
  description: string;
  visibility: ReportVisibility;
  category: ReportCategory;
  details: BugDetails | PlayerDetails | FeatureDetails;
  files?: File[];
}): Promise<{ id: string | null; error: string | null }> {
  const user = await getClientUser();
  if (!user) return { id: null, error: "You must be signed in." };

  const title = input.title.trim();
  const description = input.description.trim();
  if (!title) return { id: null, error: "Title is required." };
  if (!description) return { id: null, error: "Description is required." };
  if (title.length > 120) return { id: null, error: "Title must be 120 characters or fewer." };
  if (description.length > 4000) {
    return { id: null, error: "Description must be 4000 characters or fewer." };
  }

  const detailsError = validateCategoryDetails(input.category, input.details);
  if (detailsError) return { id: null, error: detailsError };

  const files = input.files ?? [];
  if (files.length > REPORT_ATTACHMENT_MAX_COUNT) {
    return {
      id: null,
      error: `You can attach up to ${REPORT_ATTACHMENT_MAX_COUNT} images.`,
    };
  }

  const supabase = createClient();
  const { data, error } = await supabase
    .from("reports")
    .insert({
      user_id: user.id,
      title,
      description,
      visibility: input.visibility,
      status: "open",
      category: input.category,
      type: null,
      extra: serializeReportDetails(input.category, input.details),
    })
    .select("id")
    .single();

  if (error) return { id: null, error: error.message };

  if (files.length > 0) {
    const uploadError = await uploadReportAttachments(data.id, files);
    if (uploadError) {
      return {
        id: data.id,
        error: `Report created, but some images failed: ${uploadError}`,
      };
    }
  }

  return { id: data.id, error: null };
}

export async function updateReportStatus(
  reportId: string,
  status: ReportStatus,
): Promise<{ error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("reports")
    .update({ status })
    .eq("id", reportId)
    .select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Could not update that report." };
  return { error: null };
}

export async function updateReportContent(
  reportId: string,
  input: {
    title: string;
    description: string;
    visibility: ReportVisibility;
    category: ReportCategory;
    details: BugDetails | PlayerDetails | FeatureDetails;
  },
): Promise<{ error: string | null }> {
  const title = input.title.trim();
  const description = input.description.trim();
  if (!title) return { error: "Title is required." };
  if (!description) return { error: "Description is required." };
  if (title.length > 120) return { error: "Title must be 120 characters or fewer." };
  if (description.length > 4000) {
    return { error: "Description must be 4000 characters or fewer." };
  }

  const detailsError = validateCategoryDetails(input.category, input.details);
  if (detailsError) return { error: detailsError };

  const supabase = createClient();
  const { data, error } = await supabase
    .from("reports")
    .update({
      title,
      description,
      visibility: input.visibility,
      category: input.category,
      extra: serializeReportDetails(input.category, input.details),
    })
    .eq("id", reportId)
    .select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Could not update that report." };
  return { error: null };
}

export async function deleteReport(
  reportId: string,
): Promise<{ error: string | null }> {
  const supabase = createClient();

  const { data: attachments, error: attachmentError } = await supabase
    .from("report_attachments")
    .select("storage_path")
    .eq("report_id", reportId);
  if (attachmentError) return { error: attachmentError.message };

  const paths = (attachments ?? []).map((row) => row.storage_path);
  // Storage remove needs SELECT, and report_storage_select requires the
  // report row. Remove files first, then delete the report.
  if (paths.length > 0) {
    const { error: storageError } = await supabase.storage
      .from(REPORT_ATTACHMENT_BUCKET)
      .remove(paths);
    if (storageError) return { error: storageError.message };
  }
  const { data: deleted, error } = await supabase
    .from("reports")
    .delete()
    .eq("id", reportId)
    .select("id");
  if (error) return { error: error.message };
  if (!deleted?.length) return { error: "Could not delete that report." };
  return { error: null };
}

export async function setReportVote(
  reportId: string,
  direction: ReportVoteDirection,
  current: ReportVoteDirection | null,
): Promise<{ error: string | null }> {
  const user = await getClientUser();
  if (!user) return { error: "You must be signed in." };

  const supabase = createClient();

  // Clicking the same vote again clears it.
  if (current === direction) {
    const { data, error } = await supabase
      .from("report_votes")
      .delete()
      .eq("report_id", reportId)
      .eq("user_id", user.id)
      .select("report_id");
    if (error) return { error: error.message };
    if (!data?.length) return { error: "Could not update that vote." };
    return { error: null };
  }

  if (current == null) {
    const { data, error } = await supabase
      .from("report_votes")
      .insert({
        report_id: reportId,
        user_id: user.id,
        direction,
      })
      .select("report_id");
    if (error) return { error: error.message };
    if (!data?.length) return { error: "Could not update that vote." };
    return { error: null };
  }

  const { data, error } = await supabase
    .from("report_votes")
    .update({ direction })
    .eq("report_id", reportId)
    .eq("user_id", user.id)
    .select("report_id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Could not update that vote." };
  return { error: null };
}

export async function addReportComment(
  reportId: string,
  body: string,
  files: File[] = [],
): Promise<{ error: string | null; warning?: string | null }> {
  const user = await getClientUser();
  if (!user) return { error: "You must be signed in." };

  const trimmed = body.trim();
  if (!trimmed && files.length === 0) {
    return { error: "Add a comment or at least one image." };
  }
  if (files.length > REPORT_COMMENT_ATTACHMENT_MAX_COUNT) {
    return {
      error: `You can attach up to ${REPORT_COMMENT_ATTACHMENT_MAX_COUNT} images per comment.`,
    };
  }

  const supabase = createClient();
  const { data, error } = await supabase
    .from("report_comments")
    .insert({
      report_id: reportId,
      user_id: user.id,
      body: trimmed,
    })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "Could not post comment." };

  if (files.length > 0) {
    const uploadError = await uploadReportCommentAttachments(
      reportId,
      data.id,
      files,
    );
    if (uploadError) {
      return {
        error: null,
        warning: `Comment posted, but images could not be uploaded: ${uploadError}`,
      };
    }
  }

  return { error: null };
}

export async function uploadReportCommentAttachments(
  reportId: string,
  commentId: string,
  files: File[],
): Promise<string | null> {
  if (files.length === 0) return null;
  const user = await getClientUser();
  if (!user) return "You must be signed in.";

  const supabase = createClient();
  const { count, error: countError } = await supabase
    .from("report_attachments")
    .select("*", { count: "exact", head: true })
    .eq("comment_id", commentId);
  if (countError) return "Could not check attachment count.";

  const existing = count ?? 0;
  if (existing + files.length > REPORT_COMMENT_ATTACHMENT_MAX_COUNT) {
    return `You can attach up to ${REPORT_COMMENT_ATTACHMENT_MAX_COUNT} images per comment.`;
  }

  const { fitImageToMaxBytes } = await import("@/lib/compress-image");
  const errors: string[] = [];

  const safeRasterTypes = new Set([
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
    "image/gif",
  ]);
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (!safeRasterTypes.has((file.type || "").toLowerCase())) {
      errors.push(`${file.name}: raster images only (PNG, JPEG, WebP, GIF)`);
      continue;
    }

    const fitted = await fitImageToMaxBytes(
      file,
      REPORT_ATTACHMENT_MAX_BYTES,
      { maxEdge: 4096 },
    );
    if (fitted.error) {
      errors.push(`${file.name}: ${fitted.error}`);
      continue;
    }

    const uploadFile = fitted.file;
    const path = `${reportId}/comments/${commentId}/${crypto.randomUUID()}-${safeFileName(uploadFile.name)}`;
    const { error: uploadError } = await supabase.storage
      .from(REPORT_ATTACHMENT_BUCKET)
      .upload(path, uploadFile, {
        contentType: uploadFile.type || "image/jpeg",
        upsert: false,
      });
    if (uploadError) {
      errors.push(`${file.name}: ${uploadError.message}`);
      continue;
    }

    const { error: rowError } = await supabase
      .from("report_attachments")
      .insert({
        report_id: reportId,
        comment_id: commentId,
        user_id: user.id,
        storage_path: path,
        mime_type: uploadFile.type || "image/jpeg",
        byte_size: uploadFile.size,
        sort_order: existing + i,
      });
    if (rowError) {
      await supabase.storage.from(REPORT_ATTACHMENT_BUCKET).remove([path]);
      errors.push(`${file.name}: ${rowError.message}`);
    }
  }

  return errors.length > 0 ? errors.join("; ") : null;
}

export async function uploadReportAttachments(
  reportId: string,
  files: File[],
): Promise<string | null> {
  if (files.length === 0) return null;
  const user = await getClientUser();
  if (!user) return "You must be signed in.";

  const supabase = createClient();
  const { count, error: countError } = await supabase
    .from("report_attachments")
    .select("*", { count: "exact", head: true })
    .eq("report_id", reportId)
    .is("comment_id", null);
  if (countError) return "Could not check attachment count.";

  const existing = count ?? 0;
  if (existing + files.length > REPORT_ATTACHMENT_MAX_COUNT) {
    return `You can attach up to ${REPORT_ATTACHMENT_MAX_COUNT} images.`;
  }

  const { fitImageToMaxBytes } = await import("@/lib/compress-image");
  const errors: string[] = [];

  const safeRasterTypes = new Set([
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
    "image/gif",
  ]);
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (!safeRasterTypes.has((file.type || "").toLowerCase())) {
      errors.push(`${file.name}: raster images only (PNG, JPEG, WebP, GIF)`);
      continue;
    }

    const fitted = await fitImageToMaxBytes(
      file,
      REPORT_ATTACHMENT_MAX_BYTES,
      { maxEdge: 4096 },
    );
    if (fitted.error) {
      errors.push(`${file.name}: ${fitted.error}`);
      continue;
    }

    const uploadFile = fitted.file;
    const path = `${reportId}/${crypto.randomUUID()}-${safeFileName(uploadFile.name)}`;
    const { error: uploadError } = await supabase.storage
      .from(REPORT_ATTACHMENT_BUCKET)
      .upload(path, uploadFile, {
        contentType: uploadFile.type || "image/jpeg",
        upsert: false,
      });
    if (uploadError) {
      errors.push(`${file.name}: ${uploadError.message}`);
      continue;
    }

    const { error: rowError } = await supabase
      .from("report_attachments")
      .insert({
        report_id: reportId,
        user_id: user.id,
        storage_path: path,
        mime_type: uploadFile.type || "image/jpeg",
        byte_size: uploadFile.size,
        sort_order: existing + i,
      });
    if (rowError) {
      await supabase.storage.from(REPORT_ATTACHMENT_BUCKET).remove([path]);
      errors.push(`${file.name}: ${rowError.message}`);
    }
  }

  return errors.length > 0 ? errors.join("; ") : null;
}

export async function deleteReportAttachment(
  attachment: Pick<ReportAttachment, "id" | "storage_path">,
): Promise<{ error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("report_attachments")
    .delete()
    .eq("id", attachment.id)
    .select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Could not delete that attachment." };
  const { error: storageError } = await supabase.storage
    .from(REPORT_ATTACHMENT_BUCKET)
    .remove([attachment.storage_path]);
  return { error: storageError?.message ?? null };
}
