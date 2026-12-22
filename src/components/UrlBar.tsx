import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, ChevronRight, Clipboard, X } from "lucide-react";
import { useState, type FormEvent, type RefObject } from "react";
import { useQueueStore } from "../store";
import type { DownloadMode, FormatOption, VideoInfo, VideoQuality } from "../types";

interface UrlBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  showLogs: boolean;
  onToggleLogs: () => void;
}

type PresetKey = "video:1080" | "video:best" | "video:720" | "video:480" | "audio:1080";

const PRESETS: { value: PresetKey; label: string; mode: DownloadMode; quality: VideoQuality }[] = [
  { value: "video:1080", label: "Video · Best (1080p)", mode: "video", quality: "1080" },
  { value: "video:best", label: "Video · Highest", mode: "video", quality: "best" },
  { value: "video:720", label: "Video · 720p", mode: "video", quality: "720" },
  { value: "video:480", label: "Video · 480p", mode: "video", quality: "480" },
  { value: "audio:1080", label: "Audio · Best (M4A)", mode: "audio", quality: "1080" },
];

export function UrlBar({ inputRef, showLogs, onToggleLogs }: UrlBarProps) {
  const [url, setUrl] = useState("");
  const [preset, setPreset] = useState<PresetKey>("video:1080");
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

  const activePreset = PRESETS.find((p) => p.value === preset) ?? PRESETS[0];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    const picked =
      showAdvanced && selectedFormatId
        ? formats.find((f) => f.formatId === selectedFormatId)
        : undefined;
    const fmt = picked
      ? picked.vcodec && !picked.acodec && activePreset.mode === "video"
        ? `${picked.formatId}+bestaudio[ext=m4a]/${picked.formatId}+bestaudio`
        : picked.formatId
      : null;
    setUrl("");
    setFormats([]);
    setSelectedFormatId("");
    setFormatsError(null);
    void grab(trimmed, activePreset.mode, activePreset.quality, fmt);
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
    <section className="flex flex-col gap-2">
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          ref={inputRef}
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste a YouTube link…"
          aria-label="YouTube URL"
          className="flex-1 rounded-lg px-3.5 py-2.5 text-sm outline-none transition focus:ring-2"
          style={{
            backgroundColor: "var(--surface)",
            color: "var(--text)",
            border: "1px solid var(--border)",
          }}
        />

        <select
          value={preset}
          onChange={(e) => setPreset(e.target.value as PresetKey)}
          aria-label="Mode and quality"
          className="rounded-lg px-3 py-2.5 text-sm outline-none transition focus:ring-2"
          style={{
            backgroundColor: "var(--surface)",
            color: "var(--text)",
            border: "1px solid var(--border)",
          }}
        >
          {PRESETS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>

        <button
          type="submit"
          disabled={!url.trim()}
          className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-medium text-[var(--on-accent)] transition focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-45"
          style={{ backgroundColor: "var(--accent)" }}
        >
          Grab
        </button>
      </form>

      {clipboardOffer && (
        <div
          className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--surface)",
            color: "var(--text-muted)",
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Clipboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Link in clipboard: {clipboardOffer}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleAcceptClipboard}
              className="cursor-pointer rounded px-2 py-1 font-medium text-[var(--on-accent)]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Paste
            </button>
            <button
              type="button"
              onClick={dismissClipboardOffer}
              aria-label="Dismiss clipboard link"
              className="cursor-pointer rounded p-1 hover:opacity-80"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {playlistPrompt && (
        <div
          className="flex items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-sm"
          style={{ backgroundColor: "var(--surface)" }}
        >
          <span>This link points to a video inside a playlist.</span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void grabSingleVideo(
                  playlistPrompt.url,
                  playlistPrompt.mode,
                  playlistPrompt.quality,
                )
              }
              className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium"
              style={{ backgroundColor: "var(--surface-muted)" }}
            >
              This video
            </button>
            <button
              type="button"
              onClick={() =>
                void openPlaylistPicker(
                  playlistPrompt.url,
                  playlistPrompt.mode,
                  playlistPrompt.quality,
                )
              }
              className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--on-accent)]"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Whole playlist
            </button>
            <button
              type="button"
              onClick={dismissPlaylistUi}
              aria-label="Dismiss playlist prompt"
              className="cursor-pointer rounded p-1"
              style={{ color: "var(--text-muted)" }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {playlistLoading && (
        <div
          className="rounded-lg px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: "var(--surface)", color: "var(--text-muted)" }}
        >
          Loading playlist entries…
        </div>
      )}

      {playlistError && (
        <div
          className="flex items-center justify-between rounded-lg px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: "var(--surface)", color: "var(--danger)" }}
        >
          <span>{playlistError}</span>
          <button
            type="button"
            onClick={dismissPlaylistUi}
            aria-label="Dismiss playlist error"
            className="cursor-pointer p-1"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {playlistPicker && (
        <div
          className="flex flex-col gap-2.5 rounded-lg p-3.5"
          style={{ backgroundColor: "var(--surface)" }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{playlistPicker.info.title}</p>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                {playlistPicker.selectedIds.length} of {playlistPicker.info.entries.length} selected
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => selectAllPlaylistEntries(true)}
                className="cursor-pointer rounded px-2 py-1"
                style={{ backgroundColor: "var(--surface-muted)" }}
              >
                Select all
              </button>
              <button
                type="button"
                onClick={() => selectAllPlaylistEntries(false)}
                className="cursor-pointer rounded px-2 py-1"
                style={{ backgroundColor: "var(--surface-muted)" }}
              >
                None
              </button>
            </div>
          </div>

          <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto pr-1">
            {playlistPicker.info.entries.map((entry) => {
              const checked = playlistPicker.selectedIds.includes(entry.id);
              return (
                <li key={entry.id}>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded px-2 py-1 text-xs hover:opacity-85">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePlaylistEntry(entry.id)}
                    />
                    <span
                      className="w-6 shrink-0 tabular-nums"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {entry.index}.
                    </span>
                    <span className="truncate">{entry.title}</span>
                  </label>
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={dismissPlaylistUi}
              className="cursor-pointer rounded-lg px-3 py-1.5 text-xs"
              style={{ backgroundColor: "var(--surface-muted)" }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={playlistPicker.selectedIds.length === 0}
              onClick={() => void confirmPlaylistSelection()}
              className="cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium text-[var(--on-accent)] disabled:cursor-not-allowed disabled:opacity-45"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Grab {playlistPicker.selectedIds.length} videos
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex cursor-pointer items-center gap-1 text-xs"
          style={{ color: "var(--text-muted)" }}
        >
          {showAdvanced ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          Advanced
        </button>

        {showAdvanced && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!url.trim() || formatsLoading}
              onClick={() => void handleInspectFormats()}
              className="cursor-pointer rounded px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: "var(--surface)",
                color: "var(--text-muted)",
              }}
            >
              {formatsLoading ? "Inspecting…" : "Format picker"}
            </button>
            <button
              type="button"
              onClick={onToggleLogs}
              className="cursor-pointer rounded px-2 py-1 text-xs"
              style={{
                backgroundColor: "var(--surface)",
                color: showLogs ? "var(--accent)" : "var(--text-muted)",
              }}
            >
              {showLogs ? "Hide logs" : "Show logs"}
            </button>
          </div>
        )}
      </div>

      {showAdvanced && formatsError && (
        <p className="text-xs" style={{ color: "var(--danger)" }}>
          {formatsError}
        </p>
      )}

      {showAdvanced && formats.length > 0 && (
        <div
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs"
          style={{ backgroundColor: "var(--surface)" }}
        >
          <label htmlFor="format-override" style={{ color: "var(--text-muted)" }}>
            Format override:
          </label>
          <select
            id="format-override"
            value={selectedFormatId}
            onChange={(e) => setSelectedFormatId(e.target.value)}
            className="flex-1 rounded px-2 py-1 text-xs outline-none"
            style={{
              backgroundColor: "var(--surface-muted)",
              color: "var(--text)",
            }}
          >
            <option value="">Default preset ({activePreset.label})</option>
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
