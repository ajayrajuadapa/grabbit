import { Trash2, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { DownloadLogEvent } from "../types";

interface LogDrawerProps {
  open: boolean;
  logs: DownloadLogEvent[];
  onClear: () => void;
  onClose: () => void;
}

export function LogDrawer({ open, logs, onClear, onClose }: LogDrawerProps) {
  const preRef = useRef<HTMLPreElement | null>(null);

  // Follow new output, unless the user scrolled up to read.
  useEffect(() => {
    const el = preRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) el.scrollTop = el.scrollHeight;
  }, [logs, open]);

  if (!open) return null;

  return (
    <section aria-label="Download logs" className="card animate-in flex h-44 shrink-0 flex-col p-2.5">
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>
          Logs <span style={{ color: "var(--text-faint)" }}>· {logs.length}</span>
        </span>
        <div className="flex items-center">
          <button type="button" onClick={onClear} aria-label="Clear logs" title="Clear" className="icon-btn icon-btn-sm">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={onClose} aria-label="Close logs" title="Close" className="icon-btn icon-btn-sm">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <pre
        ref={preRef}
        className="panel flex-1 overflow-y-auto whitespace-pre-wrap break-all px-2.5 py-2 font-mono text-[11px] leading-relaxed"
        style={{ color: "var(--text-muted)" }}
      >
        {logs.length === 0
          ? "No output yet."
          : logs.map((l) => `[${l.jobId.slice(0, 6)}] ${l.line}`).join("\n")}
      </pre>
    </section>
  );
}
