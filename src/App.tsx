import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Monitor, Moon, Rabbit, Settings as SettingsIcon, Sparkles, Sun, X } from "lucide-react";
import { LogDrawer } from "./components/LogDrawer";
import { QueueList } from "./components/QueueList";
import { Settings } from "./components/Settings";
import { UrlBar } from "./components/UrlBar";
import { useQueueStore } from "./store";
import type {
  DownloadLogEvent,
  DownloadProgressEvent,
} from "./types";

function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const jobs = useQueueStore((s) => s.jobs);
  const groups = useQueueStore((s) => s.groups);
  const logs = useQueueStore((s) => s.logs);
  const initApp = useQueueStore((s) => s.initApp);
  const checkClipboard = useQueueStore((s) => s.checkClipboard);
  const cancelJob = useQueueStore((s) => s.cancelJob);
  const cancelGroup = useQueueStore((s) => s.cancelGroup);
  const retryJob = useQueueStore((s) => s.retryJob);
  const removeJob = useQueueStore((s) => s.removeJob);
  const removeGroup = useQueueStore((s) => s.removeGroup);
  const openFolder = useQueueStore((s) => s.openFolder);
  const applyProgress = useQueueStore((s) => s.applyProgress);
  const appendLog = useQueueStore((s) => s.appendLog);
  const clearLogs = useQueueStore((s) => s.clearLogs);
  const dismissPlaylistUi = useQueueStore((s) => s.dismissPlaylistUi);
  const theme = useQueueStore((s) => s.settings.theme);
  const updateSettings = useQueueStore((s) => s.updateSettings);
  const checkForAppUpdate = useQueueStore((s) => s.checkForAppUpdate);
  const installAppUpdate = useQueueStore((s) => s.installAppUpdate);
  const dismissAppUpdate = useQueueStore((s) => s.dismissAppUpdate);
  const appUpdate = useQueueStore((s) => s.appUpdate);
  const appUpdateStatus = useQueueStore((s) => s.appUpdateStatus);
  const appUpdateProgress = useQueueStore((s) => s.appUpdateProgress);

  const cycleTheme = () => {
    const next =
      theme === "system" ? "light" : theme === "light" ? "dark" : "system";
    void updateSettings({ theme: next });
  };

  useEffect(() => {
    void initApp().then(() => {
      void checkClipboard();
      void checkForAppUpdate(true);
    });

    const unlistenProgress = listen<DownloadProgressEvent>(
      "download-progress",
      (event) => applyProgress(event.payload),
    );
    const unlistenLog = listen<DownloadLogEvent>("download-log", (event) =>
      appendLog(event.payload),
    );

    const onFocus = () => {
      void checkClipboard();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      window.removeEventListener("focus", onFocus);
      void unlistenProgress.then((u) => u());
      void unlistenLog.then((u) => u());
    };
  }, [initApp, checkClipboard, checkForAppUpdate, applyProgress, appendLog]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (settingsOpen) setSettingsOpen(false);
        else if (logsOpen) setLogsOpen(false);
        else dismissPlaylistUi();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        const activeTag = document.activeElement?.tagName.toLowerCase();
        if (activeTag !== "input" && activeTag !== "textarea") {
          inputRef.current?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, logsOpen, dismissPlaylistUi]);

  const themeLabel = theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System";

  return (
    <main className="mx-auto flex h-full max-w-3xl flex-col gap-4 px-5 pb-4 pt-4">
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div
            className="grid h-8 w-8 place-items-center rounded-[10px]"
            style={{ background: "var(--accent)", color: "var(--on-accent)" }}
            aria-hidden="true"
          >
            <Rabbit className="h-[18px] w-[18px]" strokeWidth={2.25} />
          </div>
          <h1 className="text-[15px] font-semibold tracking-tight">Grabbit</h1>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Theme: ${themeLabel}. Click to switch`}
            title={`Theme: ${themeLabel}`}
            className="icon-btn"
          >
            {theme === "light" ? (
              <Sun className="h-4 w-4" />
            ) : theme === "dark" ? (
              <Moon className="h-4 w-4" />
            ) : (
              <Monitor className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
            title="Settings"
            className="icon-btn"
          >
            <SettingsIcon className="h-4 w-4" />
          </button>
        </div>
      </header>

      {appUpdate && (
        <div className="panel animate-in flex items-center gap-3 px-3.5 py-2.5 text-xs">
          <Sparkles className="h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            Grabbit <strong>v{appUpdate.version}</strong> is available
            {appUpdateStatus === "downloading" && appUpdateProgress !== null
              ? ` · ${appUpdateProgress}%`
              : ""}
          </span>
          <button
            type="button"
            disabled={appUpdateStatus === "downloading"}
            onClick={() => void installAppUpdate()}
            className="btn btn-primary btn-sm"
          >
            {appUpdateStatus === "downloading" ? "Installing…" : "Update & restart"}
          </button>
          <button
            type="button"
            onClick={dismissAppUpdate}
            aria-label="Dismiss update notice"
            className="icon-btn icon-btn-sm"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <UrlBar
        inputRef={inputRef}
        showLogs={logsOpen}
        onToggleLogs={() => setLogsOpen((v) => !v)}
      />

      <QueueList
        jobs={jobs}
        groups={groups}
        onCancel={(id) => void cancelJob(id)}
        onCancelGroup={(id) => void cancelGroup(id)}
        onRetry={(id) => void retryJob(id)}
        onRemove={removeJob}
        onRemoveGroup={removeGroup}
        onOpenFolder={(job) => void openFolder(job)}
      />

      <LogDrawer
        open={logsOpen}
        logs={logs}
        onClear={clearLogs}
        onClose={() => setLogsOpen(false)}
      />

      <Settings openDrawer={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </main>
  );
}

export default App;
