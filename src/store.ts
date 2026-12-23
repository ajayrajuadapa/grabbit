import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { load } from "@tauri-apps/plugin-store";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { create } from "zustand";
import type {
  AppSettings,
  CookiesSource,
  DownloadJob,
  DownloadLogEvent,
  DownloadMode,
  DownloadProgressEvent,
  DownloadRequest,
  PlaylistGroup,
  PlaylistInfo,
  VideoQuality,
} from "./types";

const SETTINGS_FILE = "settings.json";
const QUEUE_FILE = "queue.json";
const IN_FLIGHT = ["fetching", "queued", "downloading", "merging", "retrying"];
const MAX_LOGS = 400;

let pendingUpdateHandle: Update | null = null;

interface AppUpdateInfo {
  version: string;
  notes: string | null;
}

type AppUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "up-to-date"
  | "error";

interface PlaylistPromptState {
  url: string;
  mode: DownloadMode;
  quality: VideoQuality;
}

interface PlaylistPickerState {
  info: PlaylistInfo;
  mode: DownloadMode;
  quality: VideoQuality;
  selectedIds: string[];
}

interface QueueState {
  jobs: DownloadJob[];
  groups: Record<string, PlaylistGroup>;
  logs: DownloadLogEvent[];
  settings: AppSettings;
  settingsLoaded: boolean;
  clipboardOffer: string | null;
  dismissedClipboardUrl: string | null;
  playlistPrompt: PlaylistPromptState | null;
  playlistPicker: PlaylistPickerState | null;
  playlistLoading: boolean;
  playlistError: string | null;
  appUpdate: AppUpdateInfo | null;
  appUpdateStatus: AppUpdateStatus;
  appUpdateProgress: number | null;
  appUpdateError: string | null;

  initApp: () => Promise<void>;
  checkForAppUpdate: (silent?: boolean) => Promise<void>;
  installAppUpdate: () => Promise<void>;
  dismissAppUpdate: () => void;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  checkClipboard: () => Promise<void>;
  dismissClipboardOffer: () => void;

  grab: (
    url: string,
    mode: DownloadMode,
    quality: VideoQuality,
    formatId?: string | null,
  ) => Promise<void>;
  grabSingleVideo: (
    url: string,
    mode: DownloadMode,
    quality: VideoQuality,
    formatId?: string | null,
  ) => Promise<void>;
  openPlaylistPicker: (
    url: string,
    mode: DownloadMode,
    quality: VideoQuality,
  ) => Promise<void>;
  dismissPlaylistUi: () => void;
  togglePlaylistEntry: (id: string) => void;
  selectAllPlaylistEntries: (selected: boolean) => void;
  confirmPlaylistSelection: () => Promise<void>;

  cancelJob: (jobId: string) => Promise<void>;
  cancelGroup: (groupId: string) => Promise<void>;
  retryJob: (jobId: string) => Promise<void>;
  removeJob: (jobId: string) => void;
  removeGroup: (groupId: string) => void;
  openFolder: (job: DownloadJob) => Promise<void>;

  applyProgress: (event: DownloadProgressEvent) => void;
  appendLog: (event: DownloadLogEvent) => void;
  clearLogs: () => void;
}

function classifyUrl(raw: string): "both" | "playlist" | "single" {
  try {
    const u = new URL(raw.trim());
    const hasV = u.searchParams.has("v");
    const hasList = u.searchParams.has("list");
    if (hasV && hasList) return "both";
    if (hasList) return "playlist";
    const path = u.pathname.toLowerCase();
    // Any channel page (/@name, /@name/videos, /channel/…, /c/…, /user/…) lists many
    // videos. Treating it as "single" would hand the whole channel to one yt-dlp process.
    if (
      path === "/playlist" ||
      path.startsWith("/@") ||
      path.startsWith("/channel/") ||
      path.startsWith("/c/") ||
      path.startsWith("/user/")
    ) {
      return "playlist";
    }
    return "single";
  } catch {
    return "single";
  }
}

function isYoutubeUrl(text: string): boolean {
  try {
    const u = new URL(text.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return (
      host === "youtu.be" ||
      host === "youtube.com" ||
      host.endsWith(".youtube.com")
    );
  } catch {
    return false;
  }
}

async function persistSettings(settings: AppSettings) {
  try {
    const store = await load(SETTINGS_FILE);
    await store.set("settings", settings);
    await store.save();
  } catch {
    // Store failures should not crash the UI
  }
}

type SavedQueue = Pick<QueueState, "jobs" | "groups">;

// Keep the queue across window reloads and app restarts. A throttle, not a debounce: progress
// events never pause during downloads, so a debounce would never get to save.
let queueSaveTimer: ReturnType<typeof setTimeout> | undefined;
function saveQueueSoon() {
  queueSaveTimer ??= setTimeout(async () => {
    queueSaveTimer = undefined;
    const { jobs, groups } = useQueueStore.getState();
    const used = new Set(jobs.map((j) => j.playlistGroupId));
    const queue: SavedQueue = {
      jobs,
      groups: Object.fromEntries(Object.entries(groups).filter(([id]) => used.has(id))),
    };
    try {
      const store = await load(QUEUE_FILE);
      await store.set("queue", queue);
      await store.save();
    } catch {
      // Losing the saved queue is not worth breaking the UI over
    }
  }, 1000);
}

/** The saved queue, plus the ids of unfinished jobs the backend is no longer running. */
async function restoreQueue(): Promise<(SavedQueue & { interrupted: string[] }) | null> {
  try {
    const store = await load(QUEUE_FILE);
    const saved = await store.get<SavedQueue>("queue");
    if (!saved || !Array.isArray(saved.jobs)) return null;
    // A window reload leaves jobs running in the backend; an app restart does not.
    const alive = new Set(await invoke<string[]>("active_jobs"));
    const interrupted = saved.jobs
      .filter((j) => IN_FLIGHT.includes(j.status) && !alive.has(j.jobId))
      .map((j) => j.jobId);
    return { jobs: saved.jobs, groups: saved.groups ?? {}, interrupted };
  } catch {
    return null;
  }
}

let queueRestored = false;

function applyTheme(theme: AppSettings["theme"]) {
  const root = document.documentElement;
  if (theme === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", theme);
  }
}

export const useQueueStore = create<QueueState>((set, get) => ({
  jobs: [],
  groups: {},
  logs: [],
  settings: {
    outputDir: "",
    cookies: { kind: "none" },
    maxConcurrent: 3,
    theme: "system",
  },
  settingsLoaded: false,
  clipboardOffer: null,
  dismissedClipboardUrl: null,
  playlistPrompt: null,
  playlistPicker: null,
  playlistLoading: false,
  playlistError: null,
  appUpdate: null,
  appUpdateStatus: "idle",
  appUpdateProgress: null,
  appUpdateError: null,

  initApp: async () => {
    if (get().settingsLoaded) return;
    let defaultDir = "";
    try {
      defaultDir = await invoke<string>("get_default_output_dir");
    } catch {
      defaultDir = "";
    }

    let loaded: Partial<AppSettings> = {};
    try {
      const store = await load(SETTINGS_FILE);
      const saved = await store.get<AppSettings>("settings");
      if (saved) loaded = saved;
    } catch {
      // First run or missing store
    }

    const merged: AppSettings = {
      outputDir: loaded.outputDir?.trim() ? loaded.outputDir : defaultDir,
      cookies: loaded.cookies ?? { kind: "none" },
      maxConcurrent:
        typeof loaded.maxConcurrent === "number"
          ? Math.max(1, Math.min(5, loaded.maxConcurrent))
          : 3,
      theme:
        loaded.theme === "light" || loaded.theme === "dark"
          ? loaded.theme
          : "system",
    };

    applyTheme(merged.theme);
    set({ settings: merged, settingsLoaded: true });

    await invoke("set_max_concurrent", { max: merged.maxConcurrent }).catch(
      () => {},
    );

    if (!queueRestored) {
      queueRestored = true;
      const restored = await restoreQueue();
      // Anything added while restoring wins over the saved copy.
      if (restored) {
        set((state) => ({
          jobs: [...state.jobs, ...restored.jobs.filter((j) => !state.jobs.some((c) => c.jobId === j.jobId))],
          groups: { ...restored.groups, ...state.groups },
        }));
        // Pick up where the last session stopped; yt-dlp continues from the partial files.
        for (const id of restored.interrupted) void get().retryJob(id);
      }
      useQueueStore.subscribe((state, prev) => {
        if (state.jobs !== prev.jobs || state.groups !== prev.groups) saveQueueSoon();
      });
    }
  },

  checkForAppUpdate: async (silent = false) => {
    if (!silent) {
      set({
        appUpdateStatus: "checking",
        appUpdateError: null,
        appUpdateProgress: null,
      });
    }
    try {
      const update = await check();
      if (update) {
        pendingUpdateHandle = update;
        set({
          appUpdate: {
            version: update.version,
            notes: update.body ?? null,
          },
          appUpdateStatus: "available",
          appUpdateError: null,
        });
      } else if (!silent) {
        pendingUpdateHandle = null;
        set({
          appUpdate: null,
          appUpdateStatus: "up-to-date",
          appUpdateError: null,
        });
      }
    } catch (err) {
      if (!silent) {
        set({
          appUpdateStatus: "error",
          appUpdateError: typeof err === "string" ? err : String(err),
        });
      }
    }
  },

  installAppUpdate: async () => {
    const update = pendingUpdateHandle;
    if (!update) return;
    set({
      appUpdateStatus: "downloading",
      appUpdateProgress: 0,
      appUpdateError: null,
    });
    let total = 0;
    let downloaded = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            set({
              appUpdateProgress: Math.min(
                100,
                Math.round((downloaded / total) * 100),
              ),
            });
          }
        } else if (event.event === "Finished") {
          set({ appUpdateProgress: 100 });
        }
      });
      await relaunch();
    } catch (err) {
      set({
        appUpdateStatus: "error",
        appUpdateError: typeof err === "string" ? err : String(err),
      });
    }
  },

  dismissAppUpdate: () => set({ appUpdate: null, appUpdateStatus: "idle" }),

  updateSettings: async (patch: Partial<AppSettings>) => {
    const next: AppSettings = {
      ...get().settings,
      ...patch,
    };
    applyTheme(next.theme);
    set({ settings: next });
    await persistSettings(next);
    await invoke("set_max_concurrent", { max: next.maxConcurrent }).catch(
      () => {},
    );
  },

  checkClipboard: async () => {
    try {
      const raw = await invoke<string | null>("read_clipboard_text");
      if (!raw) return;
      const trimmed = raw.trim();
      if (!isYoutubeUrl(trimmed)) return;
      if (trimmed === get().dismissedClipboardUrl) return;
      if (get().jobs.some((j) => j.url === trimmed)) return;
      set({ clipboardOffer: trimmed });
    } catch {
      // Clipboard unavailable
    }
  },

  dismissClipboardOffer: () => {
    const current = get().clipboardOffer;
    set({
      clipboardOffer: null,
      dismissedClipboardUrl: current ?? get().dismissedClipboardUrl,
    });
  },

  grab: async (
    rawUrl: string,
    mode: DownloadMode,
    quality: VideoQuality,
    formatId?: string | null,
  ) => {
    const url = rawUrl.trim();
    if (!url) return;

    set({
      clipboardOffer: null,
      dismissedClipboardUrl: url,
      playlistError: null,
    });

    const kind = classifyUrl(url);
    if (kind === "both" && !formatId) {
      set({ playlistPrompt: { url, mode, quality }, playlistPicker: null });
      return;
    }
    if (kind === "playlist" && !formatId) {
      await get().openPlaylistPicker(url, mode, quality);
      return;
    }

    await get().grabSingleVideo(url, mode, quality, formatId);
  },

  grabSingleVideo: async (
    rawUrl: string,
    mode: DownloadMode,
    quality: VideoQuality,
    formatId?: string | null,
  ) => {
    const url = rawUrl.trim();
    if (!url) return;

    set({ playlistPrompt: null, playlistPicker: null, playlistError: null });

    let outputDir = get().settings.outputDir;
    if (!outputDir) {
      outputDir = await invoke<string>("get_default_output_dir");
      await get().updateSettings({ outputDir });
    }

    const cookies: CookiesSource = get().settings.cookies;
    const jobId = crypto.randomUUID();
    const initialJob: DownloadJob = {
      jobId,
      url,
      mode,
      quality,
      formatId: formatId ?? null,
      outputDir,
      title: url,
      duration: null,
      playlistGroupId: null,
      playlistTitle: null,
      playlistIndex: null,
      status: "queued",
      percent: null,
      downloadedBytes: null,
      totalBytes: null,
      speedBytesPerSec: null,
      etaSeconds: null,
      filename: null,
      error: null,
    };

    set((state) => ({ jobs: [initialJob, ...state.jobs] }));

    try {
      const req: DownloadRequest = {
        jobId,
        url,
        mode,
        quality,
        formatId: formatId ?? null,
        outputDir,
        cookies,
        playlistTitle: null,
        playlistIndex: null,
      };
      await invoke("start_download", { req });
    } catch (err) {
      const message = typeof err === "string" ? err : String(err);
      set((state) => ({
        jobs: state.jobs.map((job) =>
          job.jobId === jobId
            ? { ...job, status: "error", error: message }
            : job,
        ),
      }));
    }
  },

  openPlaylistPicker: async (
    url: string,
    mode: DownloadMode,
    quality: VideoQuality,
  ) => {
    set({
      playlistPrompt: null,
      playlistPicker: null,
      playlistLoading: true,
      playlistError: null,
    });

    try {
      const info = await invoke<PlaylistInfo>("fetch_playlist", { url });
      set({
        playlistLoading: false,
        playlistPicker: {
          info,
          mode,
          quality,
          selectedIds: info.entries.map((e) => e.id),
        },
      });
    } catch (err) {
      const message = typeof err === "string" ? err : String(err);
      set({ playlistLoading: false, playlistError: message });
    }
  },

  dismissPlaylistUi: () =>
    set({
      playlistPrompt: null,
      playlistPicker: null,
      playlistLoading: false,
      playlistError: null,
    }),

  togglePlaylistEntry: (id: string) => {
    const picker = get().playlistPicker;
    if (!picker) return;
    const exists = picker.selectedIds.includes(id);
    const next = exists
      ? picker.selectedIds.filter((x) => x !== id)
      : [...picker.selectedIds, id];
    set({ playlistPicker: { ...picker, selectedIds: next } });
  },

  selectAllPlaylistEntries: (selected: boolean) => {
    const picker = get().playlistPicker;
    if (!picker) return;
    set({
      playlistPicker: {
        ...picker,
        selectedIds: selected ? picker.info.entries.map((e) => e.id) : [],
      },
    });
  },

  confirmPlaylistSelection: async () => {
    const picker = get().playlistPicker;
    if (!picker) return;

    const selectedSet = new Set(picker.selectedIds);
    const chosen = picker.info.entries.filter((e) => selectedSet.has(e.id));
    if (chosen.length === 0) return;

    let outputDir = get().settings.outputDir;
    if (!outputDir) {
      outputDir = await invoke<string>("get_default_output_dir");
      await get().updateSettings({ outputDir });
    }
    const cookies = get().settings.cookies;

    const groupId = crypto.randomUUID();
    const group: PlaylistGroup = {
      groupId,
      title: picker.info.title,
      url: picker.info.webpageUrl,
      mode: picker.mode,
      quality: picker.quality,
      outputDir,
    };

    const newJobs: DownloadJob[] = chosen.map((entry) => ({
      jobId: crypto.randomUUID(),
      url: entry.url,
      mode: picker.mode,
      quality: picker.quality,
      formatId: null,
      outputDir,
      title: entry.title,
      duration: entry.duration,
      playlistGroupId: groupId,
      playlistTitle: picker.info.title,
      playlistIndex: entry.index,
      status: "queued",
      percent: null,
      downloadedBytes: null,
      totalBytes: null,
      speedBytesPerSec: null,
      etaSeconds: null,
      filename: null,
      error: null,
    }));

    set((state) => ({
      playlistPicker: null,
      groups: { ...state.groups, [groupId]: group },
      jobs: [...newJobs, ...state.jobs],
    }));

    for (const job of newJobs) {
      const req: DownloadRequest = {
        jobId: job.jobId,
        url: job.url,
        mode: job.mode,
        quality: job.quality,
        formatId: null,
        outputDir,
        cookies,
        playlistTitle: job.playlistTitle,
        playlistIndex: job.playlistIndex,
      };
      invoke("start_download", { req }).catch((err) => {
        const message = typeof err === "string" ? err : String(err);
        set((state) => ({
          jobs: state.jobs.map((j) =>
            j.jobId === job.jobId ? { ...j, status: "error", error: message } : j,
          ),
        }));
      });
    }
  },

  cancelJob: async (jobId: string) => {
    await invoke("cancel_download", { jobId }).catch(() => {});
  },

  cancelGroup: async (groupId: string) => {
    const activeIds = get()
      .jobs.filter(
        (j) =>
          j.playlistGroupId === groupId &&
          (j.status === "fetching" ||
            j.status === "queued" ||
            j.status === "downloading" ||
            j.status === "merging" ||
            j.status === "retrying"),
      )
      .map((j) => j.jobId);
    if (activeIds.length > 0) {
      await invoke("cancel_many", { jobIds: activeIds }).catch(() => {});
    }
  },

  retryJob: async (jobId: string) => {
    const existing = get().jobs.find((j) => j.jobId === jobId);
    if (!existing) return;

    const cookies = get().settings.cookies;
    const outputDir = existing.outputDir || get().settings.outputDir;

    set((state) => ({
      jobs: state.jobs.map((j) =>
        j.jobId === jobId
          ? {
              ...j,
              status: "queued",
              percent: null,
              speedBytesPerSec: null,
              etaSeconds: null,
              error: null,
            }
          : j,
      ),
    }));

    const req: DownloadRequest = {
      jobId: existing.jobId,
      url: existing.url,
      mode: existing.mode,
      quality: existing.quality,
      formatId: existing.formatId,
      outputDir,
      cookies,
      playlistTitle: existing.playlistTitle,
      playlistIndex: existing.playlistIndex,
    };

    try {
      await invoke("start_download", { req });
    } catch (err) {
      const message = typeof err === "string" ? err : String(err);
      set((state) => ({
        jobs: state.jobs.map((j) =>
          j.jobId === jobId ? { ...j, status: "error", error: message } : j,
        ),
      }));
    }
  },

  removeJob: (jobId: string) => {
    set((state) => ({
      jobs: state.jobs.filter((job) => job.jobId !== jobId),
    }));
  },

  removeGroup: (groupId: string) => {
    set((state) => {
      const nextGroups = { ...state.groups };
      delete nextGroups[groupId];
      return {
        groups: nextGroups,
        jobs: state.jobs.filter((j) => j.playlistGroupId !== groupId),
      };
    });
  },

  openFolder: async (job: DownloadJob) => {
    const target = job.filename || job.outputDir;
    if (!target) return;
    await invoke("open_path", { path: target }).catch(() => {});
  },

  applyProgress: (event: DownloadProgressEvent) => {
    set((state) => ({
      jobs: state.jobs.map((job) => {
        if (job.jobId !== event.jobId) return job;
        return {
          ...job,
          title: event.title ?? job.title,
          status: event.status,
          percent: event.percent ?? job.percent,
          downloadedBytes: event.downloadedBytes ?? job.downloadedBytes,
          totalBytes: event.totalBytes ?? job.totalBytes,
          speedBytesPerSec:
            event.status === "completed" ||
            event.status === "skipped" ||
            event.status === "cancelled" ||
            event.status === "error"
              ? null
              : (event.speedBytesPerSec ?? job.speedBytesPerSec),
          etaSeconds:
            event.status === "completed" ||
            event.status === "skipped" ||
            event.status === "cancelled" ||
            event.status === "error"
              ? null
              : (event.etaSeconds ?? job.etaSeconds),
          filename: event.filename ?? job.filename,
          error:
            event.status === "downloading" || event.status === "completed"
              ? null
              : (event.error ?? job.error),
        };
      }),
    }));
  },

  appendLog: (event: DownloadLogEvent) => {
    set((state) => {
      const next = [...state.logs, event];
      if (next.length > MAX_LOGS) {
        next.splice(0, next.length - MAX_LOGS);
      }
      return { logs: next };
    });
  },

  clearLogs: () => set({ logs: [] }),
}));
