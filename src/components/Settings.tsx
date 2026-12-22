import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Download, Folder, RefreshCw, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useQueueStore } from "../store";
import type { CookiesSource, ThemeMode } from "../types";

interface SettingsProps {
  openDrawer: boolean;
  onClose: () => void;
}

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>
        {title}
      </h3>
      {children}
      {hint && (
        <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-faint)" }}>
          {hint}
        </p>
      )}
    </section>
  );
}

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function Settings({ openDrawer, onClose }: SettingsProps) {
  const settings = useQueueStore((s) => s.settings);
  const updateSettings = useQueueStore((s) => s.updateSettings);
  const appUpdate = useQueueStore((s) => s.appUpdate);
  const appUpdateStatus = useQueueStore((s) => s.appUpdateStatus);
  const appUpdateProgress = useQueueStore((s) => s.appUpdateProgress);
  const appUpdateError = useQueueStore((s) => s.appUpdateError);
  const checkForAppUpdate = useQueueStore((s) => s.checkForAppUpdate);
  const installAppUpdate = useQueueStore((s) => s.installAppUpdate);

  const [appVersion, setAppVersion] = useState<string>("");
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
      const currentPath = settings.cookies.kind === "file" ? settings.cookies.path : "";
      await updateSettings({ cookies: { kind: "file", path: currentPath } });
    }
  };

  const handleUpdateYtDlp = async () => {
    setUpdating(true);
    setUpdateMsg(null);
    try {
      const msg = await invoke<string>("update_yt_dlp");
      setUpdateMsg(msg);
      setYtDlpVersion(await invoke<string>("get_yt_dlp_version"));
    } catch (err) {
      setUpdateMsg(typeof err === "string" ? err : String(err));
    } finally {
      setUpdating(false);
    }
  };

  const themeIndex = Math.max(0, THEMES.findIndex((t) => t.value === settings.theme));

  return (
    <div
      className="animate-fade fixed inset-0 z-40 flex justify-end"
      style={{ backgroundColor: "rgba(8, 10, 16, 0.32)", backdropFilter: "blur(2px)" }}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={onClose}
    >
      <aside
        className="animate-slide m-2 flex w-full max-w-sm flex-col overflow-hidden rounded-2xl"
        style={{ backgroundColor: "var(--surface)", boxShadow: "var(--shadow-lg)", border: "1px solid var(--border)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="text-base font-semibold">Settings</h2>
          <button type="button" onClick={onClose} aria-label="Close settings" className="icon-btn">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-5 pb-6 pt-2">
          <Section title="Appearance">
            <div className="segmented" role="radiogroup" aria-label="Theme" style={{ gridAutoColumns: "1fr" }}>
              <span
                className="segmented-thumb"
                style={{ width: "calc(33.333% - 2px)", transform: `translateX(${themeIndex * 100}%)` }}
                aria-hidden="true"
              />
              {THEMES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  role="radio"
                  aria-checked={settings.theme === t.value}
                  onClick={() => void updateSettings({ theme: t.value })}
                  className="segmented-option"
                >
                  {t.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Download folder">
            <div className="flex items-center gap-2">
              <span className="field flex min-w-0 flex-1 items-center truncate" title={settings.outputDir}>
                <span className="truncate">{settings.outputDir || "Not set"}</span>
              </span>
              <button type="button" onClick={() => void handlePickOutputDir()} className="btn btn-soft">
                <Folder className="h-3.5 w-3.5" />
                Change
              </button>
            </div>
          </Section>

          <Section
            title="Parallel downloads"
            hint="More is faster, but YouTube may rate-limit above 3."
          >
            <div className="flex items-center gap-3">
              <input
                id="max-concurrent"
                type="range"
                min={1}
                max={5}
                value={settings.maxConcurrent}
                onChange={(e) => void updateSettings({ maxConcurrent: Number(e.target.value) })}
                aria-label="Parallel downloads"
                className="flex-1 cursor-pointer accent-[var(--accent)]"
              />
              <span className="w-5 text-right text-sm font-semibold tabular-nums">{settings.maxConcurrent}</span>
            </div>
          </Section>

          <Section
            title="Cookies"
            hint="For age-restricted or members-only videos. Chrome and Edge cookies can't be read on Windows; use Firefox or a cookies.txt export."
          >
            <select
              value={settings.cookies.kind}
              onChange={(e) => void handleCookiesKindChange(e.target.value as CookiesSource["kind"])}
              aria-label="Cookies source"
              className="field"
            >
              <option value="none">Don't use cookies</option>
              <option value="firefox">From Firefox</option>
              <option value="file">From cookies.txt file</option>
            </select>
            {settings.cookies.kind === "file" && (
              <div className="animate-fade flex items-center gap-2">
                <span className="field flex min-w-0 flex-1 items-center">
                  <span className="truncate" style={{ color: settings.cookies.path ? undefined : "var(--text-faint)" }}>
                    {settings.cookies.path || "No file chosen"}
                  </span>
                </span>
                <button type="button" onClick={() => void handlePickCookiesFile()} className="btn btn-soft">
                  Choose
                </button>
              </div>
            )}
          </Section>

          <Section title="Download engine" hint={updateMsg ?? "Update yt-dlp if downloads start failing."}>
            <div className="panel flex items-center justify-between gap-3 px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">yt-dlp</p>
                <p className="truncate text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {ytDlpVersion}
                </p>
              </div>
              <button
                type="button"
                disabled={updating}
                onClick={() => void handleUpdateYtDlp()}
                className="btn btn-primary btn-sm"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${updating ? "spin" : ""}`} />
                {updating ? "Updating" : "Update"}
              </button>
            </div>
          </Section>

          <Section
            title="App"
            hint={
              appUpdateError ? (
                <span style={{ color: "var(--danger)" }}>{appUpdateError}</span>
              ) : appUpdateStatus === "up-to-date" ? (
                "You're on the latest version."
              ) : undefined
            }
          >
            <div className="panel flex items-center justify-between gap-3 px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">Grabbit</p>
                <p className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {appVersion ? `v${appVersion}` : "…"}
                </p>
              </div>
              {appUpdate ? (
                <button
                  type="button"
                  disabled={appUpdateStatus === "downloading"}
                  onClick={() => void installAppUpdate()}
                  className="btn btn-primary btn-sm"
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
                  className="btn btn-soft btn-sm"
                  style={{ backgroundColor: "var(--surface)" }}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${appUpdateStatus === "checking" ? "spin" : ""}`} />
                  {appUpdateStatus === "checking" ? "Checking" : "Check for updates"}
                </button>
              )}
            </div>
          </Section>
        </div>
      </aside>
    </div>
  );
}
