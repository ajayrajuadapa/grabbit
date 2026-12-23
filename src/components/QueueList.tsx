import {
  ArrowDown,
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  FolderOpen,
  ListVideo,
  LoaderCircle,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { memo, useState } from "react";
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
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

function formatSize(bytes: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatEta(seconds: number | null): string | null {
  if (seconds === null || seconds < 0 || !Number.isFinite(seconds)) return null;
  const whole = Math.round(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = s.toString().padStart(2, "0");
  return h > 0 ? `${h}:${m.toString().padStart(2, "0")}:${ss} left` : `${m}:${ss} left`;
}

function formatMeta(job: DownloadJob): string {
  switch (job.status) {
    case "fetching":
      return "Fetching info…";
    case "queued":
      return "Waiting in queue";
    case "downloading": {
      const parts: string[] = [];
      if (job.percent !== null) parts.push(`${Math.round(job.percent)}%`);
      const size = formatSize(job.totalBytes);
      if (size) parts.push(size);
      const speed = formatSpeed(job.speedBytesPerSec);
      if (speed) parts.push(speed);
      const eta = formatEta(job.etaSeconds);
      if (eta) parts.push(eta);
      return parts.length > 0 ? parts.join(" · ") : "Starting…";
    }
    case "merging":
      return job.mode === "video" ? "Finishing MP4…" : "Finishing M4A…";
    case "retrying":
      return job.error || "Rate limited, retrying…";
    case "completed":
      return formatSize(job.totalBytes) ?? "Done";
    case "skipped":
      return "Already downloaded";
    case "cancelled":
      return "Cancelled";
    case "error":
      return job.error || "Download failed";
  }
}

function tone(job: DownloadJob): "active" | "success" | "danger" | undefined {
  if (isJobDone(job)) return "success";
  if (job.status === "error") return "danger";
  if (job.status === "downloading" || job.status === "merging" || job.status === "retrying") return "active";
  return undefined;
}

function StatusIcon({ job }: { job: DownloadJob }) {
  const cls = "h-4 w-4";
  if (isJobDone(job)) return <Check className={cls} strokeWidth={2.5} />;
  switch (job.status) {
    case "error":
      return <CircleAlert className={cls} />;
    case "cancelled":
      return <X className={cls} />;
    case "queued":
      return <Clock className={cls} />;
    case "downloading":
      return <ArrowDown className={cls} />;
    default:
      return <LoaderCircle className={`${cls} spin`} />;
  }
}

/** Width animates via transform (compositor-only), so frequent updates stay smooth. */
function ProgressBar({ percent, indeterminate }: { percent: number; indeterminate?: boolean }) {
  return (
    <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={indeterminate ? undefined : Math.round(percent)}>
      {indeterminate ? (
        <div className="progress-indeterminate" />
      ) : (
        <div className="progress-fill" style={{ transform: `scaleX(${Math.max(0, Math.min(100, percent)) / 100})` }} />
      )}
    </div>
  );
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
      <div className="animate-fade flex flex-1 flex-col items-center justify-center gap-3 pb-10 text-center">
        <div className="status-dot h-12 w-12 rounded-2xl" aria-hidden="true">
          <ArrowDown className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-medium">Nothing here yet</p>
          <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
            Paste a video, playlist or channel link to start
          </p>
        </div>
      </div>
    );
  }

  // Preserve insertion order while collapsing jobs that share a playlistGroupId.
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

  const activeCount = jobs.filter(isJobActive).length;
  // Finished playlists go as a whole; a playlist still in progress keeps its "x of y" count.
  const finished = items.filter((i) => (i.kind === "single" ? isJobDone(i.job) : i.children.every(isJobDone)));
  const clearFinished = () => {
    for (const i of finished) {
      if (i.kind === "single") onRemove(i.job.jobId);
      else onRemoveGroup(i.group.groupId);
    }
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-faint)" }}>
          Downloads
        </h2>
        <div className="flex items-baseline gap-3 text-xs" style={{ color: "var(--text-muted)" }}>
          {activeCount > 0 && <span className="animate-fade tabular-nums">{activeCount} active</span>}
          {finished.length > 0 && (
            <button type="button" onClick={clearFinished} className="animate-fade cursor-pointer rounded hover:underline">
              Clear finished
            </button>
          )}
        </div>
      </div>

      <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pb-1">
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
          const groupActive = children.filter(isJobActive).length;
          const failed = children.filter((j) => j.status === "error").length;
          const totalPercent =
            children.reduce((acc, j) => acc + (isJobDone(j) ? 100 : (j.percent ?? 0)), 0) /
            Math.max(1, children.length);
          const speed = formatSpeed(
            children.reduce((acc, j) => acc + (j.status === "downloading" ? (j.speedBytesPerSec ?? 0) : 0), 0),
          );

          return (
            <li key={group.groupId} className="job card animate-in px-3 py-3">
              <div className="flex items-center gap-3">
                <div className="status-dot" data-tone={groupActive > 0 ? "active" : doneCount === children.length ? "success" : undefined}>
                  {doneCount === children.length ? <Check className="h-4 w-4" strokeWidth={2.5} /> : <ListVideo className="h-4 w-4" />}
                </div>

                <button
                  type="button"
                  onClick={() => setExpandedGroups((prev) => ({ ...prev, [group.groupId]: !prev[group.groupId] }))}
                  aria-expanded={expanded}
                  aria-label={`Toggle playlist ${group.title}`}
                  className="flex min-w-0 flex-1 cursor-pointer flex-col items-start rounded-md text-left"
                >
                  <span className="flex w-full min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{group.title}</span>
                    <ChevronRight className="chevron h-3.5 w-3.5 shrink-0" data-open={expanded} style={{ color: "var(--text-faint)" }} />
                  </span>
                  <span className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                    {doneCount} of {children.length} done
                    {speed && groupActive > 0 ? ` · ${speed}` : ""}
                    {failed > 0 ? ` · ${failed} failed` : ""}
                  </span>
                </button>

                <div className="job-actions flex shrink-0 items-center gap-0.5" data-pinned={groupActive > 0 || failed > 0}>
                  {failed > 0 && (
                    <button
                      type="button"
                      onClick={() => children.filter((j) => j.status === "error").forEach((j) => onRetry(j.jobId))}
                      aria-label={`Retry ${failed} failed in ${group.title}`}
                      title={`Retry ${failed} failed`}
                      className="icon-btn"
                      style={{ color: "var(--accent)" }}
                    >
                      <RotateCw className="h-4 w-4" />
                    </button>
                  )}
                  {groupActive > 0 ? (
                    <button
                      type="button"
                      onClick={() => onCancelGroup(group.groupId)}
                      aria-label={`Cancel playlist ${group.title}`}
                      title="Cancel playlist"
                      className="icon-btn"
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
                        className="icon-btn"
                      >
                        <FolderOpen className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveGroup(group.groupId)}
                        aria-label={`Remove playlist ${group.title}`}
                        title="Remove from list"
                        className="icon-btn"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {groupActive > 0 && (
                <div className="mt-3 pl-11">
                  <ProgressBar percent={totalPercent} />
                </div>
              )}

              {expanded && (
                <ul className="animate-fade mt-3 flex flex-col gap-1 border-t pt-2" style={{ borderColor: "var(--border)" }}>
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
    </section>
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

/** Memoised: a progress event changes one job, so only that row should render. */
const JobRow = memo(function JobRow({ job, compact, onCancel, onRetry, onRemove, onOpenFolder }: JobRowProps) {
  const active = isJobActive(job);
  const done = isJobDone(job);
  const canRetry = job.status === "error" || job.status === "cancelled";
  const showBar = job.status === "downloading" || job.status === "merging" || job.status === "retrying" || job.status === "fetching";
  const indeterminate = job.status !== "downloading" || job.percent === null;

  return (
    <li className={`job animate-in ${compact ? "rounded-lg px-2 py-2 transition-colors hover:bg-[var(--surface-2)]" : "card px-3 py-3"}`}>
      <div className="flex items-center gap-3">
        {!compact && (
          <div className="status-dot" data-tone={tone(job)}>
            <StatusIcon job={job} />
          </div>
        )}
        {compact && job.playlistIndex !== null && (
          <span className="w-6 shrink-0 text-right text-xs tabular-nums" style={{ color: "var(--text-faint)" }}>
            {job.playlistIndex}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`truncate font-medium ${compact ? "text-xs" : "text-sm"}`}>{job.title}</span>
            {!compact && <span className="chip shrink-0">{job.mode === "video" ? "MP4" : "M4A"}</span>}
          </div>
          <p
            className="truncate text-xs tabular-nums"
            style={{
              color:
                job.status === "error"
                  ? "var(--danger)"
                  : job.status === "retrying"
                    ? "var(--accent)"
                    : done && compact
                      ? "var(--success)"
                      : "var(--text-muted)",
            }}
            title={job.status === "error" ? (job.error ?? undefined) : undefined}
          >
            {formatMeta(job)}
          </p>
        </div>

        <div className="job-actions flex shrink-0 items-center gap-0.5" data-pinned={canRetry || (active && !compact)}>
          {active && (
            <button
              type="button"
              onClick={() => onCancel(job.jobId)}
              aria-label={`Cancel ${job.title}`}
              title="Cancel"
              className={`icon-btn ${compact ? "icon-btn-sm" : ""}`}
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {done && (
            <button
              type="button"
              onClick={() => onOpenFolder(job)}
              aria-label={`Show ${job.title} in folder`}
              title="Show in folder"
              className={`icon-btn ${compact ? "icon-btn-sm" : ""}`}
            >
              <FolderOpen className="h-4 w-4" />
            </button>
          )}
          {canRetry && (
            <button
              type="button"
              onClick={() => onRetry(job.jobId)}
              aria-label={`Retry ${job.title}`}
              title="Retry"
              className={`icon-btn ${compact ? "icon-btn-sm" : ""}`}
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
              className={`icon-btn ${compact ? "icon-btn-sm" : ""}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {showBar && (
        <div className={`mt-2.5 ${compact ? "pl-9" : "pl-11"}`}>
          <ProgressBar percent={job.percent ?? 0} indeterminate={indeterminate} />
        </div>
      )}
    </li>
  );
});
