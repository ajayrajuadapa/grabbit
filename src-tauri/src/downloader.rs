use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::Notify;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, OpenClipboard,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};

use crate::bin_path::SidecarPaths;
use crate::models::{
    CookiesSource, DownloadLogEvent, DownloadMode, DownloadProgressEvent, DownloadRequest,
    FormatOption, JobStatus, PlaylistEntry, PlaylistInfo, VideoInfo, VideoQuality,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const CF_UNICODETEXT: u32 = 13;

pub const DOWNLOAD_PROGRESS_EVENT: &str = "download-progress";
pub const DOWNLOAD_LOG_EVENT: &str = "download-log";

/// RAII wrapper around a Windows Job Object configured with `KILL_ON_JOB_CLOSE`.
/// Dropping this handle kills `yt-dlp.exe` and any descendant `ffmpeg.exe` / `deno.exe`.
pub struct JobObject {
    handle: HANDLE,
}

unsafe impl Send for JobObject {}
unsafe impl Sync for JobObject {}

impl JobObject {
    pub fn new() -> Result<Self, String> {
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(format!(
                "CreateJobObjectW failed: {}",
                std::io::Error::last_os_error()
            ));
        }

        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

        let ok = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast::<c_void>(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };

        if ok == 0 {
            let err = std::io::Error::last_os_error();
            unsafe { CloseHandle(handle) };
            return Err(format!("SetInformationJobObject failed: {err}"));
        }

        Ok(Self { handle })
    }

    pub fn assign_process(&self, process_handle: *mut c_void) -> Result<(), String> {
        let ok = unsafe { AssignProcessToJobObject(self.handle, process_handle as HANDLE) };
        if ok == 0 {
            return Err(format!(
                "AssignProcessToJobObject failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    }
}

impl Drop for JobObject {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe {
                CloseHandle(self.handle);
            }
            self.handle = std::ptr::null_mut();
        }
    }
}

struct LimiterInner {
    active: usize,
    max: usize,
}

pub struct ConcurrencyLimiter {
    inner: Mutex<LimiterInner>,
    notify: Notify,
}

impl ConcurrencyLimiter {
    pub fn new(max: usize) -> Self {
        Self {
            inner: Mutex::new(LimiterInner {
                active: 0,
                max: max.clamp(1, 5),
            }),
            notify: Notify::new(),
        }
    }

    pub fn set_max(&self, max: usize) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.max = max.clamp(1, 5);
        }
        self.notify.notify_waiters();
    }

    pub fn wake_all(&self) {
        self.notify.notify_waiters();
    }

    pub async fn acquire(self: &Arc<Self>, cancelled: &AtomicBool) -> Option<ConcurrencyPermit> {
        loop {
            if cancelled.load(Ordering::SeqCst) {
                return None;
            }
            let notified = self.notify.notified();
            {
                let mut guard = self.inner.lock().ok()?;
                if guard.active < guard.max {
                    guard.active += 1;
                    return Some(ConcurrencyPermit {
                        limiter: Arc::clone(self),
                    });
                }
            }
            notified.await;
        }
    }
}

pub struct ConcurrencyPermit {
    limiter: Arc<ConcurrencyLimiter>,
}

impl Drop for ConcurrencyPermit {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.limiter.inner.lock() {
            guard.active = guard.active.saturating_sub(1);
        }
        self.limiter.notify.notify_waiters();
    }
}

pub struct JobHandle {
    job: Option<JobObject>,
    cancelled: Arc<AtomicBool>,
}

pub struct AppState {
    pub sidecars: SidecarPaths,
    pub jobs: Arc<Mutex<HashMap<String, JobHandle>>>,
    pub limiter: Arc<ConcurrencyLimiter>,
}

impl AppState {
    pub fn new(sidecars: SidecarPaths) -> Self {
        Self {
            sidecars,
            jobs: Arc::new(Mutex::new(HashMap::new())),
            limiter: Arc::new(ConcurrencyLimiter::new(3)),
        }
    }

    pub fn cancel_all(&self) {
        if let Ok(mut guard) = self.jobs.lock() {
            for (_, mut handle) in guard.drain() {
                handle.cancelled.store(true, Ordering::SeqCst);
                drop(handle.job.take());
            }
        }
        self.limiter.wake_all();
    }
}

pub fn validate_http_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Please enter a YouTube URL.".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("Invalid URL.".to_string());
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| "Invalid URL format.".to_string())?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return Err("Only http:// and https:// URLs are supported.".to_string()),
    }
    if parsed.host_str().is_none() {
        return Err("URL must include a valid host.".to_string());
    }
    Ok(parsed.to_string())
}

fn yt_dlp_command(sidecars: &SidecarPaths) -> Command {
    let existing_path = std::env::var_os("PATH").unwrap_or_default();
    let mut paths = vec![sidecars.bin_dir.clone()];
    paths.extend(std::env::split_paths(&existing_path));
    let joined_path = std::env::join_paths(paths).unwrap_or(existing_path);

    let mut cmd = Command::new(&sidecars.yt_dlp);
    cmd.creation_flags(CREATE_NO_WINDOW)
        .env("PATH", joined_path)
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

pub async fn fetch_info(sidecars: &SidecarPaths, raw_url: &str) -> Result<VideoInfo, String> {
    let url = validate_http_url(raw_url)?;
    let deno_arg = format!("deno:{}", sidecars.deno.display());

    let args = vec![
        "-J".to_string(),
        "--no-playlist".to_string(),
        "--no-warnings".to_string(),
        "--js-runtimes".to_string(),
        deno_arg,
        "--".to_string(),
        url.clone(),
    ];

    let output = yt_dlp_command(sidecars)
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(friendly_yt_dlp_error(&stderr));
    }

    let json: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse video metadata: {e}"))?;

    let id = json
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let title = json
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled video")
        .to_string();
    let duration = json.get("duration").and_then(|v| v.as_f64());
    let uploader = json
        .get("uploader")
        .or_else(|| json.get("channel"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let thumbnail = json
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let webpage_url = json
        .get("webpage_url")
        .and_then(|v| v.as_str())
        .unwrap_or(&url)
        .to_string();

    let formats = parse_formats(&json);

    Ok(VideoInfo {
        id,
        title,
        duration,
        uploader,
        thumbnail,
        webpage_url,
        formats,
    })
}

fn parse_formats(json: &serde_json::Value) -> Vec<FormatOption> {
    let Some(arr) = json.get("formats").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    arr.iter()
        .filter_map(|f| {
            let format_id = f.get("format_id")?.as_str()?.to_string();
            let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("").to_string();
            // Skip storyboard frames
            if ext == "mhtml" {
                return None;
            }
            let vcodec = f
                .get("vcodec")
                .and_then(|v| v.as_str())
                .filter(|s| *s != "none")
                .map(ToString::to_string);
            let acodec = f
                .get("acodec")
                .and_then(|v| v.as_str())
                .filter(|s| *s != "none")
                .map(ToString::to_string);
            let resolution = f
                .get("resolution")
                .and_then(|v| v.as_str())
                .map(ToString::to_string)
                .unwrap_or_else(|| {
                    if vcodec.is_none() {
                        "audio only".to_string()
                    } else {
                        "unknown".to_string()
                    }
                });
            let fps = f.get("fps").and_then(|v| v.as_f64());
            let filesize = f
                .get("filesize")
                .or_else(|| f.get("filesize_approx"))
                .and_then(|v| v.as_u64());
            let note = f
                .get("format_note")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);

            Some(FormatOption {
                format_id,
                ext,
                resolution,
                fps,
                filesize,
                vcodec,
                acodec,
                note,
            })
        })
        .collect()
}

pub async fn fetch_playlist(sidecars: &SidecarPaths, raw_url: &str) -> Result<PlaylistInfo, String> {
    let url = validate_http_url(raw_url)?;
    let deno_arg = format!("deno:{}", sidecars.deno.display());

    let args = vec![
        "-J".to_string(),
        "--flat-playlist".to_string(),
        "--no-warnings".to_string(),
        "--js-runtimes".to_string(),
        deno_arg,
        "--".to_string(),
        url.clone(),
    ];

    let output = yt_dlp_command(sidecars)
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(friendly_yt_dlp_error(&stderr));
    }

    let json: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse playlist metadata: {e}"))?;

    let id = json
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("playlist")
        .to_string();
    let title = json
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Playlist")
        .to_string();
    let webpage_url = json
        .get("webpage_url")
        .and_then(|v| v.as_str())
        .unwrap_or(&url)
        .to_string();

    let raw_entries = json
        .get("entries")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut entries = Vec::with_capacity(raw_entries.len());
    for (idx, item) in raw_entries.into_iter().enumerate() {
        let entry_id = item
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let entry_title = item
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled video")
            .to_string();
        let raw_entry_url = item
            .get("webpage_url")
            .or_else(|| item.get("url"))
            .and_then(|v| v.as_str())
            .unwrap_or("");

        let entry_url = if raw_entry_url.starts_with("http://") || raw_entry_url.starts_with("https://") {
            raw_entry_url.to_string()
        } else if !entry_id.is_empty() {
            format!("https://www.youtube.com/watch?v={entry_id}")
        } else {
            continue;
        };

        let duration = item.get("duration").and_then(|v| v.as_f64());

        entries.push(PlaylistEntry {
            id: if entry_id.is_empty() {
                format!("entry-{}", idx + 1)
            } else {
                entry_id
            },
            title: entry_title,
            url: entry_url,
            duration,
            index: idx + 1,
        });
    }

    if entries.is_empty() {
        return Err("No downloadable videos found in this playlist.".to_string());
    }

    Ok(PlaylistInfo {
        id,
        title,
        webpage_url,
        entries,
    })
}

pub async fn start_download(
    app: AppHandle,
    state: Arc<AppState>,
    req: DownloadRequest,
) -> Result<(), String> {
    if req.job_id.trim().is_empty() {
        return Err("Job ID cannot be empty.".to_string());
    }
    let validated_url = validate_http_url(&req.url)?;

    if req.output_dir.trim().is_empty() {
        return Err("Output directory cannot be empty.".to_string());
    }

    let target_dir = resolve_target_dir(&req.output_dir, req.playlist_title.as_deref());
    tokio::fs::create_dir_all(&target_dir)
        .await
        .map_err(|e| format!("Failed to create output directory: {e}"))?;

    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = state.jobs.lock().map_err(|_| "Job state lock poisoned.")?;
        if jobs.contains_key(&req.job_id) {
            return Err("A job with this ID is already running.".to_string());
        }
        jobs.insert(
            req.job_id.clone(),
            JobHandle {
                job: None,
                cancelled: Arc::clone(&cancelled),
            },
        );
    }

    emit_progress(&app, DownloadProgressEvent::status_only(&req.job_id, JobStatus::Queued));

    let args = build_download_args(&state.sidecars, &req, &target_dir, &validated_url);
    let job_id = req.job_id.clone();

    tokio::spawn(async move {
        let Some(_permit) = state.limiter.acquire(&cancelled).await else {
            if let Ok(mut guard) = state.jobs.lock() {
                guard.remove(&job_id);
            }
            emit_progress(&app, DownloadProgressEvent::status_only(&job_id, JobStatus::Cancelled));
            return;
        };

        let job_object = match JobObject::new() {
            Ok(j) => j,
            Err(err) => {
                cleanup_job(&state.jobs, &job_id);
                emit_progress(&app, DownloadProgressEvent::with_error(&job_id, err));
                return;
            }
        };

        let mut child = match yt_dlp_command(&state.sidecars)
            .args(&args)
            .kill_on_drop(true)
            .spawn()
        {
            Ok(c) => c,
            Err(e) => {
                cleanup_job(&state.jobs, &job_id);
                emit_progress(
                    &app,
                    DownloadProgressEvent::with_error(&job_id, format!("Failed to start yt-dlp: {e}")),
                );
                return;
            }
        };

        if let Some(raw_handle) = child.raw_handle() {
            if let Err(err) = job_object.assign_process(raw_handle) {
                let _ = child.kill().await;
                cleanup_job(&state.jobs, &job_id);
                emit_progress(&app, DownloadProgressEvent::with_error(&job_id, err));
                return;
            }
        } else {
            let _ = child.kill().await;
            cleanup_job(&state.jobs, &job_id);
            emit_progress(
                &app,
                DownloadProgressEvent::with_error(
                    &job_id,
                    "yt-dlp exited before Job Object assignment.",
                ),
            );
            return;
        }

        // Attach the JobObject to the active JobHandle, or kill immediately if cancelled mid-spawn.
        {
            let mut guard = state.jobs.lock().expect("Job state lock poisoned");
            if cancelled.load(Ordering::SeqCst) {
                drop(job_object);
                guard.remove(&job_id);
                return;
            }
            if let Some(handle) = guard.get_mut(&job_id) {
                handle.job = Some(job_object);
            }
        }

        emit_progress(
            &app,
            DownloadProgressEvent::status_only(&job_id, JobStatus::Downloading),
        );

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let mut last_filename: Option<String> = None;
        let mut skipped_by_archive = false;
        let mut stderr_lines: Vec<String> = Vec::new();

        let stdout_task = async {
            if let Some(out) = stdout {
                let mut reader = BufReader::new(out).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if cancelled.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Some(title) = line.strip_prefix("GRABBIT_TITLE:") {
                        let trimmed = title.trim().to_string();
                        if !trimmed.is_empty() {
                            let mut evt =
                                DownloadProgressEvent::status_only(&job_id, JobStatus::Downloading);
                            evt.title = Some(trimmed);
                            emit_progress(&app, evt);
                        }
                        continue;
                    }
                    if let Some(json_str) = line.strip_prefix("GRABBIT_PROGRESS:") {
                        if let Ok(prog) = serde_json::from_str::<YtDlpProgress>(json_str) {
                            if let Some(ref f) = prog.filename {
                                last_filename = Some(f.clone());
                            }
                            let event = prog.into_event(&job_id);
                            emit_progress(&app, event);
                        }
                        continue;
                    }

                    let _ = app.emit(
                        DOWNLOAD_LOG_EVENT,
                        DownloadLogEvent {
                            job_id: job_id.clone(),
                            stream: "stdout".to_string(),
                            line: line.clone(),
                        },
                    );

                    if let Some(final_path) = line.strip_prefix("GRABBIT_FILE:") {
                        let trimmed = final_path.trim().to_string();
                        if !trimmed.is_empty() {
                            last_filename = Some(trimmed);
                        }
                    } else if line.contains("has already been recorded in the archive") {
                        skipped_by_archive = true;
                    } else if let Some(dest) = extract_destination(&line) {
                        last_filename = Some(dest.clone());
                        if is_postprocess_line(&line) {
                            let mut evt =
                                DownloadProgressEvent::status_only(&job_id, JobStatus::Merging);
                            evt.filename = Some(dest);
                            evt.percent = Some(100.0);
                            emit_progress(&app, evt);
                        }
                    } else if is_postprocess_line(&line) {
                        let mut evt =
                            DownloadProgressEvent::status_only(&job_id, JobStatus::Merging);
                        evt.filename = last_filename.clone();
                        evt.percent = Some(100.0);
                        emit_progress(&app, evt);
                    }
                }
            }
        };

        let stderr_task = async {
            if let Some(err) = stderr {
                let mut reader = BufReader::new(err).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if cancelled.load(Ordering::SeqCst) {
                        break;
                    }
                    if !line.trim().is_empty() {
                        let _ = app.emit(
                            DOWNLOAD_LOG_EVENT,
                            DownloadLogEvent {
                                job_id: job_id.clone(),
                                stream: "stderr".to_string(),
                                line: line.clone(),
                            },
                        );

                        let lower = line.to_lowercase();
                        if lower.contains("429") || lower.contains("retrying") || lower.contains("sleeping") {
                            let mut evt =
                                DownloadProgressEvent::status_only(&job_id, JobStatus::Retrying);
                            evt.error = Some("Rate limited, retrying".to_string());
                            emit_progress(&app, evt);
                        }

                        stderr_lines.push(line);
                        if stderr_lines.len() > 30 {
                            stderr_lines.remove(0);
                        }
                    }
                }
            }
        };

        tokio::join!(stdout_task, stderr_task);
        let status = child.wait().await;

        cleanup_job(&state.jobs, &job_id);

        if cancelled.load(Ordering::SeqCst) {
            return;
        }

        match status {
            Ok(exit) if exit.success() => {
                let final_status = if skipped_by_archive {
                    JobStatus::Skipped
                } else {
                    JobStatus::Completed
                };
                let mut evt = DownloadProgressEvent::status_only(&job_id, final_status);
                evt.percent = Some(100.0);
                evt.filename = last_filename;
                emit_progress(&app, evt);
            }
            Ok(exit) => {
                let combined = stderr_lines.join("\n");
                let msg = if combined.trim().is_empty() {
                    format!("yt-dlp exited with code {}", exit.code().unwrap_or(-1))
                } else {
                    friendly_yt_dlp_error(&combined)
                };
                emit_progress(&app, DownloadProgressEvent::with_error(&job_id, msg));
            }
            Err(e) => {
                emit_progress(
                    &app,
                    DownloadProgressEvent::with_error(&job_id, format!("Process error: {e}")),
                );
            }
        }
    });

    Ok(())
}

pub fn cancel_download(app: &AppHandle, state: &AppState, job_id: &str) -> Result<(), String> {
    let removed = {
        let mut jobs = state.jobs.lock().map_err(|_| "Job state lock poisoned.")?;
        if let Some(mut handle) = jobs.remove(job_id) {
            handle.cancelled.store(true, Ordering::SeqCst);
            drop(handle.job.take());
            true
        } else {
            false
        }
    };

    if removed {
        state.limiter.wake_all();
        emit_progress(app, DownloadProgressEvent::status_only(job_id, JobStatus::Cancelled));
    }

    Ok(())
}

pub async fn get_yt_dlp_version(sidecars: &SidecarPaths) -> Result<String, String> {
    let output = yt_dlp_command(sidecars)
        .arg("--version")
        .output()
        .await
        .map_err(|e| format!("Failed to run yt-dlp --version: {e}"))?;

    if !output.status.success() {
        return Err("Could not read yt-dlp version.".to_string());
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

pub async fn update_yt_dlp(sidecars: &SidecarPaths) -> Result<String, String> {
    let output = yt_dlp_command(sidecars)
        .arg("-U")
        .output()
        .await
        .map_err(|e| format!("Failed to run yt-dlp -U: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if detail.is_empty() {
            "Update failed (offline or blocked). Existing binary left untouched.".to_string()
        } else {
            detail
        });
    }

    Ok(if stdout.is_empty() {
        "yt-dlp is up to date.".to_string()
    } else {
        stdout
    })
}

pub fn open_path_in_explorer(raw_path: &str) -> Result<(), String> {
    let path = Path::new(raw_path.trim());
    if !path.exists() {
        return Err("Path does not exist on disk.".to_string());
    }

    if path.is_file() {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{}", path.display()))
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    } else {
        std::process::Command::new("explorer.exe")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    Ok(())
}

pub fn read_clipboard_text() -> Option<String> {
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return None;
        }
        let handle = GetClipboardData(CF_UNICODETEXT);
        if handle.is_null() {
            CloseClipboard();
            return None;
        }
        let ptr = GlobalLock(handle) as *const u16;
        if ptr.is_null() {
            CloseClipboard();
            return None;
        }
        let mut len = 0usize;
        while *ptr.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        let text = String::from_utf16_lossy(slice);
        GlobalUnlock(handle);
        CloseClipboard();
        Some(text)
    }
}

fn cleanup_job(jobs_map: &Arc<Mutex<HashMap<String, JobHandle>>>, job_id: &str) {
    if let Ok(mut guard) = jobs_map.lock() {
        guard.remove(job_id);
    }
}

fn emit_progress(app: &AppHandle, event: DownloadProgressEvent) {
    let _ = app.emit(DOWNLOAD_PROGRESS_EVENT, event);
}

fn resolve_target_dir(base_dir: &str, playlist_title: Option<&str>) -> PathBuf {
    let base = PathBuf::from(base_dir.trim());
    match playlist_title {
        Some(title) if !title.trim().is_empty() => base.join(sanitize_folder_name(title)),
        _ => base,
    }
}

fn sanitize_folder_name(raw: &str) -> String {
    let mut cleaned: String = raw
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => ' ',
            _ => c,
        })
        .collect();
    cleaned = cleaned.trim().trim_end_matches('.').trim().to_string();
    if cleaned.len() > 80 {
        cleaned = cleaned.chars().take(80).collect::<String>().trim().to_string();
    }
    if cleaned.is_empty() {
        "Playlist".to_string()
    } else {
        cleaned
    }
}

fn build_download_args(
    sidecars: &SidecarPaths,
    req: &DownloadRequest,
    target_dir: &Path,
    validated_url: &str,
) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();

    if let Some(ref format_id) = req.format_id {
        let trimmed = format_id.trim();
        if !trimmed.is_empty() {
            args.extend(["-f".into(), trimmed.to_string()]);
            if req.mode == DownloadMode::Video {
                args.extend(["--merge-output-format".into(), "mp4".into()]);
            }
        }
    }

    if args.is_empty() {
        match req.mode {
            DownloadMode::Video => {
                let sort_spec = match req.quality {
                    VideoQuality::Best => "res,ext:mp4:m4a",
                    VideoQuality::Q1080 => "res:1080,ext:mp4:m4a",
                    VideoQuality::Q720 => "res:720,ext:mp4:m4a",
                    VideoQuality::Q480 => "res:480,ext:mp4:m4a",
                };
                args.extend([
                    "-S".into(),
                    sort_spec.into(),
                    "--merge-output-format".into(),
                    "mp4".into(),
                ]);
            }
            DownloadMode::Audio => {
                // Native M4A when available (no re-encode); otherwise convert best audio to M4A.
                args.extend([
                    "-f".into(),
                    "bestaudio[ext=m4a]/bestaudio".into(),
                    "-x".into(),
                    "--audio-format".into(),
                    "m4a".into(),
                ]);
            }
        }
    }

    let output_template = match req.playlist_index {
        Some(idx) if req.playlist_title.is_some() => {
            format!("{idx:03} - %(title).120B [%(id)s].%(ext)s")
        }
        _ => "%(title).150B [%(id)s].%(ext)s".to_string(),
    };

    args.extend([
        "--no-playlist".into(),
        "--newline".into(),
        "--continue".into(),
        "--socket-timeout".into(),
        "15".into(),
        "--fragment-retries".into(),
        "10".into(),
        "-N".into(),
        "4".into(),
        "--retries".into(),
        "10".into(),
        "--retry-sleep".into(),
        "exp=1:30".into(),
        "--http-chunk-size".into(),
        "10M".into(),
        "--embed-metadata".into(),
        "--embed-thumbnail".into(),
        "--convert-thumbnails".into(),
        "jpg".into(),
        "--parse-metadata".into(),
        "%(artist,uploader)s:%(meta_artist)s".into(),
        "--progress-template".into(),
        "download:GRABBIT_PROGRESS:%(progress)j".into(),
        "--print".into(),
        "before_dl:GRABBIT_TITLE:%(title)s".into(),
        "--print".into(),
        "after_move:GRABBIT_FILE:%(filepath)s".into(),
        "--no-simulate".into(),
        "--no-quiet".into(),
        "--progress".into(),
        "--windows-filenames".into(),
        "--js-runtimes".into(),
        format!("deno:{}", sidecars.deno.display()),
        "--ffmpeg-location".into(),
        sidecars.bin_dir.to_string_lossy().into_owned(),
        "-P".into(),
        target_dir.to_string_lossy().into_owned(),
        "-o".into(),
        output_template,
    ]);

    if req.playlist_title.is_some() {
        let archive_name = match req.mode {
            DownloadMode::Video => "archive-video.txt",
            DownloadMode::Audio => "archive-audio.txt",
        };
        args.extend([
            "--download-archive".into(),
            sidecars.data_dir.join(archive_name).to_string_lossy().into_owned(),
        ]);
    }

    if let Some(ref source) = req.cookies {
        match source {
            CookiesSource::None => {}
            CookiesSource::Firefox => {
                args.extend(["--cookies-from-browser".into(), "firefox".into()]);
            }
            CookiesSource::File { path } if !path.trim().is_empty() => {
                args.extend(["--cookies".into(), path.clone()]);
            }
            CookiesSource::File { .. } => {}
        }
    }

    args.push("--".into());
    args.push(validated_url.to_string());
    args
}

#[derive(Debug, Deserialize)]
struct YtDlpProgress {
    status: Option<String>,
    // f64, not u64: fragmented (DASH/HLS) downloads report estimates like `3072.0`,
    // and a u64 field would make serde reject the whole progress line.
    downloaded_bytes: Option<f64>,
    total_bytes: Option<f64>,
    total_bytes_estimate: Option<f64>,
    speed: Option<f64>,
    eta: Option<f64>,
    filename: Option<String>,
}

impl YtDlpProgress {
    fn into_event(self, job_id: &str) -> DownloadProgressEvent {
        let total = self.total_bytes.or(self.total_bytes_estimate);
        let percent = match (self.downloaded_bytes, total) {
            (Some(dl), Some(tot)) if tot > 0.0 => Some((dl / tot * 100.0).min(100.0)),
            _ if self.status.as_deref() == Some("finished") => Some(100.0),
            _ => None,
        };

        let status = JobStatus::Downloading;
        // Fragmented downloads often report `eta: null`; derive it from speed.
        let eta = self.eta.or(match (self.downloaded_bytes, total, self.speed) {
            (Some(dl), Some(tot), Some(sp)) if sp > 0.0 && tot > dl => Some((tot - dl) / sp),
            _ => None,
        });

        DownloadProgressEvent {
            job_id: job_id.to_string(),
            status,
            title: None,
            percent,
            downloaded_bytes: self.downloaded_bytes.map(|b| b as u64),
            total_bytes: total.map(|b| b as u64),
            speed_bytes_per_sec: self.speed,
            eta_seconds: eta,
            filename: self.filename,
            error: None,
        }
    }
}

fn is_postprocess_line(line: &str) -> bool {
    line.starts_with("[Merger]")
        || line.starts_with("[ExtractAudio]")
        || line.starts_with("[Fixup")
        || line.starts_with("[Metadata]")
        || line.starts_with("[EmbedThumbnail]")
        || line.starts_with("[ThumbnailsConvertor]")
}

fn extract_destination(line: &str) -> Option<String> {
    if let Some(rest) = line.strip_prefix("[Merger] Merging formats into \"") {
        return rest.strip_suffix('"').map(ToString::to_string);
    }
    if let Some(rest) = line.strip_prefix("[download] Destination: ") {
        return Some(rest.trim().to_string());
    }
    None
}

fn friendly_yt_dlp_error(stderr: &str) -> String {
    let lower = stderr.to_lowercase();
    if lower.contains("private video") {
        return "This video is private.".to_string();
    }
    if lower.contains("video unavailable") || lower.contains("this video is not available") {
        return "This video is unavailable.".to_string();
    }
    if lower.contains("sign in to confirm") || lower.contains("cookies") {
        return "YouTube requested sign-in (cookies needed).".to_string();
    }
    if lower.contains("http error 429") || lower.contains("too many requests") {
        return "Rate limited by YouTube (HTTP 429). Try again shortly.".to_string();
    }
    if lower.contains("unsupported url") {
        return "Unsupported URL.".to_string();
    }
    if lower.contains("timed out")
        || lower.contains("connection reset")
        || lower.contains("getaddrinfo")
        || lower.contains("failed to resolve")
        || lower.contains("name resolution")
        || lower.contains("network is unreachable")
        || lower.contains("eof occurred in violation of protocol")
    {
        return "Network connection lost. Check internet and click Retry.".to_string();
    }

    stderr
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .map(|l| l.trim_start_matches("ERROR:").trim().to_string())
        .unwrap_or_else(|| "Download failed.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_sidecars() -> SidecarPaths {
        SidecarPaths {
            data_dir: PathBuf::from(r"C:\Users\test\AppData\Local\grabbit"),
            bin_dir: PathBuf::from(r"C:\Users\test\AppData\Local\grabbit\bin"),
            yt_dlp: PathBuf::from(r"C:\Users\test\AppData\Local\grabbit\bin\yt-dlp.exe"),
            deno: PathBuf::from(r"C:\Users\test\AppData\Local\grabbit\bin\deno.exe"),
        }
    }

    #[test]
    fn validates_only_http_urls() {
        assert!(validate_http_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ").is_ok());
        assert!(validate_http_url("http://youtu.be/dQw4w9WgXcQ").is_ok());
        assert!(validate_http_url("--exec calc.exe").is_err());
        assert!(validate_http_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_http_url("   ").is_err());
    }

    #[test]
    fn builds_expected_video_audio_and_playlist_args() {
        let sidecars = test_sidecars();
        let req = DownloadRequest {
            job_id: "j1".into(),
            url: "https://www.youtube.com/watch?v=abc".into(),
            mode: DownloadMode::Video,
            quality: VideoQuality::Q1080,
            format_id: None,
            output_dir: r"C:\Users\test\Downloads\Grabbit".into(),
            cookies: None,
            playlist_title: None,
            playlist_index: None,
        };
        let target_dir = resolve_target_dir(&req.output_dir, None);
        let args = build_download_args(&sidecars, &req, &target_dir, &req.url);
        assert!(args.windows(2).any(|w| w == ["-S", "res:1080,ext:mp4:m4a"]));
        assert!(args.windows(2).any(|w| w == ["--merge-output-format", "mp4"]));
        assert!(!args.iter().any(|a| a == "--downloader"));
        assert!(args.windows(2).any(|w| w == ["-N", "4"]));
        assert!(args.windows(2).any(|w| w == ["--socket-timeout", "15"]));
        assert!(args.iter().any(|a| a == "--embed-thumbnail"));
        assert!(args.iter().any(|a| a == "--embed-metadata"));
        assert!(args.iter().any(|a| a == "--no-quiet"));
        assert!(args.iter().any(|a| a == "--progress"));
        assert!(!args.iter().any(|a| a == "--download-archive"));
        assert_eq!(&args[args.len() - 2..], &["--", "https://www.youtube.com/watch?v=abc"]);

        let pl_req = DownloadRequest {
            mode: DownloadMode::Audio,
            cookies: Some(CookiesSource::Firefox),
            playlist_title: Some("Lo-fi: Mix / 2026".into()),
            playlist_index: Some(12),
            ..req
        };
        let pl_dir = resolve_target_dir(&pl_req.output_dir, pl_req.playlist_title.as_deref());
        assert!(pl_dir.ends_with("Lo-fi_ Mix _ 2026"));
        let pl_args = build_download_args(&sidecars, &pl_req, &pl_dir, &pl_req.url);
        assert!(pl_args.windows(2).any(|w| w == ["-f", "bestaudio[ext=m4a]/bestaudio"]));
        assert!(pl_args.iter().any(|a| a == "--download-archive"));
        assert!(pl_args.iter().any(|a| a.starts_with("012 - ")));
    }

    #[test]
    fn parses_progress_json_and_job_object() {
        let raw = r#"{"status":"downloading","downloaded_bytes":500,"total_bytes":1000,"speed":250.0,"eta":2.0,"filename":"video.mp4"}"#;
        let prog: YtDlpProgress = serde_json::from_str(raw).unwrap();
        let evt = prog.into_event("job-1");
        assert_eq!(evt.status, JobStatus::Downloading);
        assert_eq!(evt.percent, Some(50.0));
        assert_eq!(evt.speed_bytes_per_sec, Some(250.0));

        // Real line from a fragmented download: float estimate, null eta.
        let frag = r#"{"status": "downloading", "downloaded_bytes": 2048, "fragment_index": 0, "fragment_count": 3, "total_bytes_estimate": 3072.0, "speed": 1024.0, "eta": null}"#;
        let evt = serde_json::from_str::<YtDlpProgress>(frag)
            .expect("fragmented progress line must parse")
            .into_event("job-1");
        assert_eq!(evt.total_bytes, Some(3072));
        assert!((evt.percent.unwrap() - 66.666).abs() < 0.01);
        assert_eq!(evt.speed_bytes_per_sec, Some(1024.0));
        assert_eq!(evt.eta_seconds, Some(1.0));

        let job = JobObject::new().expect("JobObject::new should succeed on Windows");
        drop(job);
    }

    /// Cancel must kill the whole tree (yt-dlp -> ffmpeg), not just the parent.
    /// Here cmd.exe stands in for yt-dlp and its ping.exe child for ffmpeg.
    #[test]
    fn dropping_job_object_kills_child_processes() {
        use std::os::windows::io::AsRawHandle;
        use std::process::Command as StdCommand;

        let children_of = |pid: u32| -> usize {
            let out = StdCommand::new("powershell")
                .args([
                    "-NoProfile",
                    "-Command",
                    &format!("@(Get-CimInstance Win32_Process -Filter 'ParentProcessId={pid}' | Where-Object Name -eq 'PING.EXE').Count"),
                ])
                .output()
                .unwrap();
            String::from_utf8_lossy(&out.stdout).trim().parse().unwrap_or(0)
        };

        let mut parent = StdCommand::new("cmd")
            .args(["/c", "ping -n 30 127.0.0.1 > nul"])
            .spawn()
            .unwrap();
        let job = JobObject::new().unwrap();
        job.assign_process(parent.as_raw_handle()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(800));
        assert_eq!(children_of(parent.id()), 1, "ping child should be running");

        // KILL_ON_JOB_CLOSE exits with code 0, so check timing: unkilled, ping runs ~30s.
        let started = std::time::Instant::now();
        drop(job);
        parent.wait().unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert_eq!(children_of(parent.id()), 0, "child must die with the job");
    }
}
