import { invoke } from "@tauri-apps/api/core";
import {
  ArrowDown,
  ChevronRight,
  ClipboardPaste,
  Film,
  Link2,
  ListVideo,
  LoaderCircle,
  Music,
  X,
} from "lucide-react";
import { useState, type FormEvent, type RefObject } from "react";
import { useQueueStore } from "../store";
import type { DownloadMode, FormatOption, VideoInfo, VideoQuality } from "../types";

interface UrlBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  showLogs: boolean;
  onToggleLogs: () => void;
}

const QUALITIES: { value: VideoQuality; label: string }[] = [
  { value: "1080", label: "1080p" },
  { value: "best", label: "Highest" },
  { value: "720", label: "720p" },
  { value: "480", label: "480p" },
];

export function UrlBar({ inputRef, showLogs, onToggleLogs }: UrlBarProps) {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<DownloadMode>("video");
  const [quality, setQuality] = useState<VideoQuality>("1080");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [formatsLoading, setFormatsLoading] = useState(false);
  const [formatsError, setFormatsError] = useState<string | null>(null);
  const [formats, setFormats] = useState<FormatOption[]>([]);
  const [selectedFormatId, setSelectedFormatId] = useState<string>("");

  const grab = useQueueStore((s) => s.grab);
  const clipboardOffer = useQueueStore((s) => s.clipboardOffer);
  const dismissClipboardOffer = useQueueStore((s) => s.dismissClipboardOffer);
  const playlistPrompt = useQueueStore((s) => s.playlistPrompt);
  const playlistPicker = useQueueStore((s) => s.playlistPicker);
  const playlistLoading = useQueueStore((s) => s.playlistLoading);
  const playlistError = useQueueStore((s) => s.playlistError);
  const grabSingleVideo = useQueueStore((s) => s.grabSingleVideo);
  const openPlaylistPicker = useQueueStore((s) => s.openPlaylistPicker);
  const dismissPlaylistUi = useQueueStore((s) => s.dismissPlaylistUi);
  const togglePlaylistEntry = useQueueStore((s) => s.togglePlaylistEntry);
  const selectAllPlaylistEntries = useQueueStore((s) => s.selectAllPlaylistEntries);
  const confirmPlaylistSelection = useQueueStore((s) => s.confirmPlaylistSelection);

  // Audio ignores quality on the Rust side; "best" keeps the request explicit.
  const effectiveQuality: VideoQuality = mode === "audio" ? "best" : quality;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    const picked =
      showAdvanced && selectedFormatId
        ? formats.find((f) => f.formatId === selectedFormatId)
        : undefined;
    // A video-only format on its own would produce a silent file; pair it with best audio.
    const fmt = picked
      ? picked.vcodec && !picked.acodec && mode === "video"
        ? `${picked.formatId}+bestaudio[ext=m4a]/${picked.formatId}+bestaudio`
        : picked.formatId
      : null;
    setUrl("");
    setFormats([]);
    setSelectedFormatId("");
    setFormatsError(null);
    void grab(trimmed, mode, effectiveQuality, fmt);
  };

  const handlePaste = async () => {
    const text = await invoke<string | null>("read_clipboard_text").catch(() => null);
    if (text?.trim()) setUrl(text.trim());
    inputRef.current?.focus();
  };

  const handleInspectFormats = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setFormatsLoading(true);
    setFormatsError(null);
    try {
      const info = await invoke<VideoInfo>("fetch_info", { url: trimmed });
      setFormats(info.formats);
      setSelectedFormatId("");
    } catch (err) {
      setFormatsError(typeof err === "string" ? err : String(err));
    } finally {
      setFormatsLoading(false);
    }
  };

  const handleAcceptClipboard = () => {
    if (!clipboardOffer) return;
    setUrl(clipboardOffer);
    dismissClipboardOffer();
    inputRef.current?.focus();
  };

  return (
    <section className="flex flex-col gap-3">
      <form onSubmit={handleSubmit} className="card flex flex-col gap-3 p-3">
        <div className="flex items-center gap-2.5 px-1.5">
          <Link2 className="h-4 w-4 shrink-0" style={{ color: "var(--text-faint)" }} aria-hidden="true" />
          <input
            ref={inputRef}
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste a YouTube link"
            aria-label="YouTube URL"
            spellCheck={false}
            className="h-10 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--text-faint)]"
            style={{ boxShadow: "none" }}
          />
          {url ? (
            <button
              type="button"
              onClick={() => {
                setUrl("");
                inputRef.current?.focus();
              }}
              aria-label="Clear link"
              className="icon-btn icon-btn-sm animate-fade"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button type="button" onClick={() => void handlePaste()} className="btn btn-soft btn-sm animate-fade">
              <ClipboardPaste className="h-3.5 w-3.5" />
              Paste
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 border-t pt-3" style={{ borderColor: "var(--border)" }}>
          <div className="segmented" role="radiogroup" aria-label="Download type">
            <span
              className="segmented-thumb"
              style={{ transform: mode === "audio" ? "translateX(100%)" : "none" }}
              aria-hidden="true"
            />
            <button
              type="button"
              role="radio"
              aria-checked={mode === "video"}
              onClick={() => setMode("video")}
              className="segmented-option"
            >
              <Film className="h-3.5 w-3.5" />
              Video
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "audio"}
              onClick={() => setMode("audio")}
              className="segmented-option"
            >
              <Music className="h-3.5 w-3.5" />
              Audio
            </button>
          </div>

          {mode === "video" ? (
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as VideoQuality)}
              aria-label="Video quality"
              className="field animate-fade"
            >
              {QUALITIES.map((q) => (
                <option key={q.value} value={q.value}>
                  {q.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="animate-fade px-1 text-xs" style={{ color: "var(--text-muted)" }}>
              Best quality · M4A
            </span>
          )}

          <button type="submit" disabled={!url.trim()} className="btn btn-primary ml-auto px-5">
            <ArrowDown className="h-4 w-4" />
            Grab
          </button>
        </div>
      </form>

      {clipboardOffer && (
        <div className="panel animate-in flex items-center gap-3 px-3.5 py-2.5 text-xs">
          <ClipboardPaste className="h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate" style={{ color: "var(--text-muted)" }}>
            Link in clipboard <span style={{ color: "var(--text)" }}>{clipboardOffer}</span>
          </span>
          <button type="button" onClick={handleAcceptClipboard} className="btn btn-primary btn-sm">
            Use it
          </button>
          <button
            type="button"
            onClick={dismissClipboardOffer}
            aria-label="Dismiss clipboard link"
            className="icon-btn icon-btn-sm"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {playlistPrompt && (
        <div className="card animate-in flex items-center gap-3 px-4 py-3">
          <ListVideo className="h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} aria-hidden="true" />
          <span className="min-w-0 flex-1 text-sm">This video is part of a playlist.</span>
          <button
            type="button"
            onClick={() =>
              void grabSingleVideo(playlistPrompt.url, playlistPrompt.mode, playlistPrompt.quality)
            }
            className="btn btn-soft btn-sm"
          >
            This video
          </button>
          <button
            type="button"
            onClick={() =>
              void openPlaylistPicker(playlistPrompt.url, playlistPrompt.mode, playlistPrompt.quality)
            }
            className="btn btn-primary btn-sm"
          >
            Whole playlist
          </button>
          <button
            type="button"
            onClick={dismissPlaylistUi}
            aria-label="Dismiss playlist prompt"
            className="icon-btn icon-btn-sm"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {playlistLoading && (
        <div className="panel animate-in flex items-center gap-2.5 px-4 py-3 text-xs" style={{ color: "var(--text-muted)" }}>
          <LoaderCircle className="spin h-4 w-4" style={{ color: "var(--accent)" }} aria-hidden="true" />
          Loading playlist…
        </div>
      )}

      {playlistError && (
        <div
          className="animate-in flex items-center gap-3 rounded-xl px-4 py-3 text-xs"
          style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
          role="alert"
        >
          <span className="min-w-0 flex-1">{playlistError}</span>
          <button
            type="button"
            onClick={dismissPlaylistUi}
            aria-label="Dismiss playlist error"
            className="icon-btn icon-btn-sm"
            style={{ color: "inherit" }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {playlistPicker && (
        <div className="card animate-in flex flex-col gap-3 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{playlistPicker.info.title}</p>
              <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                {playlistPicker.selectedIds.length} of {playlistPicker.info.entries.length} selected
              </p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button type="button" onClick={() => selectAllPlaylistEntries(true)} className="btn btn-soft btn-sm">
                All
              </button>
              <button type="button" onClick={() => selectAllPlaylistEntries(false)} className="btn btn-soft btn-sm">
                None
              </button>
            </div>
          </div>

          <ul className="-mx-1 flex max-h-56 flex-col overflow-y-auto">
            {playlistPicker.info.entries.map((entry) => {
              const checked = playlistPicker.selectedIds.includes(entry.id);
              return (
                <li key={entry.id}>
                  <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-[var(--surface-2)]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePlaylistEntry(entry.id)}
                      className="h-3.5 w-3.5 cursor-pointer accent-[var(--accent)]"
                    />
                    <span className="w-6 shrink-0 text-right tabular-nums" style={{ color: "var(--text-faint)" }}>
                      {entry.index}
                    </span>
                    <span className="truncate" style={{ color: checked ? "var(--text)" : "var(--text-muted)" }}>
                      {entry.title}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={dismissPlaylistUi} className="btn btn-soft btn-sm">
              Cancel
            </button>
            <button
              type="button"
              disabled={playlistPicker.selectedIds.length === 0}
              onClick={() => void confirmPlaylistSelection()}
              className="btn btn-primary btn-sm"
            >
              Grab {playlistPicker.selectedIds.length} videos
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between px-1">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
          className="flex cursor-pointer items-center gap-1 rounded-md text-xs transition-colors hover:text-[var(--text)]"
          style={{ color: "var(--text-faint)" }}
        >
          <ChevronRight className="chevron h-3.5 w-3.5" data-open={showAdvanced} />
          Advanced
        </button>

        {showAdvanced && (
          <div className="animate-fade flex items-center gap-1.5">
            <button
              type="button"
              disabled={!url.trim() || formatsLoading}
              onClick={() => void handleInspectFormats()}
              className="btn btn-soft btn-sm"
            >
              {formatsLoading && <LoaderCircle className="spin h-3.5 w-3.5" />}
              {formatsLoading ? "Inspecting" : "Pick exact format"}
            </button>
            <button
              type="button"
              onClick={onToggleLogs}
              className="btn btn-soft btn-sm"
              style={{ color: showLogs ? "var(--accent)" : undefined }}
            >
              {showLogs ? "Hide logs" : "Show logs"}
            </button>
          </div>
        )}
      </div>

      {showAdvanced && formatsError && (
        <p className="animate-fade px-1 text-xs" style={{ color: "var(--danger)" }}>
          {formatsError}
        </p>
      )}

      {showAdvanced && formats.length > 0 && (
        <div className="panel animate-in flex items-center gap-2.5 px-3 py-2 text-xs">
          <label htmlFor="format-override" style={{ color: "var(--text-muted)" }}>
            Format
          </label>
          <select
            id="format-override"
            value={selectedFormatId}
            onChange={(e) => setSelectedFormatId(e.target.value)}
            className="field min-w-0 flex-1"
            style={{ backgroundColor: "var(--surface)" }}
          >
            <option value="">Automatic</option>
            {formats.map((f) => (
              <option key={f.formatId} value={f.formatId}>
                {f.formatId} · {f.ext} · {f.resolution}
                {f.fps ? ` ${f.fps}fps` : ""}
                {f.note ? ` (${f.note})` : ""}
              </option>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}
