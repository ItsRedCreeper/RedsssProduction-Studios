"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  Bug,
  CheckCircle2,
  Lightbulb,
  ShieldAlert,
} from "lucide-react";
import { submitReport, type ReportType } from "@/lib/reports";

type View = "menu" | ReportType | "success";

const CARD_CLASS =
  "group flex min-w-0 flex-col rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 text-left transition-[border-color] duration-150 hover:border-[#3f4147] sm:p-6";

const FIELD =
  "w-full rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-input,#383a40)] px-3 py-2.5 text-sm text-[var(--ms-text,#dbdee1)] outline-none transition placeholder:text-[var(--ms-text-faint,#6d6f78)] focus:border-accent/60 focus:ring-1 focus:ring-accent-ring";

const LABEL =
  "text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]";

const CARDS: {
  type: ReportType;
  title: string;
  description: string;
  icon: typeof Bug;
}[] = [
  {
    type: "bug",
    title: "Report a Bug",
    description: "Something broken or not working as expected.",
    icon: Bug,
  },
  {
    type: "player",
    title: "Report a Player",
    description: "Report harassment, cheating, spam, or other issues.",
    icon: ShieldAlert,
  },
  {
    type: "idea",
    title: "Suggest an Idea",
    description: "Share a feature or improvement you'd like to see.",
    icon: Lightbulb,
  },
];

function FieldLabel({
  children,
  htmlFor,
  required,
}: {
  children: ReactNode;
  htmlFor: string;
  required?: boolean;
}) {
  return (
    <label htmlFor={htmlFor} className="block space-y-1.5">
      <span className={LABEL}>
        {children}
        {required ? <span className="text-accent"> *</span> : null}
      </span>
    </label>
  );
}

export function ReportsPage() {
  const [view, setView] = useState<View>("menu");
  const [lastType, setLastType] = useState<ReportType | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Bug
  const [bugTitle, setBugTitle] = useState("");
  const [bugDescription, setBugDescription] = useState("");
  const [bugSteps, setBugSteps] = useState("");
  const [bugWhere, setBugWhere] = useState("");
  const [bugSeverity, setBugSeverity] = useState("");

  // Player
  const [playerTarget, setPlayerTarget] = useState("");
  const [playerReason, setPlayerReason] = useState("");
  const [playerDescription, setPlayerDescription] = useState("");
  const [playerEvidence, setPlayerEvidence] = useState("");

  // Idea
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaDescription, setIdeaDescription] = useState("");
  const [ideaCategory, setIdeaCategory] = useState("");

  const heading = useMemo(() => {
    if (view === "success") return "Report submitted";
    if (view === "bug") return "Report a Bug";
    if (view === "player") return "Report a Player";
    if (view === "idea") return "Suggest an Idea";
    return "Reports";
  }, [view]);

  function openForm(type: ReportType) {
    setFormError(null);
    setFieldErrors({});
    setLastType(type);
    setView(type);
  }

  function backToMenu() {
    setFormError(null);
    setFieldErrors({});
    setView("menu");
  }

  async function handleBug(event: FormEvent) {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!bugTitle.trim()) errors.title = "Title is required.";
    if (!bugDescription.trim()) errors.description = "Description is required.";
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setSubmitting(true);
    setFormError(null);
    const { error } = await submitReport({
      type: "bug",
      title: bugTitle,
      description: bugDescription,
      extra: {
        steps: bugSteps.trim() || undefined,
        where: bugWhere || undefined,
        severity: bugSeverity || undefined,
      },
    });
    setSubmitting(false);
    if (error) {
      setFormError(error);
      return;
    }
    setView("success");
  }

  async function handlePlayer(event: FormEvent) {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!playerTarget.trim()) errors.target = "Username or user ID is required.";
    if (!playerReason) errors.reason = "Reason is required.";
    if (!playerDescription.trim())
      errors.description = "Description is required.";
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setSubmitting(true);
    setFormError(null);
    const { error } = await submitReport({
      type: "player",
      title: playerTarget.trim(),
      description: playerDescription,
      extra: {
        target_username: playerTarget.trim(),
        reason: playerReason,
        evidence_link: playerEvidence.trim() || undefined,
      },
    });
    setSubmitting(false);
    if (error) {
      setFormError(error);
      return;
    }
    setView("success");
  }

  async function handleIdea(event: FormEvent) {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!ideaTitle.trim()) errors.title = "Title is required.";
    if (!ideaDescription.trim())
      errors.description = "Description is required.";
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setSubmitting(true);
    setFormError(null);
    const { error } = await submitReport({
      type: "idea",
      title: ideaTitle,
      description: ideaDescription,
      extra: {
        category: ideaCategory || undefined,
      },
    });
    setSubmitting(false);
    if (error) {
      setFormError(error);
      return;
    }
    setView("success");
  }

  function clearCurrentForm() {
    if (lastType === "bug") {
      setBugTitle("");
      setBugDescription("");
      setBugSteps("");
      setBugWhere("");
      setBugSeverity("");
    } else if (lastType === "player") {
      setPlayerTarget("");
      setPlayerReason("");
      setPlayerDescription("");
      setPlayerEvidence("");
    } else if (lastType === "idea") {
      setIdeaTitle("");
      setIdeaDescription("");
      setIdeaCategory("");
    }
  }

  return (
    <div className="relative flex w-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--ms-rail,#1a1b1e)] text-[var(--ms-text,#dbdee1)]">
      <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col px-5 py-10 sm:px-8 sm:py-14">
        <header className="mx-auto max-w-2xl text-center">
          <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            {heading}
          </h1>
          {view === "menu" ? (
            <p className="mt-3 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)] sm:text-base">
              Report bugs, players, or suggest ideas.
            </p>
          ) : view === "success" ? (
            <p className="mt-3 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)] sm:text-base">
              Report submitted. Thank you.
            </p>
          ) : (
            <p className="mt-3 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)] sm:text-base">
              Fill out the form below. Required fields are marked.
            </p>
          )}
        </header>

        {view === "menu" ? (
          <section className="mt-10 grid grid-cols-1 gap-4 sm:mt-12 lg:grid-cols-3 lg:gap-5">
            {CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.type}
                  type="button"
                  onClick={() => openForm(card.type)}
                  className={CARD_CLASS}
                >
                  <div className="mb-4 flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] ring-1 ring-white/5 transition-colors group-hover:text-accent">
                    <Icon className="h-7 w-7" strokeWidth={1.75} />
                  </div>
                  <h2 className="text-base font-semibold text-white">
                    {card.title}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
                    {card.description}
                  </p>
                </button>
              );
            })}
          </section>
        ) : null}

        {view === "success" ? (
          <section className="mx-auto mt-10 w-full max-w-lg rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-6 text-center sm:mt-12 sm:p-8">
            <CheckCircle2
              className="mx-auto h-12 w-12 text-[var(--ms-connected,#23a559)]"
              strokeWidth={1.5}
            />
            <p className="mt-4 text-sm text-[var(--ms-text-muted,#949ba4)]">
              Your report was saved. The site owner will review it.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={() => {
                  clearCurrentForm();
                  setFormError(null);
                  setFieldErrors({});
                  setView("menu");
                }}
                className="inline-flex h-11 items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
              >
                Submit another
              </button>
              <button
                type="button"
                onClick={backToMenu}
                className="inline-flex h-11 items-center justify-center rounded-md border border-[var(--ms-border-soft,rgba(255,255,255,0.06))] bg-[var(--ms-elevated,#232428)] px-5 text-sm font-semibold text-[var(--ms-text,#dbdee1)] transition-colors hover:bg-[var(--ms-active,#3a3c43)]"
              >
                Back to Reports
              </button>
            </div>
          </section>
        ) : null}

        {view === "bug" || view === "player" || view === "idea" ? (
          <section className="mx-auto mt-10 w-full max-w-xl sm:mt-12">
            <button
              type="button"
              onClick={backToMenu}
              className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--ms-text-muted,#949ba4)] transition-colors hover:text-accent"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
              Back
            </button>

            <div className="rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
              {view === "bug" ? (
                <form onSubmit={(e) => void handleBug(e)} className="space-y-4" noValidate>
                  <div>
                    <FieldLabel htmlFor="bug-title" required>
                      Title
                    </FieldLabel>
                    <input
                      id="bug-title"
                      value={bugTitle}
                      onChange={(e) => setBugTitle(e.target.value)}
                      className={`${FIELD} mt-1.5`}
                      placeholder="Short summary of the bug"
                      maxLength={120}
                    />
                    {fieldErrors.title ? (
                      <p className="mt-1.5 text-xs text-[#ed4245]">
                        {fieldErrors.title}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <FieldLabel htmlFor="bug-description" required>
                      Description
                    </FieldLabel>
                    <textarea
                      id="bug-description"
                      value={bugDescription}
                      onChange={(e) => setBugDescription(e.target.value)}
                      className={`${FIELD} mt-1.5 min-h-[120px] resize-y`}
                      placeholder="What went wrong?"
                      maxLength={4000}
                    />
                    {fieldErrors.description ? (
                      <p className="mt-1.5 text-xs text-[#ed4245]">
                        {fieldErrors.description}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <FieldLabel htmlFor="bug-steps">
                      Steps to reproduce
                    </FieldLabel>
                    <textarea
                      id="bug-steps"
                      value={bugSteps}
                      onChange={(e) => setBugSteps(e.target.value)}
                      className={`${FIELD} mt-1.5 min-h-[96px] resize-y`}
                      placeholder="Optional steps to reproduce"
                      maxLength={4000}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <FieldLabel htmlFor="bug-where">
                        Where did it happen?
                      </FieldLabel>
                      <select
                        id="bug-where"
                        value={bugWhere}
                        onChange={(e) => setBugWhere(e.target.value)}
                        className={`${FIELD} mt-1.5`}
                      >
                        <option value="">Select…</option>
                        <option value="Messenger">Messenger</option>
                        <option value="Home">Home</option>
                        <option value="Games">Games</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div>
                      <FieldLabel htmlFor="bug-severity">Severity</FieldLabel>
                      <select
                        id="bug-severity"
                        value={bugSeverity}
                        onChange={(e) => setBugSeverity(e.target.value)}
                        className={`${FIELD} mt-1.5`}
                      >
                        <option value="">Select…</option>
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                      </select>
                    </div>
                  </div>
                  {formError ? (
                    <p className="text-sm text-[#ed4245]">{formError}</p>
                  ) : null}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                  >
                    {submitting ? "Submitting…" : "Submit bug report"}
                  </button>
                </form>
              ) : null}

              {view === "player" ? (
                <form
                  onSubmit={(e) => void handlePlayer(e)}
                  className="space-y-4"
                  noValidate
                >
                  <div>
                    <FieldLabel htmlFor="player-target" required>
                      Username or user ID
                    </FieldLabel>
                    <input
                      id="player-target"
                      value={playerTarget}
                      onChange={(e) => setPlayerTarget(e.target.value)}
                      className={`${FIELD} mt-1.5`}
                      placeholder="Who are you reporting?"
                      maxLength={120}
                    />
                    {fieldErrors.target ? (
                      <p className="mt-1.5 text-xs text-[#ed4245]">
                        {fieldErrors.target}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <FieldLabel htmlFor="player-reason" required>
                      Reason
                    </FieldLabel>
                    <select
                      id="player-reason"
                      value={playerReason}
                      onChange={(e) => setPlayerReason(e.target.value)}
                      className={`${FIELD} mt-1.5`}
                    >
                      <option value="">Select…</option>
                      <option value="Harassment">Harassment</option>
                      <option value="Cheating">Cheating</option>
                      <option value="Spam">Spam</option>
                      <option value="Inappropriate content">
                        Inappropriate content
                      </option>
                      <option value="Other">Other</option>
                    </select>
                    {fieldErrors.reason ? (
                      <p className="mt-1.5 text-xs text-[#ed4245]">
                        {fieldErrors.reason}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <FieldLabel htmlFor="player-description" required>
                      Description
                    </FieldLabel>
                    <textarea
                      id="player-description"
                      value={playerDescription}
                      onChange={(e) => setPlayerDescription(e.target.value)}
                      className={`${FIELD} mt-1.5 min-h-[120px] resize-y`}
                      placeholder="What happened?"
                      maxLength={4000}
                    />
                    {fieldErrors.description ? (
                      <p className="mt-1.5 text-xs text-[#ed4245]">
                        {fieldErrors.description}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <FieldLabel htmlFor="player-evidence">
                      Evidence link
                    </FieldLabel>
                    <input
                      id="player-evidence"
                      value={playerEvidence}
                      onChange={(e) => setPlayerEvidence(e.target.value)}
                      className={`${FIELD} mt-1.5`}
                      placeholder="Link to screenshot or message"
                      maxLength={500}
                    />
                  </div>
                  {formError ? (
                    <p className="text-sm text-[#ed4245]">{formError}</p>
                  ) : null}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                  >
                    {submitting ? "Submitting…" : "Submit player report"}
                  </button>
                </form>
              ) : null}

              {view === "idea" ? (
                <form
                  onSubmit={(e) => void handleIdea(e)}
                  className="space-y-4"
                  noValidate
                >
                  <div>
                    <FieldLabel htmlFor="idea-title" required>
                      Title
                    </FieldLabel>
                    <input
                      id="idea-title"
                      value={ideaTitle}
                      onChange={(e) => setIdeaTitle(e.target.value)}
                      className={`${FIELD} mt-1.5`}
                      placeholder="Short name for your idea"
                      maxLength={120}
                    />
                    {fieldErrors.title ? (
                      <p className="mt-1.5 text-xs text-[#ed4245]">
                        {fieldErrors.title}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <FieldLabel htmlFor="idea-description" required>
                      Description
                    </FieldLabel>
                    <textarea
                      id="idea-description"
                      value={ideaDescription}
                      onChange={(e) => setIdeaDescription(e.target.value)}
                      className={`${FIELD} mt-1.5 min-h-[120px] resize-y`}
                      placeholder="Describe the feature or improvement"
                      maxLength={4000}
                    />
                    {fieldErrors.description ? (
                      <p className="mt-1.5 text-xs text-[#ed4245]">
                        {fieldErrors.description}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <FieldLabel htmlFor="idea-category">Category</FieldLabel>
                    <select
                      id="idea-category"
                      value={ideaCategory}
                      onChange={(e) => setIdeaCategory(e.target.value)}
                      className={`${FIELD} mt-1.5`}
                    >
                      <option value="">Select…</option>
                      <option value="Messenger">Messenger</option>
                      <option value="Games">Games</option>
                      <option value="Site">Site</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  {formError ? (
                    <p className="text-sm text-[#ed4245]">{formError}</p>
                  ) : null}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                  >
                    {submitting ? "Submitting…" : "Submit idea"}
                  </button>
                </form>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
