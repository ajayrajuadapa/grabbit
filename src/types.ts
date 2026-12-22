export type DownloadMode = "video" | "audio";

export type VideoQuality = "best" | "1080" | "720" | "480";

export type CookiesSource =
  | { kind: "none" }
  | { kind: "firefox" }
  | { kind: "file"; path: string };

export interface FormatOption {
  formatId: string;
  ext: string;
  resolution: string;
  fps: number | null;
  filesize: number | null;
  vcodec: string | null;
  acodec: string | null;
  note: string | null;
}

export interface VideoInfo {
  id: string;
  title: string;
  duration: number | null;
  uploader: string | null;
  thumbnail: string | null;
  webpageUrl: string;
  formats: FormatOption[];
}

export interface PlaylistEntry {
  id: string;
  title: string;
  url: string;
  duration: number | null;
  index: number;
}

export interface PlaylistInfo {
  id: string;
  title: string;
  webpageUrl: string;
  entries: PlaylistEntry[];
}

export type JobStatus =
  | "fetching"
  | "queued"
  | "downloading"
  | "merging"
  | "retrying"
  | "completed"
  | "skipped"
  | "cancelled"
  | "error";

export interface DownloadRequest {
  jobId: string;
  url: string;
  mode: DownloadMode;
  quality: VideoQuality;
  formatId: string | null;
  outputDir: string;
  cookies: CookiesSource | null;
  playlistTitle: string | null;
  playlistIndex: number | null;
}

export interface DownloadProgressEvent {
  jobId: string;
  status: JobStatus;
  title: string | null;
  percent: number | null;
  downloadedBytes: number | null;
  totalBytes: number | null;
  speedBytesPerSec: number | null;
  etaSeconds: number | null;
  filename: string | null;
  error: string | null;
}

export interface DownloadLogEvent {
  jobId: string;
  stream: "stdout" | "stderr";
  line: string;
}

export type ThemeMode = "system" | "light" | "dark";

export interface AppSettings {
  outputDir: string;
  cookies: CookiesSource;
  maxConcurrent: number;
  theme: ThemeMode;
}

export interface DownloadJob {
  jobId: string;
  url: string;
  mode: DownloadMode;
  quality: VideoQuality;
  formatId: string | null;
  outputDir: string;
  title: string;
  duration: number | null;
  playlistGroupId: string | null;
  playlistTitle: string | null;
  playlistIndex: number | null;
  status: JobStatus;
  percent: number | null;
  downloadedBytes: number | null;
  totalBytes: number | null;
  speedBytesPerSec: number | null;
  etaSeconds: number | null;
  filename: string | null;
  error: string | null;
}

export interface PlaylistGroup {
  groupId: string;
  title: string;
  url: string;
  mode: DownloadMode;
  quality: VideoQuality;
  outputDir: string;
}
