"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ChevronUp,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import {
  REPORT_STATUS_LABELS,
  REPORT_STATUSES,
  addReportComment,
  createReport,
  deleteReport,
  isReportsOwnerUsername,
  loadReportDetail,
  loadReports,
  toggleReportUpvote,
  updateReportContent,
  updateReportStatus,
  type ReportComment,
  type ReportListItem,
  type ReportStatus,
  type ReportVisibility,
} from "@/lib/reports";

type View =
  | { kind: "list" }
  | { kind: "new" }
  | { kind: "detail"; id: string };

type VisibilityFilter = "all" | ReportVisibility;
type StatusFilter = "all" | ReportStatus;
type SortMode = "newest" | "upvotes";

const FIELD =
  "w-full rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-input,#383a40)] px-3 py-2.5 text-sm text-[var(--ms-text,#dbdee1)] outline-none transition placeholder:text-[var(--ms-text-faint,#6d6f78)] focus:border-accent/60 focus:ring-1 focus:ring-accent-ring";

const LABEL =
  "text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]";

function formatDate(iso: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function StatusBadge({ status }: { status: ReportStatus }) {
  const styles: Record<ReportStatus, string> = {
    open: "bg-accent/15 text-accent ring-accent/30",
    in_progress: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    done: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    closed: "bg-white/10 text-[var(--ms-text-muted,#949ba4)] ring-white/10",
    wontfix: "bg-white/5 text-[var(--ms-text-faint,#6d6f78)] ring-white/10",
  };
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ${styles[status]}`}
    >
      {REPORT_STATUS_LABELS[status]}
    </span>
  );
}

function VisibilityBadge({ visibility }: { visibility: ReportVisibility }) {
  if (visibility === "private") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-white/5 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)] ring-1 ring-white/10">
        <Lock className="h-3 w-3" strokeWidth={2} />
        Private
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-sky-300 ring-1 ring-sky-500/25">
      Public
    </span>
  );
}

function OwnerAuthoredBadge() {
  return (
    <span className="inline-flex items-center rounded-md bg-accent/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-accent ring-1 ring-accent/35">
      Owner
    </span>
  );
}

export function ReportsPage() {
  const { user, profile, loading: profileLoading } = useCurrentProfile();
  const isOwner = isReportsOwnerUsername(profile?.username);
  const [view, setView] = useState<View>({ kind: "list" });
  const [reports, setReports] = useState<ReportListItem[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);

  const [visibilityFilter, setVisibilityFilter] =
    useState<VisibilityFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("newest");

  const [detail, setDetail] = useState<ReportListItem | null>(null);
  const [comments, setComments] = useState<ReportComment[]>([]);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newVisibility, setNewVisibility] =
    useState<ReportVisibility>("public");
  const [newError, setNewError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [commentBody, setCommentBody] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentBusy, setCommentBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [voteBusy, setVoteBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editVisibility, setEditVisibility] =
    useState<ReportVisibility>("public");
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const refreshList = useCallback(async () => {
    if (!user) {
      setReports([]);
      setListLoading(false);
      return;
    }
    setListLoading(true);
    setListError(null);
    const { reports: next, error } = await loadReports({
      viewerId: user.id,
      visibility: visibilityFilter,
      status: statusFilter,
      sort: sortMode,
    });
    setListLoading(false);
    if (error) {
      setListError(error);
      setReports([]);
      return;
    }
    setReports(next);
  }, [user, visibilityFilter, statusFilter, sortMode]);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const openDetail = useCallback(
    async (id: string) => {
      if (!user) return;
      setView({ kind: "detail", id });
      setDetailLoading(true);
      setDetailError(null);
      setCommentBody("");
      setCommentError(null);
      setEditing(false);
      setEditError(null);
      setConfirmDelete(false);
      const { report, comments: nextComments, error } = await loadReportDetail(
        id,
        user.id,
      );
      setDetailLoading(false);
      if (error || !report) {
        setDetail(null);
        setComments([]);
        setDetailError(error ?? "Report not found.");
        return;
      }
      setDetail(report);
      setComments(nextComments);
      setEditTitle(report.title);
      setEditDescription(report.description);
      setEditVisibility(report.visibility);
    },
    [user],
  );

  function canManageReport(report: ReportListItem) {
    // Authors manage their own; owner has full moderation on any report.
    return report.user_id === user?.id || isOwner;
  }

  function startEdit() {
    if (!detail) return;
    setEditTitle(detail.title);
    setEditDescription(detail.description);
    setEditVisibility(detail.visibility);
    setEditError(null);
    setConfirmDelete(false);
    setEditing(true);
  }

  async function handleSaveEdit(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setEditBusy(true);
    setEditError(null);
    const { error } = await updateReportContent(detail.id, {
      title: editTitle,
      description: editDescription,
      visibility: editVisibility,
    });
    setEditBusy(false);
    if (error) {
      setEditError(error);
      return;
    }
    setEditing(false);
    await openDetail(detail.id);
    await refreshList();
  }

  async function handleDelete() {
    if (!detail) return;
    setDeleteBusy(true);
    setDetailError(null);
    const { error } = await deleteReport(detail.id);
    setDeleteBusy(false);
    if (error) {
      setDetailError(error);
      setConfirmDelete(false);
      return;
    }
    setConfirmDelete(false);
    setDetail(null);
    setEditing(false);
    setView({ kind: "list" });
    await refreshList();
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setNewError(null);
    const { id, error } = await createReport({
      title: newTitle,
      description: newDescription,
      visibility: newVisibility,
    });
    setSubmitting(false);
    if (error || !id) {
      setNewError(error ?? "Could not create report.");
      return;
    }
    setNewTitle("");
    setNewDescription("");
    setNewVisibility("public");
    await refreshList();
    await openDetail(id);
  }

  async function handleStatusChange(status: ReportStatus) {
    if (!detail || !isOwner) return;
    setStatusBusy(true);
    const { error } = await updateReportStatus(detail.id, status);
    setStatusBusy(false);
    if (error) {
      setDetailError(error);
      return;
    }
    setDetail({ ...detail, status });
    setReports((prev) =>
      prev.map((row) => (row.id === detail.id ? { ...row, status } : row)),
    );
  }

  async function handleToggleVote() {
    if (!detail || detail.visibility !== "public" || voteBusy) return;
    setVoteBusy(true);
    const next = !detail.viewer_upvoted;
    const { error } = await toggleReportUpvote(detail.id, detail.viewer_upvoted);
    setVoteBusy(false);
    if (error) {
      setDetailError(error);
      return;
    }
    const upvote_count = Math.max(
      0,
      detail.upvote_count + (next ? 1 : -1),
    );
    const updated = {
      ...detail,
      viewer_upvoted: next,
      upvote_count,
    };
    setDetail(updated);
    setReports((prev) =>
      prev.map((row) => (row.id === detail.id ? { ...updated } : row)),
    );
  }

  async function handleComment(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setCommentBusy(true);
    setCommentError(null);
    const { error } = await addReportComment(detail.id, commentBody);
    setCommentBusy(false);
    if (error) {
      setCommentError(error);
      return;
    }
    setCommentBody("");
    await openDetail(detail.id);
    await refreshList();
  }

  if (profileLoading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[var(--ms-rail,#1a1b1e)] text-sm text-[var(--ms-text-muted,#949ba4)]">
        Loading…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[var(--ms-rail,#1a1b1e)] px-6 text-center text-sm text-[var(--ms-text-muted,#949ba4)]">
        Sign in to view and submit reports.
      </div>
    );
  }

  return (
    <div className="relative flex w-full min-w-0 flex-1 flex-col bg-[var(--ms-rail,#1a1b1e)] text-[var(--ms-text,#dbdee1)]">
      <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col px-5 py-8 sm:px-8 sm:py-10">
        {view.kind === "list" ? (
          <>
            <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                  Reports
                </h1>
                <p className="mt-2 text-sm text-[var(--ms-text-muted,#949ba4)]">
                  Track bugs, ideas, and feedback.
                  {isOwner ? " You have owner access." : null}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNewError(null);
                  setView({ kind: "new" });
                }}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                New Report
              </button>
            </header>

            <div className="mt-6 flex flex-col gap-3 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4 sm:p-4">
              <label className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-[11rem]">
                <span className={LABEL}>Type</span>
                <select
                  value={visibilityFilter}
                  onChange={(e) =>
                    setVisibilityFilter(e.target.value as VisibilityFilter)
                  }
                  className={FIELD}
                >
                  <option value="all">All</option>
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
              </label>
              <label className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-[12rem]">
                <span className={LABEL}>Status</span>
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as StatusFilter)
                  }
                  className={FIELD}
                >
                  <option value="all">All</option>
                  {REPORT_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {REPORT_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-[12rem]">
                <span className={LABEL}>Sort</span>
                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className={FIELD}
                >
                  <option value="newest">Newest</option>
                  <option value="upvotes">Most upvoted</option>
                </select>
              </label>
            </div>

            <div className="mt-6 flex flex-col gap-3">
              {listLoading ? (
                <p className="text-sm text-[var(--ms-text-muted,#949ba4)]">
                  Loading reports…
                </p>
              ) : null}
              {listError ? (
                <p className="text-sm text-[#ed4245]">{listError}</p>
              ) : null}
              {!listLoading && !listError && reports.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)]/60 px-5 py-10 text-center">
                  <p className="text-sm text-[var(--ms-text-muted,#949ba4)]">
                    No reports match these filters.
                  </p>
                </div>
              ) : null}
              {reports.map((report) => (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => void openDetail(report.id)}
                  className="rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-4 text-left transition-colors hover:border-[#3f4147] sm:p-5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <VisibilityBadge visibility={report.visibility} />
                    <StatusBadge status={report.status} />
                    {report.authored_by_owner ? <OwnerAuthoredBadge /> : null}
                  </div>
                  <h2 className="mt-3 text-base font-semibold text-white">
                    {report.title}
                  </h2>
                  <p className="mt-1 line-clamp-2 text-sm text-[var(--ms-text-muted,#949ba4)]">
                    {report.description}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--ms-text-faint,#6d6f78)]">
                    <span>{report.author?.username ?? "Unknown"}</span>
                    <span>{formatDate(report.created_at)}</span>
                    {report.visibility === "public" ? (
                      <span className="inline-flex items-center gap-1">
                        <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                        {report.upvote_count}
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} />
                      {report.comment_count}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </>
        ) : null}

        {view.kind === "new" ? (
          <section className="mx-auto w-full max-w-xl">
            <button
              type="button"
              onClick={() => setView({ kind: "list" })}
              className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--ms-text-muted,#949ba4)] transition-colors hover:text-accent"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
              Back
            </button>
            <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              New Report
            </h1>
            <form
              onSubmit={(e) => void handleCreate(e)}
              className="mt-6 space-y-4 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6"
              noValidate
            >
              <div>
                <label htmlFor="report-title" className={`block ${LABEL}`}>
                  Title <span className="text-accent">*</span>
                </label>
                <input
                  id="report-title"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className={`${FIELD} mt-1.5`}
                  maxLength={120}
                  placeholder="Short summary"
                  required
                />
              </div>
              <div>
                <label htmlFor="report-description" className={`block ${LABEL}`}>
                  Description <span className="text-accent">*</span>
                </label>
                <textarea
                  id="report-description"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  className={`${FIELD} mt-1.5 min-h-[140px] resize-y`}
                  maxLength={4000}
                  placeholder="What should we know?"
                  required
                />
              </div>
              <fieldset>
                <legend className={LABEL}>Type</legend>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        value: "public" as const,
                        title: "Public",
                        body: "Visible to everyone. Can be upvoted.",
                      },
                      {
                        value: "private" as const,
                        title: "Private",
                        body: "Only you and the owner can see this.",
                      },
                    ] as const
                  ).map((option) => {
                    const selected = newVisibility === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setNewVisibility(option.value)}
                        className={`rounded-md border px-3 py-3 text-left transition-colors ${
                          selected
                            ? "border-accent/60 bg-accent/10"
                            : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] hover:border-[#3f4147]"
                        }`}
                      >
                        <span className="block text-sm font-semibold text-white">
                          {option.title}
                        </span>
                        <span className="mt-1 block text-xs text-[var(--ms-text-muted,#949ba4)]">
                          {option.body}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              {newError ? (
                <p className="text-sm text-[#ed4245]">{newError}</p>
              ) : null}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
              >
                {submitting ? "Submitting…" : "Submit report"}
              </button>
            </form>
          </section>
        ) : null}

        {view.kind === "detail" ? (
          <section className="mx-auto w-full max-w-2xl">
            <button
              type="button"
              onClick={() => {
                setView({ kind: "list" });
                setDetail(null);
                void refreshList();
              }}
              className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--ms-text-muted,#949ba4)] transition-colors hover:text-accent"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
              Back to reports
            </button>

            {detailLoading ? (
              <p className="text-sm text-[var(--ms-text-muted,#949ba4)]">
                Loading…
              </p>
            ) : null}
            {detailError ? (
              <p className="text-sm text-[#ed4245]">{detailError}</p>
            ) : null}

            {detail ? (
              <div className="space-y-6">
                <div className="rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <VisibilityBadge visibility={detail.visibility} />
                    <StatusBadge status={detail.status} />
                    {detail.authored_by_owner ? <OwnerAuthoredBadge /> : null}
                  </div>

                  {editing ? (
                    <form
                      onSubmit={(e) => void handleSaveEdit(e)}
                      className="mt-4 space-y-4"
                      noValidate
                    >
                      <div>
                        <label htmlFor="edit-title" className={`block ${LABEL}`}>
                          Title
                        </label>
                        <input
                          id="edit-title"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className={`${FIELD} mt-1.5`}
                          maxLength={120}
                          required
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="edit-description"
                          className={`block ${LABEL}`}
                        >
                          Description
                        </label>
                        <textarea
                          id="edit-description"
                          value={editDescription}
                          onChange={(e) => setEditDescription(e.target.value)}
                          className={`${FIELD} mt-1.5 min-h-[140px] resize-y`}
                          maxLength={4000}
                          required
                        />
                      </div>
                      <fieldset>
                        <legend className={LABEL}>Type</legend>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          {(
                            [
                              { value: "public" as const, title: "Public" },
                              { value: "private" as const, title: "Private" },
                            ] as const
                          ).map((option) => {
                            const selected = editVisibility === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                onClick={() => setEditVisibility(option.value)}
                                className={`rounded-md border px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
                                  selected
                                    ? "border-accent/60 bg-accent/10 text-white"
                                    : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] hover:border-[#3f4147]"
                                }`}
                              >
                                {option.title}
                              </button>
                            );
                          })}
                        </div>
                      </fieldset>
                      {editError ? (
                        <p className="text-sm text-[#ed4245]">{editError}</p>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="submit"
                          disabled={editBusy}
                          className="inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
                        >
                          {editBusy ? "Saving…" : "Save changes"}
                        </button>
                        <button
                          type="button"
                          disabled={editBusy}
                          onClick={() => {
                            setEditing(false);
                            setEditError(null);
                          }}
                          className="inline-flex h-10 items-center justify-center rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-4 text-sm font-semibold text-[var(--ms-text,#dbdee1)] transition-colors hover:border-[#3f4147] disabled:opacity-60"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white">
                        {detail.title}
                      </h1>
                      <p className="mt-2 text-xs text-[var(--ms-text-faint,#6d6f78)]">
                        {detail.author?.username ?? "Unknown"} ·{" "}
                        {formatDate(detail.created_at)}
                      </p>
                      <p className="mt-5 whitespace-pre-wrap text-sm leading-relaxed text-[var(--ms-text,#dbdee1)]">
                        {detail.description}
                      </p>
                    </>
                  )}

                  {!editing ? (
                    <div className="mt-6 flex flex-col gap-3 border-t border-[var(--ms-border,#1e1f22)] pt-5">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        {detail.visibility === "public" ? (
                          <button
                            type="button"
                            disabled={voteBusy}
                            onClick={() => void handleToggleVote()}
                            className={`inline-flex h-10 items-center gap-2 rounded-md border px-3 text-sm font-semibold transition-colors disabled:opacity-60 ${
                              detail.viewer_upvoted
                                ? "border-accent/50 bg-accent/15 text-accent"
                                : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] text-[var(--ms-text,#dbdee1)] hover:border-[#3f4147]"
                            }`}
                          >
                            <ChevronUp className="h-4 w-4" strokeWidth={2} />
                            {detail.upvote_count}
                            <span className="font-medium">
                              {detail.viewer_upvoted ? "Upvoted" : "Upvote"}
                            </span>
                          </button>
                        ) : (
                          <span className="text-xs text-[var(--ms-text-faint,#6d6f78)]">
                            Private reports are not upvoted.
                          </span>
                        )}

                        {isOwner ? (
                          <label className="flex items-center gap-2 text-sm">
                            <span className={LABEL}>Status</span>
                            <select
                              value={detail.status}
                              disabled={statusBusy}
                              onChange={(e) =>
                                void handleStatusChange(
                                  e.target.value as ReportStatus,
                                )
                              }
                              className={`${FIELD} w-auto min-w-[9rem]`}
                            >
                              {REPORT_STATUSES.map((status) => (
                                <option key={status} value={status}>
                                  {REPORT_STATUS_LABELS[status]}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}
                      </div>

                      {canManageReport(detail) ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={startEdit}
                            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-3 text-sm font-medium text-[var(--ms-text,#dbdee1)] transition-colors hover:border-[#3f4147]"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(true)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#ed4245]/40 bg-[#ed4245]/10 px-3 text-sm font-medium text-[#ed4245] transition-colors hover:bg-[#ed4245]/15"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                            Delete
                          </button>
                        </div>
                      ) : null}

                      {confirmDelete ? (
                        <div className="rounded-md border border-[#ed4245]/35 bg-[#ed4245]/10 p-4">
                          <p className="text-sm font-medium text-white">
                            Delete this report?
                          </p>
                          <p className="mt-1 text-xs text-[var(--ms-text-muted,#949ba4)]">
                            This removes the report, its votes, and its
                            comments. This cannot be undone.
                          </p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={deleteBusy}
                              onClick={() => void handleDelete()}
                              className="inline-flex h-9 items-center justify-center rounded-md bg-[#ed4245] px-3 text-sm font-semibold text-white transition-colors hover:bg-[#c03537] disabled:opacity-60"
                            >
                              {deleteBusy ? "Deleting…" : "Delete report"}
                            </button>
                            <button
                              type="button"
                              disabled={deleteBusy}
                              onClick={() => setConfirmDelete(false)}
                              className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-3 text-sm font-semibold text-[var(--ms-text,#dbdee1)] transition-colors hover:border-[#3f4147] disabled:opacity-60"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
                  <h2 className="text-sm font-semibold text-white">
                    Comments ({comments.length})
                  </h2>
                  <div className="mt-4 space-y-3">
                    {comments.length === 0 ? (
                      <p className="text-sm text-[var(--ms-text-muted,#949ba4)]">
                        No comments yet.
                      </p>
                    ) : null}
                    {comments.map((comment) => (
                      <article
                        key={comment.id}
                        className={`rounded-md border px-3 py-3 ${
                          comment.is_owner_comment
                            ? "border-accent/35 bg-accent/10"
                            : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              comment.is_owner_comment
                                ? "text-accent"
                                : "text-white"
                            }`}
                          >
                            {comment.author?.username ?? "Unknown"}
                            {comment.is_owner_comment ? " · Owner" : ""}
                          </span>
                          <span className="text-[var(--ms-text-faint,#6d6f78)]">
                            {formatDate(comment.created_at)}
                          </span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--ms-text,#dbdee1)]">
                          {comment.body}
                        </p>
                      </article>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => void handleComment(e)}
                    className="mt-5 space-y-3 border-t border-[var(--ms-border,#1e1f22)] pt-5"
                  >
                    <label htmlFor="report-comment" className={`block ${LABEL}`}>
                      Add a comment
                    </label>
                    <textarea
                      id="report-comment"
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      className={`${FIELD} min-h-[88px] resize-y`}
                      maxLength={4000}
                      placeholder="Write a comment…"
                    />
                    {commentError ? (
                      <p className="text-sm text-[#ed4245]">{commentError}</p>
                    ) : null}
                    <button
                      type="submit"
                      disabled={commentBusy || !commentBody.trim()}
                      className="inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {commentBusy ? "Posting…" : "Post comment"}
                    </button>
                  </form>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
