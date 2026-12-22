import { Trash2, X } from "lucide-react";
import type { DownloadLogEvent } from "../types";

interface LogDrawerProps {
  open: boolean;
  logs: DownloadLogEvent[];
  onClear: () => void;
  onClose: () => void;
}

export function LogDrawer({ open, logs, onClear, onClose }: LogDrawerProps) {
  if (!open) return null;

  return (
    <section
      aria-label="Download logs"
      className="flex h-44 flex-col rounded-lg p-3"
      style={{
        backgroundColor: "var(--surface)",
        border: "1px solid var(--border)",
      }}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
          yt-dlp output ({logs.length} lines)
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear logs"
            className="cursor-pointer rounded p-1 text-xs hover:opacity-80"
            style={{ color: "var(--text-muted)" }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close logs"
            className="cursor-pointer rounded p-1 text-xs hover:opacity-80"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <pre
        className="flex-1 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed"
        style={{ color: "var(--text-muted)" }}
      >
        {logs.length === 0
          ? "No output yet."
          : logs
              .map((l) => `[${l.jobId.slice(0, 6)}:${l.stream}] ${l.line}`)
              .join("\n")}
      </pre>
    </section>
  );
}
