"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  containFixedStyle,
  messengerPortalRoot,
} from "@/lib/messenger-portal";
import { statusDotClass, statusLabel } from "@/components/messenger/data";
import {
  CUSTOM_STATUS_CLEAR_AFTER_DEFAULT,
  CUSTOM_STATUS_CLEAR_AFTER_OPTIONS,
  PRESENCE_CLEAR_AFTER_DEFAULT,
  PRESENCE_CLEAR_AFTER_OPTIONS,
  clearAfterToExpiryDate,
  clearAfterToMinutes,
  formatClearAfterPreview,
  formatPresenceClearLabel,
  formatStatusExpiry,
  setManualStatus,
  type ManualStatus,
  type StatusClearAfter,
} from "@/lib/presence";
import { STATUS_TEXT_MAX } from "@/lib/field-limits";

const STATUSES: ManualStatus[] = ["online", "idle", "dnd", "offline"];
const PANEL_WIDTH = 288; // w-72

type StatusPickerBase = {
  open: boolean;
  status: string | null | undefined;
  /** Preferred: the user's chosen status (manual_status). Falls back to status. */
  manualStatus?: string | null | undefined;
  statusText: string | null | undefined;
  /** Saved custom-status expiry (own profile only). */
  statusTextExpiresAt?: string | null;
  /** Saved presence expiry (own profile only). */
  manualStatusExpiresAt?: string | null;
  onClose: () => void;
  onSaved?: (next: {
    status: string;
    statusText: string | null;
    manualStatus?: string | null;
    manualStatusExpiresAt?: string | null;
    statusTextExpiresAt?: string | null;
  }) => void;
  /** Anchor panel above (sidebar) or below (navbar / big profile). */
  placement?: "above" | "below";
};

export type StatusPickerProps = StatusPickerBase & {
  /** Presence = Online/Idle/DND/Offline. Custom = status text only. */
  mode: "presence" | "custom";
};

function clearAfterSelectValue(value: StatusClearAfter): string {
  if (value === null) return "none";
  if (value === "today" || value === "week") return value;
  return String(value);
}

function parseClearAfter(raw: string): StatusClearAfter {
  if (raw === "none") return null;
  if (raw === "today" || raw === "week") return raw;
  return Number(raw);
}

type PanelPos = { top: number; left: number };

export function StatusPicker({
  open,
  mode,
  status,
  manualStatus,
  statusText,
  statusTextExpiresAt = null,
  manualStatusExpiresAt = null,
  onClose,
  onSaved,
  placement = "above",
}: StatusPickerProps) {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(open, rootRef);
  const [pos, setPos] = useState<PanelPos | null>(null);
  const [draftStatus, setDraftStatus] = useState<ManualStatus>("online");
  const [draftText, setDraftText] = useState("");
  /** After picking Idle/DND/Offline — ask how long before applying. */
  const [pendingPresence, setPendingPresence] = useState<ManualStatus | null>(
    null,
  );
  const [presenceClearAfter, setPresenceClearAfter] =
    useState<StatusClearAfter>(PRESENCE_CLEAR_AFTER_DEFAULT);
  const [customClearAfter, setCustomClearAfter] = useState<StatusClearAfter>(
    CUSTOM_STATUS_CLEAR_AFTER_DEFAULT,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    const value = (manualStatus ?? status ?? "online").toLowerCase();
    setDraftStatus(
      (STATUSES.includes(value as ManualStatus)
        ? value
        : "online") as ManualStatus,
    );
    setDraftText(statusText ?? "");
    setPendingPresence(null);
    setPresenceClearAfter(PRESENCE_CLEAR_AFTER_DEFAULT);
    setCustomClearAfter(CUSTOM_STATUS_CLEAR_AFTER_DEFAULT);
    setError(null);
    setNowTick(Date.now());
  }, [open, status, manualStatus, statusText, mode]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    function place() {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const root = messengerPortalRoot(anchor);
      const bounds =
        root === document.body
          ? {
              top: 0,
              left: 0,
              width: window.innerWidth,
              height: window.innerHeight,
            }
          : root.getBoundingClientRect();
      const gap = 8;
      const left = Math.min(
        Math.max(bounds.left + 8, rect.right - PANEL_WIDTH),
        bounds.left + bounds.width - PANEL_WIDTH - 8,
      );
      let top =
        placement === "above" ? rect.top - gap : rect.bottom + gap;
      // Measure after paint if panel exists; otherwise estimate.
      const panelH = rootRef.current?.offsetHeight ?? 280;
      if (placement === "above") {
        top = rect.top - gap - panelH;
        if (top < bounds.top + 8) top = rect.bottom + gap;
      } else if (top + panelH > bounds.top + bounds.height - 8) {
        top = Math.max(bounds.top + 8, rect.top - gap - panelH);
      }
      const contained = containFixedStyle({ top, left }, root);
      setPos({
        top: typeof contained.top === "number" ? contained.top : top,
        left: typeof contained.left === "number" ? contained.left : left,
      });
    }
    place();
    // Re-measure once panel mounts (height known for above placement).
    const id = window.requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.cancelAnimationFrame(id);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, placement, mode, pendingPresence]);

  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      // Keep open when clicking the local trigger (anchor's parent button area).
      const trigger = anchorRef.current?.parentElement;
      if (trigger?.contains(target)) return;
      onClose();
    }
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open, onClose]);

  useEscapeToClose(open, () => {
    if (pendingPresence) {
      setPendingPresence(null);
      setError(null);
      return;
    }
    onClose();
  });

  const customMinutes = clearAfterToMinutes(customClearAfter);
  const currentPresence = (manualStatus ?? status ?? "online").toLowerCase();
  const savedCustomExpiry = formatStatusExpiry(statusTextExpiresAt, nowTick);
  const savedPresenceClear = formatPresenceClearLabel(
    manualStatusExpiresAt,
    nowTick,
    { isOnline: currentPresence === "online" },
  );
  const presencePreview = formatClearAfterPreview(presenceClearAfter, nowTick);
  const customPreview = formatClearAfterPreview(customClearAfter, nowTick);

  async function savePresence(
    nextStatus: ManualStatus,
    clearAfter: StatusClearAfter,
  ) {
    setBusy(true);
    setError(null);
    setDraftStatus(nextStatus);
    const minutes =
      nextStatus === "online" ? 0 : clearAfterToMinutes(clearAfter) ?? 0;
    const saved = await setManualStatus({
      manualStatus: nextStatus,
      manualClearAfterMinutes: minutes,
      clearAfterMinutes: null,
    });
    setBusy(false);
    if (saved.error) {
      setError(saved.error);
      return;
    }
    onSaved?.({
      status: (saved.status as ManualStatus) ?? nextStatus,
      statusText:
        saved.statusText !== undefined
          ? saved.statusText
          : statusText?.trim() || null,
      manualStatus: saved.manualStatus ?? nextStatus,
      manualStatusExpiresAt:
        saved.manualStatusExpiresAt !== undefined
          ? saved.manualStatusExpiresAt
          : nextStatus === "online"
            ? null
            : clearAfterToExpiryDate(clearAfter)?.toISOString() ?? null,
      statusTextExpiresAt:
        saved.statusTextExpiresAt !== undefined
          ? saved.statusTextExpiresAt
          : statusTextExpiresAt ?? null,
    });
    setPendingPresence(null);
    onClose();
  }

  function onPickPresence(value: ManualStatus) {
    if (value === "online") {
      void savePresence("online", null);
      return;
    }
    // Prompt for duration — nothing saved until Confirm.
    setPendingPresence(value);
    setPresenceClearAfter(PRESENCE_CLEAR_AFTER_DEFAULT);
    setError(null);
  }

  function cancelPresencePrompt() {
    setPendingPresence(null);
    setError(null);
  }

  async function saveCustom(clearText = false) {
    setBusy(true);
    setError(null);
    const presence =
      (STATUSES.includes(currentPresence as ManualStatus)
        ? currentPresence
        : "online") as ManualStatus;
    const saved = await setManualStatus({
      manualStatus: presence,
      manualClearAfterMinutes: null,
      ...(clearText
        ? {
            statusText: null,
            clearStatusText: true,
            clearAfterMinutes: 0,
          }
        : {
            statusText: draftText,
            clearAfterMinutes: customMinutes ?? 0,
          }),
    });
    setBusy(false);
    if (saved.error) {
      setError(saved.error);
      return;
    }
    const cleaned = clearText ? null : draftText.trim() || null;
    if (clearText) setDraftText("");
    onSaved?.({
      status: (saved.status as ManualStatus) ?? presence,
      statusText:
        saved.statusText !== undefined ? saved.statusText : cleaned,
      manualStatus: saved.manualStatus ?? presence,
      manualStatusExpiresAt:
        saved.manualStatusExpiresAt !== undefined
          ? saved.manualStatusExpiresAt
          : manualStatusExpiresAt ?? null,
      statusTextExpiresAt:
        saved.statusTextExpiresAt !== undefined
          ? saved.statusTextExpiresAt
          : clearText
            ? null
            : clearAfterToExpiryDate(customClearAfter)?.toISOString() ?? null,
    });
    onClose();
  }

  const panelBody = !open
    ? null
    : mode === "presence" ? (
      pendingPresence ? (
        <div className="px-3 pb-1 pt-1">
          <p className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#949ba4]">
            How long?
          </p>
          <div className="mb-2 flex items-center gap-2 rounded-md bg-[#1e1f22] px-2.5 py-2">
            <span
              className={`h-3 w-3 shrink-0 rounded-full ${statusDotClass(pendingPresence)}`}
            />
            <span className="text-sm font-medium text-white">
              {statusLabel(pendingPresence)}
            </span>
          </div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#949ba4]">
            Clear status after
          </label>
          <select
            value={clearAfterSelectValue(presenceClearAfter)}
            disabled={busy}
            onChange={(event) =>
              setPresenceClearAfter(parseClearAfter(event.target.value))
            }
            className="w-full rounded-md bg-[#1e1f22] px-2.5 py-2 text-sm text-white outline-none ring-1 ring-[#3f4147] focus:ring-accent"
          >
            {PRESENCE_CLEAR_AFTER_OPTIONS.map((opt) => (
              <option
                key={opt.label}
                value={
                  opt.minutes === null
                    ? "none"
                    : typeof opt.minutes === "string"
                      ? opt.minutes
                      : String(opt.minutes)
                }
              >
                {opt.label}
              </option>
            ))}
          </select>
          <p className="mt-2 text-[11px] leading-snug text-[#b5bac1]">
            {presencePreview}
          </p>
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={cancelPresencePrompt}
              className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-[#949ba4] hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void savePresence(pendingPresence, presenceClearAfter)
              }
              className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busy ? "Saving…" : "Confirm"}
            </button>
          </div>
          {error && <p className="mt-2 text-xs text-accent">{error}</p>}
        </div>
      ) : (
        <>
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#949ba4]">
            Online status
          </p>
          {savedPresenceClear && currentPresence !== "online" && (
            <div className="mx-3 mb-2 rounded-md bg-[#1e1f22] px-2.5 py-1.5">
              <p className="text-[11px] font-medium text-[#dbdee1]">
                {statusLabel(currentPresence)} · {savedPresenceClear}
              </p>
            </div>
          )}
          <ul>
            {STATUSES.map((value) => {
              const active = draftStatus === value;
              const activeClear =
                active && value !== "online" ? savedPresenceClear : null;
              return (
                <li key={value}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPickPresence(value)}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm ${
                      active
                        ? "bg-accent/15 text-white"
                        : "text-[#dbdee1] hover:bg-white/5"
                    }`}
                  >
                    <span
                      className={`h-3 w-3 shrink-0 rounded-full ${statusDotClass(value)}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {statusLabel(value)}
                      </span>
                      {activeClear ? (
                        <span className="mt-0.5 block text-[11px] font-normal text-[#949ba4]">
                          {activeClear}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {error && (
            <p className="px-3 pb-1 text-xs text-accent">{error}</p>
          )}
        </>
      )
    ) : (
      <div className="px-3 pb-2 pt-1">
        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#949ba4]">
          Custom status
        </label>
        {statusText?.trim() && (
          <p className="mb-2 rounded-md bg-[#1e1f22] px-2.5 py-1.5 text-[11px] text-[#b5bac1]">
            {savedCustomExpiry
              ? `Current · ${savedCustomExpiry}`
              : "Current · Doesn't clear"}
          </p>
        )}
        <input
          value={draftText}
          maxLength={STATUS_TEXT_MAX}
          disabled={busy}
          autoFocus
          onChange={(event) => setDraftText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void saveCustom();
            }
          }}
          placeholder="What's on your mind?"
          className="w-full rounded-md bg-[#1e1f22] px-2.5 py-2 text-sm text-white outline-none ring-1 ring-[#3f4147] placeholder:text-[#6d6f78] focus:ring-accent"
        />
        <label className="mb-1 mt-2 block text-[11px] font-semibold uppercase tracking-wide text-[#949ba4]">
          Clear custom after
        </label>
        <select
          value={clearAfterSelectValue(customClearAfter)}
          disabled={busy}
          onChange={(event) =>
            setCustomClearAfter(parseClearAfter(event.target.value))
          }
          className="w-full rounded-md bg-[#1e1f22] px-2.5 py-2 text-sm text-white outline-none ring-1 ring-[#3f4147] focus:ring-accent"
        >
          {CUSTOM_STATUS_CLEAR_AFTER_OPTIONS.map((opt) => (
            <option
              key={opt.label}
              value={
                opt.minutes === null
                  ? "none"
                  : typeof opt.minutes === "string"
                    ? opt.minutes
                    : String(opt.minutes)
              }
            >
              {opt.label}
            </option>
          ))}
        </select>
        <p className="mt-2 text-[11px] leading-snug text-[#b5bac1]">
          {customPreview}
        </p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy || (!draftText && !statusText)}
            onClick={() => void saveCustom(true)}
            className="text-xs font-medium text-[#949ba4] hover:text-white disabled:opacity-40"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={busy || !draftText.trim()}
            onClick={() => void saveCustom()}
            className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            Save
          </button>
        </div>
        {error && <p className="mt-2 text-xs text-accent">{error}</p>}
      </div>
    );

  return (
    <>
      <span
        ref={anchorRef}
        className="pointer-events-none absolute inset-0"
        aria-hidden
      />
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={rootRef}
              role="dialog"
              aria-label={
                mode === "presence" ? "Set online status" : "Set custom status"
              }
              style={{
                position:
                  messengerPortalRoot(anchorRef.current) === document.body
                    ? "fixed"
                    : "absolute",
                top: pos?.top ?? -9999,
                left: pos?.left ?? -9999,
                width: PANEL_WIDTH,
                visibility: pos ? "visible" : "hidden",
              }}
              className="z-[100] overflow-visible rounded-md border border-[#1e1f22] bg-[#111214] py-2 shadow-xl shadow-black/50"
            >
              {panelBody}
            </div>,
            messengerPortalRoot(anchorRef.current),
          )
        : null}
    </>
  );
}
