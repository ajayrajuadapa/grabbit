# Grabbit

A simple, clean Windows app for downloading YouTube videos and audio. Paste a link, press **Grab**, and you get the file.

Built with [Tauri 2](https://tauri.app), React and Rust. Uses [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org) and [Deno](https://deno.com) under the hood.

## Features

- **One screen.** A link box, a Video/Audio dropdown and a Grab button. Settings slide in from the side.
- **Video as MP4, audio as M4A.** Picks formats that need no re-encoding, so finishing takes seconds.
- **Quality presets:** Highest, 1080p, 720p, 480p, or any exact format under *Advanced*.
- **Playlists and channels.** Paste a playlist or channel link, tick the videos you want, and each one downloads as its own job. Files go into a folder named after the playlist, numbered in order. Grabbing the same playlist again only fetches new videos.
- **Fast.** Runs up to 3 downloads at once (adjustable 1–5) and splits each into 4 parallel pieces, with automatic back-off if YouTube rate-limits.
- **Clean cancel.** Cancelling stops yt-dlp *and* any FFmpeg it started (Windows Job Objects), so nothing is left running.
- **Clipboard detection.** Copied a YouTube link? Grabbit offers it when you switch to the window.
- **Follows Windows light/dark theme**, or pick one yourself.
- **Keeps itself current.** One click updates yt-dlp. The app checks for its own signed updates.
- **Cookies support** for age-restricted or members-only videos (Firefox or a `cookies.txt` file).

## Install

Download the latest installer from [Releases](https://github.com/ajayrajuadapa/grabbit/releases) and run it.

Requires Windows 10 or 11 (x64). WebView2 is already included in Windows 11 and is installed automatically on Windows 10 if missing.

> The installer is not code-signed, so Windows SmartScreen may show a warning. Click **More info → Run anyway**.

## Usage

1. Copy a YouTube link (video, playlist or channel).
2. Paste it into Grabbit (`Ctrl+V` works anywhere in the window).
3. Choose **Video** or **Audio** and a quality, then press **Grab** (or `Enter`).

Files are saved to `Downloads\Grabbit` by default. Change this in **Settings**.

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+V` | Paste a link into the input |
| `Enter` | Grab |
| `Esc` | Close settings, logs or the playlist picker |

### Settings

- **Download folder.**
- **Parallel downloads:** 1–5, default 3. Higher is faster but more likely to get rate-limited.
- **Cookies:** None, Firefox, or a `cookies.txt` file. Chrome and Edge encrypt their cookies on Windows in a way yt-dlp can't read, so use Firefox or export a `cookies.txt`.
- **Update yt-dlp:** run this if downloads start failing. YouTube changes often, and yt-dlp keeps up.
- **Appearance:** System, Light or Dark.

## Troubleshooting

| Problem | Fix |
| :--- | :--- |
| Downloads fail or are very slow | Settings → **Update yt-dlp**. |
| "YouTube requested sign-in" | Set **Cookies** to Firefox (signed in to YouTube) or a `cookies.txt` file. |
| "Rate limited, retrying" | Grabbit retries automatically. Lower **Parallel downloads** if it keeps happening. |
| Need details on an error | *Advanced* → **Show logs** for the raw yt-dlp output. |

## Build from source

### Prerequisites

- [Rust](https://rustup.rs) (stable, `x86_64-pc-windows-msvc`)
- [Bun](https://bun.sh)
- Microsoft C++ Build Tools ("Desktop development with C++")

### Sidecar binaries

The app bundles `yt-dlp`, `ffmpeg` and `deno`. They are too large for Git, so download them into `src-tauri/binaries/`:

```powershell
./scripts/fetch-sidecars.ps1
```

### Run and build

```powershell
bun install
bun tauri dev      # run in development
bun tauri build    # installer in src-tauri/target/release/bundle/
```

Run the Rust tests with `cargo test` inside `src-tauri/`.

## How it works

```text
React UI ──invoke──▶ Rust commands ──spawn──▶ yt-dlp.exe ──▶ ffmpeg.exe (merge)
   ▲                      │                        └───────▶ deno.exe (YouTube JS challenges)
   └── progress events ───┘
```

- **No shell access from the UI.** The frontend can only call a fixed set of typed Rust commands. Rust spawns the tools with argument arrays, never shell strings.
- **URLs are validated** (`http`/`https` only) and passed after `--`, so a pasted "link" can't become a yt-dlp option.
- **Each download runs in a Windows Job Object.** Cancel or app exit kills the whole process tree.
- **Progress** is read as JSON from yt-dlp's `--progress-template`.
- **Tools run from `%LOCALAPPDATA%\com.ajay.grabbit\bin`.** They are copied from the installer on first run, so `yt-dlp -U` can update without touching installed files.

```text
src/                     React + TypeScript UI
  store.ts               queue state (zustand), playlist flow, settings
  components/            UrlBar, QueueList, Settings, LogDrawer
src-tauri/src/
  lib.rs                 Tauri commands and app lifecycle
  downloader.rs          yt-dlp arguments, progress parsing, Job Objects, cancel
  bin_path.rs            sidecar install to app data
  models.rs              types shared with the UI
```

## Builds and releases

Every commit on `main` builds an installer: open the commit's **CI** run in the Actions tab and download it under **Artifacts** (kept 30 days). These builds don't trigger auto-updates.

To publish a release, push a tag starting with `v` (for example `v0.2.0`). The [release workflow](.github/workflows/release.yml) downloads the sidecars, runs the tests, builds the installers, signs the updater bundle and publishes a GitHub Release with `latest.json` for auto-updates.

The workflow needs two repository secrets: `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Bump `version` in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json` before tagging.

## Android (test build)

A basic standalone app lives in [`android/`](android): paste a link, get an MP3 or MP4 in `Download/Grabbit`. Needs Android 10+ on a 64-bit ARM phone.

**Updates** come through [Obtainium](https://github.com/ImranR98/Obtainium): install it, add `https://github.com/ajayrajuadapa/grabbit`, and it offers each new release.

**One-time signing setup.** Create the key, keep it and its password somewhere safe (losing them means reinstalling the app), and never commit it:

```powershell
keytool -genkeypair -v -keystore "$HOME\grabbit.keystore" -alias grabbit -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Grabbit"
```

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\grabbit.keystore")) | gh secret set ANDROID_KEYSTORE_BASE64
```

```powershell
gh secret set ANDROID_KEYSTORE_PASSWORD
```

## Disclaimer

Grabbit is for downloading content you have the right to download, such as your own uploads, Creative Commons videos, or content whose owner permits it. Respect YouTube's Terms of Service and copyright law where you live. This project is not affiliated with YouTube or Google.

## License

[MIT](LICENSE). The bundled tools keep their own licenses: yt-dlp (Unlicense), FFmpeg (GPL build), Deno (MIT).

## Credits

[yt-dlp](https://github.com/yt-dlp/yt-dlp) · [FFmpeg](https://ffmpeg.org) · [Deno](https://deno.com) · [Tauri](https://tauri.app) · [Lucide icons](https://lucide.dev)
