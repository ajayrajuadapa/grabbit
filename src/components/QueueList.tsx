import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import type { DownloadJob, PlaylistGroup } from "../types";

interface QueueListProps {
  jobs: DownloadJob[];
  groups: Record<string, PlaylistGroup>;
  onCancel: (jobId: string) => void;
  onCancelGroup: (groupId: string) => void;
  onRetry: (jobId: string) => void;
  onRemove: (jobId: string) => void;
  onRemoveGroup: (groupId: string) => void;
  onOpenFolder: (job: DownloadJob) => void;
}

function isJobActive(job: DownloadJob): boolean {
  return (
    job.status === "fetching" ||
    job.status === "queued" ||
    job.status === "downloading" ||
    job.status === "merging" ||
    job.status === "retrying"
  );
}

function isJobDone(job: DownloadJob): boolean {
  return job.status === "completed" || job.status === "skipped";
}

function formatSpeed(bytesPerSec: number | null): string | null {
  if (!bytesPerSec || bytesPerSec <= 0) return null;
  const mb = bytesPerSec / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
  const kb = bytesPerSec / 1024;
  return `${Math.round(kb)} KB/s`;
}

function formatEta(seconds: number | null): string | null {
  if (seconds === null || seconds < 0 || !Number.isFinite(seconds)) return null;
  const whole = Math.round(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function formatMeta(job: DownloadJob): string {
  switch (job.status) {
    case "fetching":
      return "Fetching info…";
    case "queued":
      return "Queued";
    case "downloading": {
      const parts: string[] = [];
      if (job.percent !== null) parts.push(`${Math.round(job.percent)}%`);
      const speed = formatSpeed(job.speedBytesPerSec);
      if (speed) parts.push(speed);
      const eta = formatEta(job.etaSeconds);
      if (eta) parts.push(eta);
      return parts.length > 0 ? parts.join(" · ") : "Starting…";
    }
    case "merging":
      return job.mode === "video" ? "Merging MP4…" : "Finalizing M4A…";
    case "retrying":
      return job.error || "Rate limited, retrying";
    case "completed":
      return job.mode === "video" ? "MP4 ready" : "M4A ready";
    case "skipped":
      return "Already downloaded";
    case "cancelled":
      return "Cancelled";
    case "error":
      return job.error || "Download failed";
  }
}

export function QueueList({
  jobs,
  groups,
  onCancel,
  onCancelGroup,
  onRetry,
  onRemove,
  onRemoveGroup,
  onOpenFolder,
}: QueueListProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  if (jobs.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          Paste a link to start
        </p>
      </div>
    );
  }

  // Preserve visual insertion order while collapsing jobs sharing a playlistGroupId.
  const renderedGroupIds = new Set<string>();
  const items: Array<
    | { kind: "single"; job: DownloadJob }
    | { kind: "group"; group: PlaylistGroup; children: DownloadJob[] }
  > = [];

  for (const job of jobs) {
    if (!job.playlistGroupId) {
      items.push({ kind: "single", job });
      continue;
    }
    if (renderedGroupIds.has(job.playlistGroupId)) continue;
    renderedGroupIds.add(job.playlistGroupId);
    const group = groups[job.playlistGroupId];
    const children = jobs
      .filter((j) => j.playlistGroupId === job.playlistGroupId)
      .sort((a, b) => (a.playlistIndex ?? 0) - (b.playlistIndex ?? 0));
    if (group) {
      items.push({ kind: "group", group, children });
    } else {
      for (const c of children) items.push({ kind: "single", job: c });
    }
  }

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  return (
    <ul className="flex flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
      {items.map((item) => {
        if (item.kind === "single") {
          return (
            <JobRow
              key={item.job.jobId}
              job={item.job}
              onCancel={onCancel}
              onRetry={onRetry}
              onRemove={onRemove}
              onOpenFolder={onOpenFolder}
            />
          );
        }

        const { group, children } = item;
        const expanded = Boolean(expandedGroups[group.groupId]);
        const doneCount = children.filter(isJobDone).length;
        const activeCount = children.filter(isJobActive).length;
        const totalPercent =
          children.reduce(
            (acc, j) => acc + (isJobDone(j) ? 100 : (j.percent ?? 0)),
            0,
          ) / Math.max(1, children.length);

        return (
          <li
            key={group.groupId}
            className="rounded-lg px-3.5 py-3"
            style={{ backgroundColor: "var(--surface)" }}
          >
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => toggleGroup(group.groupId)}
                aria-expanded={expanded}
                aria-label={`Toggle playlist ${group.title}`}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
              >
                {expanded ? (
                  <ChevronDown className="h-4 w-4 shrink-0" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0" />
                )}
                <span className="truncate text-sm font-medium">
                  {group.title} — {children.length} videos
                </span>
              </button>

              <div className="flex shrink-0 items-center gap-2">
                <span
                  className="text-xs tabular-nums"
                  style={{ color: "var(--text-muted)" }}
                >
                  {doneCount} / {children.length}
                </span>

                {activeCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => onCancelGroup(group.groupId)}
                    aria-label={`Cancel playlist ${group.title}`}
                    title="Cancel playlist"
                    className="cursor-pointer rounded p-1 transition hover:opacity-80"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenFolder(children[0])}
                      aria-label={`Open folder for ${group.title}`}
                      title="Open folder"
                      className="cursor-pointer rounded p-1 transition hover:opacity-80"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <FolderOpen className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveGroup(group.groupId)}
                      aria-label={`Remove playlist ${group.title}`}
                      title="Remove playlist"
                      className="cursor-pointer rounded p-1 transition hover:opacity-80"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {activeCount > 0 && (
              <div
                className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--surface-muted)" }}
              >
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${Math.max(2, Math.min(100, totalPercent))}%`,
                    backgroundColor: "var(--accent)",
                  }}
                />
              </div>
            )}

            {expanded && (
              <ul className="mt-2.5 flex flex-col gap-1.5 pl-4">
                {children.map((child) => (
                  <JobRow
                    key={child.jobId}
                    job={child}
                    compact
                    onCancel={onCancel}
                    onRetry={onRetry}
                    onRemove={onRemove}
                    onOpenFolder={onOpenFolder}
                  />
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface JobRowProps {
  job: DownloadJob;
  compact?: boolean;
  onCancel: (jobId: string) => void;
  onRetry: (jobId: string) => void;
  onRemove: (jobId: string) => void;
  onOpenFolder: (job: DownloadJob) => void;
}

function JobRow({
  job,
  compact,
  onCancel,
  onRetry,
  onRemove,
  onOpenFolder,
}: JobRowProps) {
  const active = isJobActive(job);
  const done = isJobDone(job);
  const canRetry = job.status === "error" || job.status === "cancelled";
  const progressWidth = done
    ? 100
    : job.percent !== null
      ? Math.max(0, Math.min(100, job.percent))
      : 0;

  return (
    <li
      className={compact ? "rounded-md px-2.5 py-2" : "rounded-lg px-3.5 py-3"}
      style={{
        backgroundColor: compact ? "var(--surface-muted)" : "var(--surface)",
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {done && (
            <Check
              className="h-4 w-4 shrink-0"
              style={{ color: "var(--success)" }}
              aria-hidden="true"
            />
          )}
          <span className="truncate text-sm font-medium">{job.title}</span>
          {!compact && (
            <span
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium uppercase"
              style={{
                backgroundColor: "var(--surface-muted)",
                color: "var(--text-muted)",
              }}
            >
              {job.mode === "video" ? "MP4" : "M4A"}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className="text-xs tabular-nums"
            style={{
              color:
                job.status === "error"
                  ? "var(--danger)"
                  : job.status === "retrying"
                    ? "var(--accent)"
                    : "var(--text-muted)",
            }}
          >
            {formatMeta(job)}
          </span>

          {active && (
            <button
              type="button"
              onClick={() => onCancel(job.jobId)}
              aria-label={`Cancel ${job.title}`}
              title="Cancel download"
              className="cursor-pointer rounded p-1 transition hover:opacity-80"
              style={{ color: "var(--text-muted)" }}
            >
              <X className="h-4 w-4" />
            </button>
          )}

          {done && (
            <button
              type="button"
              onClick={() => onOpenFolder(job)}
              aria-label={`Open folder for ${job.title}`}
              title="Open folder"
              className="cursor-pointer rounded p-1 transition hover:opacity-80"
              style={{ color: "var(--text-muted)" }}
            >
              <FolderOpen className="h-4 w-4" />
            </button>
          )}

          {canRetry && (
            <button
              type="button"
              onClick={() => onRetry(job.jobId)}
              aria-label={`Retry ${job.title}`}
              title="Retry download"
              className="cursor-pointer rounded p-1 transition hover:opacity-80"
              style={{ color: "var(--accent)" }}
            >
              <RotateCw className="h-4 w-4" />
            </button>
          )}

          {!active && (
            <button
              type="button"
              onClick={() => onRemove(job.jobId)}
              aria-label={`Remove ${job.title}`}
              title="Remove from list"
              className="cursor-pointer rounded p-1 transition hover:opacity-80"
              style={{ color: "var(--text-muted)" }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {active && job.status !== "queued" && (
        <div
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
          style={{
            backgroundColor: compact ? "var(--surface)" : "var(--surface-muted)",
          }}
        >
          <div
            className={`h-full rounded-full transition-all duration-150 ${
              job.status === "fetching" || job.percent === null
                ? "animate-pulse"
                : ""
            }`}
            style={{
              width:
                job.status === "fetching" || job.percent === null
                  ? "35%"
                  : `${progressWidth}%`,
              backgroundColor: "var(--accent)",
            }}
          />
        </div>
      )}
    </li>
  );
}
