mod bin_path;
mod downloader;
mod models;

use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager, RunEvent, State};

use downloader::AppState;
use models::{DownloadRequest, PlaylistInfo, VideoInfo};

#[tauri::command]
async fn fetch_info(state: State<'_, Arc<AppState>>, url: String) -> Result<VideoInfo, String> {
    downloader::fetch_info(&state.sidecars, &url).await
}

#[tauri::command]
async fn fetch_playlist(
    state: State<'_, Arc<AppState>>,
    url: String,
) -> Result<PlaylistInfo, String> {
    downloader::fetch_playlist(&state.sidecars, &url).await
}

#[tauri::command]
async fn start_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    req: DownloadRequest,
) -> Result<(), String> {
    downloader::start_download(app, Arc::clone(&state), req).await
}

#[tauri::command]
fn cancel_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    job_id: String,
) -> Result<(), String> {
    downloader::cancel_download(&app, &state, &job_id)
}

#[tauri::command]
fn cancel_many(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    job_ids: Vec<String>,
) -> Result<(), String> {
    for job_id in job_ids {
        let _ = downloader::cancel_download(&app, &state, &job_id);
    }
    Ok(())
}

#[tauri::command]
fn set_max_concurrent(state: State<'_, Arc<AppState>>, max: usize) -> Result<(), String> {
    state.limiter.set_max(max);
    Ok(())
}

/// Ids of jobs still running or waiting in the backend. A reload of the window keeps these alive.
#[tauri::command]
fn active_jobs(state: State<'_, Arc<AppState>>) -> Vec<String> {
    state.jobs.lock().map(|j| j.keys().cloned().collect()).unwrap_or_default()
}

#[tauri::command]
fn get_default_output_dir(app: AppHandle) -> Result<String, String> {
    let base: PathBuf = app
        .path()
        .download_dir()
        .map_err(|e| format!("Could not determine Downloads folder: {e}"))?;
    Ok(base.join("Grabbit").to_string_lossy().into_owned())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    downloader::open_path_in_explorer(&path)
}

#[tauri::command]
fn read_clipboard_text() -> Option<String> {
    downloader::read_clipboard_text()
}

#[tauri::command]
async fn get_yt_dlp_version(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    downloader::get_yt_dlp_version(&state.sidecars).await
}

#[tauri::command]
async fn update_yt_dlp(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    downloader::update_yt_dlp(&state.sidecars).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecars = bin_path::ensure_sidecars_installed()
        .expect("Failed to initialize bundled sidecar binaries");

    let shared_state = Arc::new(AppState::new(sidecars));

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(shared_state)
        .invoke_handler(tauri::generate_handler![
            fetch_info,
            fetch_playlist,
            start_download,
            cancel_download,
            cancel_many,
            set_max_concurrent,
            active_jobs,
            get_default_output_dir,
            open_path,
            read_clipboard_text,
            get_yt_dlp_version,
            update_yt_dlp
        ])
        .build(tauri::generate_context!())
        .expect("error while building grabbit application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                state.cancel_all();
            }
        }
    });
}
