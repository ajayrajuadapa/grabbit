# Downloads yt-dlp, Deno and FFmpeg into src-tauri/binaries with the Rust target suffix
# that Tauri's externalBin expects. Used by CI and for local builds.
$ErrorActionPreference = "Stop"

$bin = Join-Path $PSScriptRoot "../src-tauri/binaries"
$tmp = Join-Path ([IO.Path]::GetTempPath()) "grabbit-sidecars"
New-Item -ItemType Directory -Force $bin, $tmp | Out-Null

curl.exe -L --fail --retry 3 -o "$bin/yt-dlp-x86_64-pc-windows-msvc.exe" `
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"

curl.exe -L --fail --retry 3 -o "$tmp/deno.zip" `
  "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip"
Expand-Archive -Force "$tmp/deno.zip" "$tmp/deno"
Copy-Item -Force "$tmp/deno/deno.exe" "$bin/deno-x86_64-pc-windows-msvc.exe"

curl.exe -L --fail --retry 3 -o "$tmp/ffmpeg.zip" `
  "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"
Expand-Archive -Force "$tmp/ffmpeg.zip" "$tmp/ffmpeg"
$ffmpeg = Get-ChildItem "$tmp/ffmpeg" -Filter ffmpeg.exe -Recurse | Select-Object -First 1
Copy-Item -Force $ffmpeg.FullName "$bin/ffmpeg-x86_64-pc-windows-msvc.exe"

Get-ChildItem $bin | Format-Table Name, Length
