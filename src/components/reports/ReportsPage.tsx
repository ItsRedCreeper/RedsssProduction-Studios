"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ChangeEvent,
} from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { isSiteOwnerUserId } from "@/lib/site-owner";
import { createClient } from "@/lib/supabase/client";
import {
  REPORT_ATTACHMENT_MAX_COUNT,
  REPORT_COMMENT_ATTACHMENT_MAX_COUNT,
  REPORT_CATEGORIES,
  REPORT_CATEGORY_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_STATUSES,
  addReportComment,
  createReport,
  deleteReport,
  deleteReportAttachment,
  emptyBugDetails,
  emptyPlayerDetails,
  loadReportDetail,
  loadReports,
  reportMatchesSearch,
  setReportVote,
  updateReportContent,
  updateReportStatus,
  uploadReportAttachments,
  type BugDetails,
  type PlayerDetails,
  type ReportAttachment,
  type ReportCategory,
  type ReportComment,
  type ReportListItem,
  type ReportSortMode,
  type ReportStatus,
  type ReportVisibility,
  type ReportVoteDirection,
} from "@/lib/reports";

type View =
  | { kind: "list" }
  | { kind: "new" }
  | { kind: "detail"; id: string };

type VisibilityFilter = "all" | ReportVisibility;
type CategoryFilter = "all" | ReportCategory;
type StatusFilter = "all" | ReportStatus;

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

function CategoryBadge({ category }: { category: ReportCategory }) {
  const styles: Record<ReportCategory, string> = {
    bug: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    feature: "bg-violet-500/15 text-violet-300 ring-violet-500/30",
    player: "bg-orange-500/15 text-orange-300 ring-orange-500/30",
  };
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ${styles[category]}`}
    >
      {REPORT_CATEGORY_LABELS[category]}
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

function CategoryFields({
  category,
  bug,
  player,
  onBugChange,
  onPlayerChange,
}: {
  category: ReportCategory;
  bug: BugDetails;
  player: PlayerDetails;
  onBugChange: (next: BugDetails) => void;
  onPlayerChange: (next: PlayerDetails) => void;
}) {
  if (category === "feature") return null;

  if (category === "bug") {
    return (
      <div className="space-y-4">
        <div>
          <label className={`block ${LABEL}`}>
            Steps to reproduce <span className="text-accent">*</span>
          </label>
          <textarea
            value={bug.steps}
            onChange={(e) => onBugChange({ ...bug, steps: e.target.value })}
            className={`${FIELD} mt-1.5 min-h-[88px] resize-y`}
            maxLength={4000}
            required
          />
        </div>
        <div>
          <label className={`block ${LABEL}`}>
            Expected behavior <span className="text-accent">*</span>
          </label>
          <textarea
            value={bug.expected}
            onChange={(e) => onBugChange({ ...bug, expected: e.target.value })}
            className={`${FIELD} mt-1.5 min-h-[72px] resize-y`}
            maxLength={2000}
            required
          />
        </div>
        <div>
          <label className={`block ${LABEL}`}>
            Actual behavior <span className="text-accent">*</span>
          </label>
          <textarea
            value={bug.actual}
            onChange={(e) => onBugChange({ ...bug, actual: e.target.value })}
            className={`${FIELD} mt-1.5 min-h-[72px] resize-y`}
            maxLength={2000}
            required
          />
        </div>
        <div>
          <label className={`block ${LABEL}`}>
            Location <span className="text-accent">*</span>
          </label>
          <input
            value={bug.location}
            onChange={(e) => onBugChange({ ...bug, location: e.target.value })}
            className={`${FIELD} mt-1.5`}
            maxLength={200}
            placeholder="Which page or area?"
            required
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <label className={`block ${LABEL}`}>
          Username reported <span className="text-accent">*</span>
        </label>
        <input
          value={player.reported_username}
          onChange={(e) =>
            onPlayerChange({ ...player, reported_username: e.target.value })
          }
          className={`${FIELD} mt-1.5`}
          maxLength={64}
          required
        />
      </div>
      <div>
        <label className={`block ${LABEL}`}>
          What happened <span className="text-accent">*</span>
        </label>
        <textarea
          value={player.what_happened}
          onChange={(e) =>
            onPlayerChange({ ...player, what_happened: e.target.value })
          }
          className={`${FIELD} mt-1.5 min-h-[100px] resize-y`}
          maxLength={4000}
          required
        />
      </div>
      <div>
        <label className={`block ${LABEL}`}>
          Where / context <span className="text-accent">*</span>
        </label>
        <input
          value={player.context}
          onChange={(e) =>
            onPlayerChange({ ...player, context: e.target.value })
          }
          className={`${FIELD} mt-1.5`}
          maxLength={200}
          placeholder="Server, channel, page…"
          required
        />
      </div>
    </div>
  );
}

function DetailFields({ report }: { report: ReportListItem }) {
  if (report.category === "bug") {
    const d = report.details as BugDetails;
    return (
      <dl className="mt-5 space-y-4 border-t border-[var(--ms-border,#1e1f22)] pt-5">
        <div>
          <dt className={LABEL}>Steps to reproduce</dt>
          <dd className="mt-1.5 whitespace-pre-wrap text-sm text-[var(--ms-text,#dbdee1)]">
            {d.steps || "—"}
          </dd>
        </div>
        <div>
          <dt className={LABEL}>Expected behavior</dt>
          <dd className="mt-1.5 whitespace-pre-wrap text-sm text-[var(--ms-text,#dbdee1)]">
            {d.expected || "—"}
          </dd>
        </div>
        <div>
          <dt className={LABEL}>Actual behavior</dt>
          <dd className="mt-1.5 whitespace-pre-wrap text-sm text-[var(--ms-text,#dbdee1)]">
            {d.actual || "—"}
          </dd>
        </div>
        <div>
          <dt className={LABEL}>Location</dt>
          <dd className="mt-1.5 text-sm text-[var(--ms-text,#dbdee1)]">
            {d.location || "—"}
          </dd>
        </div>
      </dl>
    );
  }

  if (report.category === "player") {
    const d = report.details as PlayerDetails;
    return (
      <dl className="mt-5 space-y-4 border-t border-[var(--ms-border,#1e1f22)] pt-5">
        <div>
          <dt className={LABEL}>Username reported</dt>
          <dd className="mt-1.5 text-sm font-medium text-white">
            {d.reported_username || "—"}
          </dd>
        </div>
        <div>
          <dt className={LABEL}>What happened</dt>
          <dd className="mt-1.5 whitespace-pre-wrap text-sm text-[var(--ms-text,#dbdee1)]">
            {d.what_happened || "—"}
          </dd>
        </div>
        <div>
          <dt className={LABEL}>Where / context</dt>
          <dd className="mt-1.5 text-sm text-[var(--ms-text,#dbdee1)]">
            {d.context || "—"}
          </dd>
        </div>
      </dl>
    );
  }

  return null;
}

function ImagePicker({
  files,
  onChange,
  remaining,
  maxCount = REPORT_ATTACHMENT_MAX_COUNT,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  remaining: number;
  maxCount?: number;
}) {
  function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const allowed = new Set([
      "image/png",
      "image/jpeg",
      "image/jpg",
      "image/webp",
      "image/gif",
    ]);
    const picked = Array.from(event.target.files ?? []).filter((f) =>
      allowed.has((f.type || "").toLowerCase()),
    );
    event.target.value = "";
    if (picked.length === 0) return;
    const next = [...files, ...picked].slice(0, remaining + files.length);
    onChange(next.slice(0, maxCount));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-3 text-sm font-medium text-[var(--ms-text,#dbdee1)] transition-colors hover:border-[#3f4147]">
          <ImagePlus className="h-3.5 w-3.5" strokeWidth={2} />
          Add images
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={handleFiles}
            disabled={remaining <= 0}
          />
        </label>
        <span className="text-xs text-[var(--ms-text-faint,#6d6f78)]">
          {remaining} left · max {maxCount} images
        </span>
      </div>
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="flex items-center gap-2 rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-2 py-1.5 text-xs text-[var(--ms-text-muted,#949ba4)]"
            >
              <span className="max-w-[10rem] truncate">{file.name}</span>
              <button
                type="button"
                aria-label="Remove image"
                onClick={() =>
                  onChange(files.filter((_, i) => i !== index))
                }
                className="rounded p-0.5 text-[var(--ms-text-faint,#6d6f78)] hover:text-white"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ReportsPage() {
  const { user, loading: profileLoading } = useCurrentProfile();
  // UUID gate — don't wait on profile.username (loading clears before fetch).
  const isOwner = isSiteOwnerUserId(user?.id);
  const [view, setView] = useState<View>({ kind: "list" });
  const [reports, setReports] = useState<ReportListItem[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);

  const [visibilityFilter, setVisibilityFilter] =
    useState<VisibilityFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortMode, setSortMode] = useState<ReportSortMode>("newest");
  const [searchQuery, setSearchQuery] = useState("");

  const [detail, setDetail] = useState<ReportListItem | null>(null);
  const [comments, setComments] = useState<ReportComment[]>([]);
  const [attachments, setAttachments] = useState<ReportAttachment[]>([]);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const lightboxRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(!!lightboxUrl, () => setLightboxUrl(null));
  useFocusTrap(!!lightboxUrl, lightboxRef);
  const detailIdRef = useRef<string | null>(null);
  const editingRef = useRef(false);
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReportsResubAtRef = useRef(0);
  const [reportsLiveEpoch, setReportsLiveEpoch] = useState(0);

  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newVisibility, setNewVisibility] =
    useState<ReportVisibility>("public");
  const [newCategory, setNewCategory] = useState<ReportCategory>("bug");
  const [newBug, setNewBug] = useState<BugDetails>(emptyBugDetails());
  const [newPlayer, setNewPlayer] =
    useState<PlayerDetails>(emptyPlayerDetails());
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [newError, setNewError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [commentBody, setCommentBody] = useState("");
  const [commentFiles, setCommentFiles] = useState<File[]>([]);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentBusy, setCommentBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [voteBusy, setVoteBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editVisibility, setEditVisibility] =
    useState<ReportVisibility>("public");
  const [editCategory, setEditCategory] = useState<ReportCategory>("bug");
  const [editBug, setEditBug] = useState<BugDetails>(emptyBugDetails());
  const [editPlayer, setEditPlayer] =
    useState<PlayerDetails>(emptyPlayerDetails());
  const [editFiles, setEditFiles] = useState<File[]>([]);
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  editingRef.current = editing;

  const listSeqRef = useRef(0);

  const refreshList = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++listSeqRef.current;
      if (!user) {
        setReports([]);
        setListLoading(false);
        return;
      }
      if (!opts?.silent) {
        setListLoading(true);
        setListError(null);
      }
      const { reports: next, error } = await loadReports({
        viewerId: user.id,
        visibility: visibilityFilter,
        category: categoryFilter,
        status: statusFilter,
        sort: sortMode,
      });
      if (seq !== listSeqRef.current) return;
      if (!opts?.silent) setListLoading(false);
      if (error) {
        if (!opts?.silent) {
          setListError(error);
          setReports([]);
        }
        return;
      }
      setReports(next);
    },
    [user, visibilityFilter, categoryFilter, statusFilter, sortMode],
  );

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const applyDetailPayload = useCallback(
    (
      report: ReportListItem,
      nextComments: ReportComment[],
      nextAttachments: ReportAttachment[],
      opts?: { resetEditor?: boolean },
    ) => {
      setDetail(report);
      setComments(nextComments);
      setAttachments(nextAttachments);
      setDetailError(null);
      if (opts?.resetEditor) {
        setEditTitle(report.title);
        setEditDescription(report.description);
        setEditVisibility(report.visibility);
        setEditCategory(report.category);
        setEditBug(
          report.category === "bug"
            ? (report.details as BugDetails)
            : emptyBugDetails(),
        );
        setEditPlayer(
          report.category === "player"
            ? (report.details as PlayerDetails)
            : emptyPlayerDetails(),
        );
      }
    },
    [],
  );

  const syncDetail = useCallback(
    async (id: string, opts?: { quiet?: boolean; resetEditor?: boolean }) => {
      if (!user) return;
      if (!opts?.quiet) setDetailLoading(true);
      const {
        report,
        comments: nextComments,
        attachments: nextAttachments,
        error,
      } = await loadReportDetail(id, user.id);
      if (!opts?.quiet) setDetailLoading(false);

      if (error || !report) {
        // Only close when actually deleted/not found; keep state on transient refresh errors.
        if (error === "Report not found." || (!error && !report)) {
          if (detailIdRef.current === id) {
            detailIdRef.current = null;
            setDetail(null);
            setComments([]);
            setAttachments([]);
            setEditing(false);
            setView({ kind: "list" });
            setDetailError(null);
          }
        }
        return;
      }

      if (detailIdRef.current !== id) return;
      applyDetailPayload(report, nextComments, nextAttachments, {
        resetEditor: opts?.resetEditor ?? !editingRef.current,
      });
    },
    [user, applyDetailPayload],
  );

  const openDetail = useCallback(
    async (id: string) => {
      if (!user) return;
      detailIdRef.current = id;
      setView({ kind: "detail", id });
      setDetailLoading(true);
      setDetailError(null);
      setCommentBody("");
      setCommentError(null);
      setEditing(false);
      setEditError(null);
      setEditFiles([]);
      setCommentFiles([]);
      setConfirmDelete(false);
      setLightboxUrl(null);
      const {
        report,
        comments: nextComments,
        attachments: nextAttachments,
        error,
      } = await loadReportDetail(id, user.id);
      setDetailLoading(false);
      if (detailIdRef.current !== id) return;
      if (error || !report) {
        setDetail(null);
        setComments([]);
        setAttachments([]);
        setDetailError(error ?? "Report not found.");
        return;
      }
      applyDetailPayload(report, nextComments, nextAttachments, {
        resetEditor: true,
      });
    },
    [user, applyDetailPayload],
  );

  const visibleReports = useMemo(
    () => reports.filter((report) => reportMatchesSearch(report, searchQuery)),
    [reports, searchQuery],
  );

  // Live updates via Supabase Realtime (RLS filters what this client receives).
  useEffect(() => {
    if (!user) return;
    const supabase = createClient();

    const scheduleLiveRefresh = (reportId?: string | null) => {
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = setTimeout(() => {
        void refreshList({ silent: true });
        const openId = detailIdRef.current;
        if (!openId) return;
        if (reportId && reportId !== openId) return;
        void syncDetail(openId, {
          quiet: true,
          resetEditor: !editingRef.current,
        });
      }, 250);
    };

    const channel = supabase
      .channel(`reports-live:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "reports" },
        (payload) => {
          const row = (payload.new ?? payload.old) as { id?: string } | null;
          scheduleLiveRefresh(row?.id ?? null);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "report_votes" },
        (payload) => {
          const row = (payload.new ?? payload.old) as {
            report_id?: string;
          } | null;
          scheduleLiveRefresh(row?.report_id ?? null);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "report_comments" },
        (payload) => {
          const row = (payload.new ?? payload.old) as {
            report_id?: string;
          } | null;
          scheduleLiveRefresh(row?.report_id ?? null);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "report_attachments" },
        (payload) => {
          const row = (payload.new ?? payload.old) as {
            report_id?: string;
          } | null;
          scheduleLiveRefresh(row?.report_id ?? null);
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          scheduleLiveRefresh(detailIdRef.current);
          const now = Date.now();
          if (now - lastReportsResubAtRef.current < 5_000) return;
          lastReportsResubAtRef.current = now;
          setReportsLiveEpoch((n) => n + 1);
        }
      });

    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      scheduleLiveRefresh(detailIdRef.current);
      const now = Date.now();
      if (now - lastReportsResubAtRef.current < 5_000) return;
      lastReportsResubAtRef.current = now;
      setReportsLiveEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [user, refreshList, syncDetail, reportsLiveEpoch]);

  function canManageReport(report: ReportListItem) {
    return report.user_id === user?.id || isOwner;
  }

  function startEdit() {
    if (!detail) return;
    setEditTitle(detail.title);
    setEditDescription(detail.description);
    setEditVisibility(detail.visibility);
    setEditCategory(detail.category);
    setEditBug(
      detail.category === "bug"
        ? (detail.details as BugDetails)
        : emptyBugDetails(),
    );
    setEditPlayer(
      detail.category === "player"
        ? (detail.details as PlayerDetails)
        : emptyPlayerDetails(),
    );
    setEditFiles([]);
    setEditError(null);
    setConfirmDelete(false);
    setEditing(true);
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setNewError(null);
    const details =
      newCategory === "bug"
        ? newBug
        : newCategory === "player"
          ? newPlayer
          : {};
    const { id, error } = await createReport({
      title: newTitle,
      description: newDescription,
      visibility: newVisibility,
      category: newCategory,
      details,
      files: newFiles,
    });
    setSubmitting(false);
    if (!id) {
      setNewError(error ?? "Could not create report.");
      return;
    }
    const uploadWarning = error;
    setNewTitle("");
    setNewDescription("");
    setNewVisibility("public");
    setNewCategory("bug");
    setNewBug(emptyBugDetails());
    setNewPlayer(emptyPlayerDetails());
    setNewFiles([]);
    await refreshList();
    await openDetail(id);
    // openDetail clears detailError — re-apply upload warnings after it settles.
    if (uploadWarning) setDetailError(uploadWarning);
  }

  async function handleSaveEdit(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setEditBusy(true);
    setEditError(null);
    const details =
      editCategory === "bug"
        ? editBug
        : editCategory === "player"
          ? editPlayer
          : {};
    const { error } = await updateReportContent(detail.id, {
      title: editTitle,
      description: editDescription,
      visibility: editVisibility,
      category: editCategory,
      details,
    });
    if (error) {
      setEditBusy(false);
      setEditError(error);
      return;
    }
    if (editFiles.length > 0) {
      const uploadError = await uploadReportAttachments(detail.id, editFiles);
      if (uploadError) {
        setEditBusy(false);
        await syncDetail(detail.id, { quiet: true, resetEditor: false });
        setEditError(uploadError);
        await refreshList();
        return;
      }
    }
    setEditBusy(false);
    setEditing(false);
    setEditFiles([]);
    await openDetail(detail.id);
    await refreshList();
  }

  async function handleRemoveAttachment(attachment: ReportAttachment) {
    setEditBusy(true);
    const { error } = await deleteReportAttachment(attachment);
    setEditBusy(false);
    if (error) {
      setEditError(error);
      return;
    }
    if (detail) await syncDetail(detail.id, { quiet: true, resetEditor: false });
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
    detailIdRef.current = null;
    setDetail(null);
    setAttachments([]);
    setEditing(false);
    setView({ kind: "list" });
    await refreshList();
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

  async function handleVote(direction: ReportVoteDirection) {
    if (!detail || detail.visibility !== "public" || voteBusy) return;
    setVoteBusy(true);
    const current = detail.viewer_vote;
    const { error } = await setReportVote(detail.id, direction, current);
    setVoteBusy(false);
    if (error) {
      setDetailError(error);
      return;
    }

    let upvote_count = detail.upvote_count;
    let downvote_count = detail.downvote_count;
    let viewer_vote: ReportVoteDirection | null = direction;

    if (current === direction) {
      viewer_vote = null;
      if (direction === 1) upvote_count = Math.max(0, upvote_count - 1);
      else downvote_count = Math.max(0, downvote_count - 1);
    } else if (current == null) {
      if (direction === 1) upvote_count += 1;
      else downvote_count += 1;
    } else {
      if (direction === 1) {
        upvote_count += 1;
        downvote_count = Math.max(0, downvote_count - 1);
      } else {
        downvote_count += 1;
        upvote_count = Math.max(0, upvote_count - 1);
      }
    }

    const updated = {
      ...detail,
      upvote_count,
      downvote_count,
      score: upvote_count - downvote_count,
      viewer_vote,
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
    const { error, warning } = await addReportComment(
      detail.id,
      commentBody,
      commentFiles,
    );
    setCommentBusy(false);
    if (error) {
      setCommentError(error);
      return;
    }
    setCommentBody("");
    setCommentFiles([]);
    if (warning) setCommentError(warning);
    await syncDetail(detail.id, { quiet: true, resetEditor: false });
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
                  Tell us about a bug, suggest an idea, or flag a player issue.
                  {isOwner ? " You can manage every report." : null}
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

            <div className="mt-6 space-y-3 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-3 sm:p-4">
              <label className="relative block">
                <span className="sr-only">Search reports</span>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ms-text-faint,#6d6f78)]"
                  strokeWidth={2}
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title, description, steps, usernames…"
                  className={`${FIELD} pl-9 pr-10`}
                />
                {searchQuery.trim() ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--ms-text-faint,#6d6f78)] transition-colors hover:text-white"
                  >
                    <X className="h-4 w-4" strokeWidth={2} />
                  </button>
                ) : null}
              </label>
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
                <label className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-[10rem]">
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
                <label className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-[10rem]">
                  <span className={LABEL}>Category</span>
                  <select
                    value={categoryFilter}
                    onChange={(e) =>
                      setCategoryFilter(e.target.value as CategoryFilter)
                    }
                    className={FIELD}
                  >
                    <option value="all">All</option>
                    {REPORT_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {REPORT_CATEGORY_LABELS[category]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-[11rem]">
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
                    onChange={(e) =>
                      setSortMode(e.target.value as ReportSortMode)
                    }
                    className={FIELD}
                  >
                    <option value="newest">Newest</option>
                    <option value="upvotes">Most upvoted</option>
                    <option value="downvotes">Most downvoted</option>
                    <option value="score">Highest score</option>
                  </select>
                </label>
              </div>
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
              {!listLoading && !listError && visibleReports.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)]/60 px-5 py-10 text-center">
                  <p className="text-sm text-[var(--ms-text-muted,#949ba4)]">
                    {searchQuery.trim()
                      ? "No reports match your search."
                      : reports.length === 0
                        ? "No reports yet. Start one if something needs attention."
                        : "Nothing matches these filters. Try clearing a filter."}
                  </p>
                </div>
              ) : null}
              {visibleReports.map((report) => (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => void openDetail(report.id)}
                  className="rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-4 text-left transition-colors hover:border-[#3f4147] sm:p-5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <CategoryBadge category={report.category} />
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
                      <span className="inline-flex items-center gap-2">
                        <span className="inline-flex items-center gap-0.5">
                          <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                          {report.upvote_count}
                        </span>
                        <span className="inline-flex items-center gap-0.5">
                          <ChevronDown
                            className="h-3.5 w-3.5"
                            strokeWidth={2}
                          />
                          {report.downvote_count}
                        </span>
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
              onClick={() => {
                detailIdRef.current = null;
                setView({ kind: "list" });
              }}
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
                  className={`${FIELD} mt-1.5 min-h-[120px] resize-y`}
                  maxLength={4000}
                  placeholder="What should we know?"
                  required
                />
              </div>

              <fieldset>
                <legend className={LABEL}>Category</legend>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {REPORT_CATEGORIES.map((category) => {
                    const selected = newCategory === category;
                    return (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setNewCategory(category)}
                        className={`rounded-md border px-3 py-2.5 text-sm font-semibold transition-colors ${
                          selected
                            ? "border-accent/60 bg-accent/10 text-white"
                            : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] hover:border-[#3f4147]"
                        }`}
                      >
                        {REPORT_CATEGORY_LABELS[category]}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <CategoryFields
                category={newCategory}
                bug={newBug}
                player={newPlayer}
                onBugChange={setNewBug}
                onPlayerChange={setNewPlayer}
              />

              <fieldset>
                <legend className={LABEL}>Type</legend>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        value: "public" as const,
                        title: "Public",
                        body: "Visible to everyone. Can be voted on.",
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

              <div>
                <span className={`block ${LABEL}`}>Images</span>
                <div className="mt-2">
                  <ImagePicker
                    files={newFiles}
                    onChange={setNewFiles}
                    remaining={REPORT_ATTACHMENT_MAX_COUNT - newFiles.length}
                  />
                </div>
              </div>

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
                detailIdRef.current = null;
                setView({ kind: "list" });
                setDetail(null);
                void refreshList({ silent: true });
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
                    <CategoryBadge category={detail.category} />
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
                          className={`${FIELD} mt-1.5 min-h-[120px] resize-y`}
                          maxLength={4000}
                          required
                        />
                      </div>

                      <fieldset>
                        <legend className={LABEL}>Category</legend>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {REPORT_CATEGORIES.map((category) => {
                            const selected = editCategory === category;
                            return (
                              <button
                                key={category}
                                type="button"
                                onClick={() => setEditCategory(category)}
                                className={`rounded-md border px-3 py-2.5 text-sm font-semibold transition-colors ${
                                  selected
                                    ? "border-accent/60 bg-accent/10 text-white"
                                    : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] hover:border-[#3f4147]"
                                }`}
                              >
                                {REPORT_CATEGORY_LABELS[category]}
                              </button>
                            );
                          })}
                        </div>
                      </fieldset>

                      <CategoryFields
                        category={editCategory}
                        bug={editBug}
                        player={editPlayer}
                        onBugChange={setEditBug}
                        onPlayerChange={setEditPlayer}
                      />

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

                      <div>
                        <span className={`block ${LABEL}`}>Images</span>
                        {attachments.length > 0 ? (
                          <ul className="mt-2 flex flex-wrap gap-2">
                            {attachments.map((att) => (
                              <li
                                key={att.id}
                                className="relative h-20 w-20 overflow-hidden rounded-md border border-[var(--ms-border,#1e1f22)]"
                              >
                                {att.url ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={att.url}
                                    alt=""
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full items-center justify-center text-[10px] text-[var(--ms-text-faint,#6d6f78)]">
                                    …
                                  </div>
                                )}
                                <button
                                  type="button"
                                  aria-label="Remove attachment"
                                  disabled={editBusy}
                                  onClick={() =>
                                    void handleRemoveAttachment(att)
                                  }
                                  className="absolute right-1 top-1 rounded bg-black/70 p-0.5 text-white"
                                >
                                  <X className="h-3 w-3" strokeWidth={2} />
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <div className="mt-2">
                          <ImagePicker
                            files={editFiles}
                            onChange={setEditFiles}
                            remaining={Math.max(
                              0,
                              REPORT_ATTACHMENT_MAX_COUNT -
                                attachments.length -
                                editFiles.length,
                            )}
                          />
                        </div>
                      </div>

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
                            setEditFiles([]);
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
                      <DetailFields report={detail} />

                      {attachments.length > 0 ? (
                        <div className="mt-5 border-t border-[var(--ms-border,#1e1f22)] pt-5">
                          <h2 className={`mb-3 ${LABEL}`}>Attachments</h2>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {attachments.map((att) =>
                              att.url ? (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => setLightboxUrl(att.url)}
                                  className="aspect-square overflow-hidden rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)]"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={att.url}
                                    alt=""
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              ) : (
                                <div
                                  key={att.id}
                                  className="aspect-square rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)]"
                                />
                              ),
                            )}
                          </div>
                        </div>
                      ) : null}
                    </>
                  )}

                  {!editing ? (
                    <div className="mt-6 flex flex-col gap-3 border-t border-[var(--ms-border,#1e1f22)] pt-5">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        {detail.visibility === "public" ? (
                          <div className="inline-flex items-center gap-1 rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] p-1">
                            <button
                              type="button"
                              disabled={voteBusy}
                              onClick={() => void handleVote(1)}
                              className={`inline-flex h-9 items-center gap-1 rounded px-2.5 text-sm font-semibold transition-colors disabled:opacity-60 ${
                                detail.viewer_vote === 1
                                  ? "bg-accent/20 text-accent"
                                  : "text-[var(--ms-text,#dbdee1)] hover:bg-white/5"
                              }`}
                            >
                              <ChevronUp className="h-4 w-4" strokeWidth={2} />
                              {detail.upvote_count}
                            </button>
                            <span className="px-1 text-xs font-medium text-[var(--ms-text-faint,#6d6f78)]">
                              {detail.score}
                            </span>
                            <button
                              type="button"
                              disabled={voteBusy}
                              onClick={() => void handleVote(-1)}
                              className={`inline-flex h-9 items-center gap-1 rounded px-2.5 text-sm font-semibold transition-colors disabled:opacity-60 ${
                                detail.viewer_vote === -1
                                  ? "bg-white/10 text-white"
                                  : "text-[var(--ms-text,#dbdee1)] hover:bg-white/5"
                              }`}
                            >
                              <ChevronDown
                                className="h-4 w-4"
                                strokeWidth={2}
                              />
                              {detail.downvote_count}
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--ms-text-faint,#6d6f78)]">
                            Private reports are not voted on.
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
                            This removes the report, votes, comments, and
                            images. This cannot be undone.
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
                        {comment.body.trim() ? (
                          <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--ms-text,#dbdee1)]">
                            {comment.body}
                          </p>
                        ) : null}
                        {comment.attachments.length > 0 ? (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {comment.attachments.map((att) =>
                              att.url ? (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => setLightboxUrl(att.url)}
                                  className="overflow-hidden rounded-md border border-[var(--ms-border,#1e1f22)]"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={att.url}
                                    alt=""
                                    className="h-24 w-24 object-cover"
                                  />
                                </button>
                              ) : null,
                            )}
                          </div>
                        ) : null}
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
                    <div>
                      <span className={`block ${LABEL}`}>Images</span>
                      <div className="mt-2">
                        <ImagePicker
                          files={commentFiles}
                          onChange={setCommentFiles}
                          remaining={
                            REPORT_COMMENT_ATTACHMENT_MAX_COUNT -
                            commentFiles.length
                          }
                          maxCount={REPORT_COMMENT_ATTACHMENT_MAX_COUNT}
                        />
                      </div>
                    </div>
                    {commentError ? (
                      <p className="text-sm text-[#ed4245]">{commentError}</p>
                    ) : null}
                    <button
                      type="submit"
                      disabled={
                        commentBusy ||
                        (!commentBody.trim() && commentFiles.length === 0)
                      }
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

      {lightboxUrl ? (
        <div
          ref={lightboxRef}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            aria-label="Close"
            className="absolute right-4 top-4 rounded-md bg-black/50 p-2 text-white"
            onClick={() => setLightboxUrl(null)}
          >
            <X className="h-5 w-5" strokeWidth={2} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt=""
            className="max-h-full max-w-full rounded-md object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : null}
    </div>
  );
}
