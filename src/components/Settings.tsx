import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Download, Folder, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useQueueStore } from "../store";
import type { CookiesSource } from "../types";

interface SettingsProps {
  openDrawer: boolean;
  onClose: () => void;
}

export function Settings({ openDrawer, onClose }: SettingsProps) {
  const settings = useQueueStore((s) => s.settings);
  const updateSettings = useQueueStore((s) => s.updateSettings);
  const appUpdate = useQueueStore((s) => s.appUpdate);
  const appUpdateStatus = useQueueStore((s) => s.appUpdateStatus);
  const appUpdateProgress = useQueueStore((s) => s.appUpdateProgress);
  const appUpdateError = useQueueStore((s) => s.appUpdateError);
  const checkForAppUpdate = useQueueStore((s) => s.checkForAppUpdate);
  const installAppUpdate = useQueueStore((s) => s.installAppUpdate);

  const [appVersion, setAppVersion] = useState<string>("0.1.0");
  const [ytDlpVersion, setYtDlpVersion] = useState<string>("Checking…");
  const [updating, setUpdating] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!openDrawer) return;
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {});
    invoke<string>("get_yt_dlp_version")
      .then((v) => setYtDlpVersion(v || "unknown"))
      .catch(() => setYtDlpVersion("unavailable"));
  }, [openDrawer]);

  if (!openDrawer) return null;

  const handlePickOutputDir = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      defaultPath: settings.outputDir || undefined,
      title: "Select download folder",
    });
    if (typeof selected === "string" && selected.trim()) {
      await updateSettings({ outputDir: selected });
    }
  };

  const handlePickCookiesFile = async () => {
    const selected = await open({
      directory: false,
      multiple: false,
      filters: [{ name: "Cookies", extensions: ["txt"] }],
      title: "Select cookies.txt",
    });
    if (typeof selected === "string" && selected.trim()) {
      await updateSettings({ cookies: { kind: "file", path: selected } });
    }
  };

  const handleCookiesKindChange = async (kind: CookiesSource["kind"]) => {
    if (kind === "none") {
      await updateSettings({ cookies: { kind: "none" } });
    } else if (kind === "firefox") {
      await updateSettings({ cookies: { kind: "firefox" } });
    } else {
      const currentPath =
        settings.cookies.kind === "file" ? settings.cookies.path : "";
      await updateSettings({ cookies: { kind: "file", path: currentPath } });
    }
  };

  const handleUpdateYtDlp = async () => {
    setUpdating(true);
    setUpdateMsg(null);
    try {
      const msg = await invoke<string>("update_yt_dlp");
      setUpdateMsg(msg);
      const ver = await invoke<string>("get_yt_dlp_version");
      setYtDlpVersion(ver);
    } catch (err) {
      setUpdateMsg(typeof err === "string" ? err : String(err));
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/30"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-sm flex-col gap-5 overflow-y-auto p-5 shadow-xl"
        style={{
          backgroundColor: "var(--bg)",
          color: "var(--text)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="cursor-pointer rounded-lg p-1.5 transition hover:opacity-80"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <section className="flex flex-col gap-2">
          <label
            htmlFor="theme-select"
            className="text-xs font-medium"
            style={{ color: "var(--text-muted)" }}
          >
            Appearance
          </label>
          <select
            id="theme-select"
            value={settings.theme}
            onChange={(e) =>
              void updateSettings({
                theme: e.target.value as "system" | "light" | "dark",
              })
            }
            className="rounded-lg px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: "var(--surface)",
              color: "var(--text)",
              border: "1px solid var(--border)",
            }}
          >
            <option value="system">System (follow Windows)</option>
            <option value="light">Light mode</option>
            <option value="dark">Dark mode</option>
          </select>
        </section>

        <section className="flex flex-col gap-2">
          <label className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
            Download folder
          </label>
          <div className="flex items-center gap-2">
            <span
              className="flex-1 truncate rounded-lg px-3 py-2 text-xs"
              style={{ backgroundColor: "var(--surface)" }}
              title={settings.outputDir}
            >
              {settings.outputDir || "Not set"}
            </span>
            <button
              type="button"
              onClick={() => void handlePickOutputDir()}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium"
              style={{ backgroundColor: "var(--surface)" }}
            >
              <Folder className="h-3.5 w-3.5" />
              Browse
            </button>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <label
            htmlFor="max-concurrent"
            className="flex items-center justify-between text-xs font-medium"
            style={{ color: "var(--text-muted)" }}
          >
            <span>Parallel downloads</span>
            <span className="tabular-nums">{settings.maxConcurrent}</span>
          </label>
          <input
            id="max-concurrent"
            type="range"
            min={1}
            max={5}
            value={settings.maxConcurrent}
            onChange={(e) =>
              void updateSettings({ maxConcurrent: Number(e.target.value) })
            }
          />
        </section>

        <section className="flex flex-col gap-2">
          <label
            htmlFor="cookies-source"
            className="text-xs font-medium"
            style={{ color: "var(--text-muted)" }}
          >
            Cookies (for age-gated or member videos)
          </label>
          <select
            id="cookies-source"
            value={settings.cookies.kind}
            onChange={(e) =>
              void handleCookiesKindChange(e.target.value as CookiesSource["kind"])
            }
            className="rounded-lg px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: "var(--surface)",
              color: "var(--text)",
              border: "1px solid var(--border)",
            }}
          >
            <option value="none">None</option>
            <option value="firefox">Firefox (recommended)</option>
            <option value="file">cookies.txt file</option>
          </select>

          {settings.cookies.kind === "file" && (
            <div className="flex items-center gap-2">
              <span
                className="flex-1 truncate rounded-lg px-3 py-2 text-xs"
                style={{ backgroundColor: "var(--surface)" }}
              >
                {settings.cookies.path || "Choose cookies.txt…"}
              </span>
              <button
                type="button"
                onClick={() => void handlePickCookiesFile()}
                className="cursor-pointer rounded-lg px-3 py-2 text-xs font-medium"
                style={{ backgroundColor: "var(--surface)" }}
              >
                Pick
              </button>
            </div>
          )}

          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
            Chrome and Edge use app-bound cookie encryption on Windows, so use Firefox or export a Netscape cookies.txt file.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium">yt-dlp engine</p>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Version: {ytDlpVersion}
              </p>
            </div>
            <button
              type="button"
              disabled={updating}
              onClick={() => void handleUpdateYtDlp()}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-[var(--on-accent)] disabled:cursor-not-allowed disabled:opacity-50"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${updating ? "animate-spin" : ""}`} />
              {updating ? "Updating…" : "Update yt-dlp"}
            </button>
          </div>
          {updateMsg && (
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {updateMsg}
            </p>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium">Grabbit app</p>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Version: v{appVersion}
              </p>
            </div>
            {appUpdate ? (
              <button
                type="button"
                disabled={appUpdateStatus === "downloading"}
                onClick={() => void installAppUpdate()}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-[var(--on-accent)] disabled:cursor-not-allowed disabled:opacity-50"
                style={{ backgroundColor: "var(--success)" }}
              >
                <Download className="h-3.5 w-3.5" />
                {appUpdateStatus === "downloading"
                  ? `Installing ${appUpdateProgress ?? 0}%`
                  : `Install v${appUpdate.version}`}
              </button>
            ) : (
              <button
                type="button"
                disabled={appUpdateStatus === "checking"}
                onClick={() => void checkForAppUpdate(false)}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium"
                style={{ backgroundColor: "var(--surface)" }}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${appUpdateStatus === "checking" ? "animate-spin" : ""}`}
                />
                {appUpdateStatus === "checking" ? "Checking…" : "Check updates"}
              </button>
            )}
          </div>
          {appUpdateStatus === "up-to-date" && (
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              You are on the latest version.
            </p>
          )}
          {appUpdateError && (
            <p className="text-[11px]" style={{ color: "var(--danger)" }}>
              {appUpdateError}
            </p>
          )}
        </section>
      </aside>
    </div>
  );
}
