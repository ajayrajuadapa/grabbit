use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct SidecarPaths {
    pub data_dir: PathBuf,
    pub bin_dir: PathBuf,
    pub yt_dlp: PathBuf,
    pub deno: PathBuf,
}

const SIDECARS: [&str; 3] = ["yt-dlp", "ffmpeg", "deno"];
const CURRENT_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Resolve `%LOCALAPPDATA%\com.ajay.grabbit\bin` and copy bundled sidecars there on first run.
/// Always executes from the app-data copy so self-updates (`yt-dlp -U`) never touch
/// installer-owned files. On an app version bump, refreshes `ffmpeg` and `deno`
/// while preserving a user-updated `yt-dlp.exe`.
pub fn ensure_sidecars_installed() -> Result<SidecarPaths, String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or_else(|| "LOCALAPPDATA environment variable is not set".to_string())?;

    // Not `%LOCALAPPDATA%\grabbit`: that is the NSIS per-user install dir. This matches
    // Tauri's app_local_data_dir, which the uninstaller's "delete app data" option cleans.
    let data_dir = local_app_data.join("com.ajay.grabbit");
    let target_dir = data_dir.join("bin");
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create {}: {e}", target_dir.display()))?;

    let version_stamp_path = data_dir.join("app-version.txt");
    let stamped_version = fs::read_to_string(&version_stamp_path).ok();
    let version_changed = stamped_version.as_deref().map(str::trim) != Some(CURRENT_APP_VERSION);

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("Failed to resolve current executable path: {e}"))?;
    let exe_dir = current_exe
        .parent()
        .ok_or_else(|| "Executable has no parent directory".to_string())?;

    for name in SIDECARS {
        let dest = target_dir.join(format!("{name}.exe"));
        if !should_copy_sidecar(name, dest.exists(), version_changed) {
            continue;
        }

        let src = locate_bundled_sidecar(exe_dir, name)?;
        fs::copy(&src, &dest).map_err(|e| {
            format!(
                "Failed to copy sidecar {} to {}: {e}",
                src.display(),
                dest.display()
            )
        })?;
    }

    if version_changed {
        let _ = fs::write(&version_stamp_path, CURRENT_APP_VERSION);
    }

    Ok(SidecarPaths {
        data_dir,
        bin_dir: target_dir.clone(),
        yt_dlp: target_dir.join("yt-dlp.exe"),
        deno: target_dir.join("deno.exe"),
    })
}

fn should_copy_sidecar(name: &str, dest_exists: bool, version_changed: bool) -> bool {
    if !dest_exists {
        return true;
    }
    // Preserve self-updated yt-dlp.exe; refresh bundled tools when the app version changes.
    version_changed && name != "yt-dlp"
}

fn locate_bundled_sidecar(exe_dir: &Path, name: &str) -> Result<PathBuf, String> {
    let direct = exe_dir.join(format!("{name}.exe"));
    if direct.exists() {
        return Ok(direct);
    }

    let suffixed = exe_dir.join(format!("{name}-x86_64-pc-windows-msvc.exe"));
    if suffixed.exists() {
        return Ok(suffixed);
    }

    let dev_binaries = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries");
    let dev_suffixed = dev_binaries.join(format!("{name}-x86_64-pc-windows-msvc.exe"));
    if dev_suffixed.exists() {
        return Ok(dev_suffixed);
    }

    Err(format!(
        "Bundled sidecar '{name}.exe' was not found next to {} or in {}",
        exe_dir.display(),
        dev_binaries.display()
    ))
}

#[cfg(test)]
mod tests {
    use super::should_copy_sidecar;

    #[test]
    fn preserves_yt_dlp_across_app_updates_but_refreshes_other_sidecars() {
        assert!(should_copy_sidecar("yt-dlp", false, false));
        assert!(!should_copy_sidecar("yt-dlp", true, false));
        assert!(!should_copy_sidecar("yt-dlp", true, true));

        assert!(!should_copy_sidecar("ffmpeg", true, false));
        assert!(should_copy_sidecar("ffmpeg", true, true));
        assert!(should_copy_sidecar("deno", true, true));
    }
}
