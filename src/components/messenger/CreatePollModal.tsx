"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { normalizeAutomodText } from "@/lib/automod";

type CreatePollModalProps = {
  open: boolean;
  onClose: () => void;
  onCreate: (poll: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }) => boolean | Promise<boolean>;
  contained?: boolean;
};

export function CreatePollModal({
  open,
  onClose,
  onCreate,
  contained = false,
}: CreatePollModalProps) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [posting, setPosting] = useState(false);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuestion("");
    setOptions(["", ""]);
    setAllowMultiple(false);
    setPosting(false);
    setError(null);
  }, [open]);

  const dialogRef = useRef<HTMLFormElement | null>(null);
  useEscapeToClose(open, onClose, contained ? dialogRef : undefined);
  useFocusTrap(open, dialogRef);

  if (!open) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (posting) return;
    const cleaned = options.map((item) => item.trim()).filter(Boolean);
    if (!question.trim() || cleaned.length < 2) return;
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const option of cleaned) {
      const key = normalizeAutomodText(option).trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(option);
    }
    if (unique.length < 2) {
      setError("Add at least two different options.");
      return;
    }
    setError(null);
    setPosting(true);
    try {
      const created = await onCreate({
        question: question.trim(),
        options: unique.slice(0, 10),
        allowMultiple,
      });
      if (created) onClose();
    } finally {
      setPosting(false);
    }
  }

  return (
    <div
      className={`${contained ? "absolute" : "fixed"} inset-0 z-[80] flex items-center justify-center p-3`}
    >
      <button
        type="button"
        className="absolute inset-0 bg-black/70"
        aria-label="Close"
        onClick={onClose}
      />
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-poll-title"
        onSubmit={submit}
        className={`relative z-10 flex w-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--ms-chat)] shadow-2xl ring-1 ring-accent/15 ${
          contained ? "max-h-full max-w-full" : "max-w-md"
        }`}
      >
        <div className="flex items-center justify-between border-b border-black/30 px-4 py-3">
          <h2 id="create-poll-title" className="text-base font-semibold text-white">Create Poll</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-muted hover:bg-white/10"
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto px-4 py-3">
          {error ? (
            <p className="rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
              {error}
            </p>
          ) : null}
          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">
              Question
            </span>
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              maxLength={300}
              className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm outline-none focus:border-accent/60"
              autoFocus
            />
          </label>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">
              Options
            </p>
            {options.map((option, index) => (
              <div key={index} className="flex gap-2">
                <input
                  value={option}
                  onChange={(event) => {
                    const next = [...options];
                    next[index] = event.target.value;
                    setOptions(next);
                  }}
                  maxLength={100}
                  placeholder={`Option ${index + 1}`}
                  className="min-w-0 flex-1 rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm outline-none focus:border-accent/60"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setOptions((prev) => prev.filter((_, i) => i !== index))
                    }
                    className="rounded-md p-2 text-accent hover:bg-accent-muted"
                    aria-label="Remove option"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            ))}
            {options.length < 10 && (
              <button
                type="button"
                onClick={() => setOptions((prev) => [...prev, ""])}
                className="inline-flex items-center gap-1 text-sm text-[var(--ms-text)] hover:text-white"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                Add option
              </button>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm text-[var(--ms-text)]">
            <input
              type="checkbox"
              checked={allowMultiple}
              onChange={(event) => setAllowMultiple(event.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            Allow multiple answers
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-2 text-sm text-[var(--ms-text)] hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                posting ||
                !question.trim() ||
                options.map((o) => o.trim()).filter(Boolean).length < 2
              }
              className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {posting ? "Posting…" : "Post Poll"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
