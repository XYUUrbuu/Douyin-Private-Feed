import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import {
  CategoryItem,
  CoverBatchResult,
  CoverProgressEvent,
  CoverTask,
  DataPaths,
  ExtractResult,
  VideoItem,
} from "../types/video";

const LOCAL_STORAGE_KEY = "douyin_private_feed_videos_v1";
const LOCAL_CATEGORIES_KEY = "douyin_private_feed_categories_v1";

/** 检测当前是否运行在 Tauri 桌面环境中（而非普通浏览器 npm run dev） */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 将作品的本地封面相对路径（covers/{id}.jpg）解析为 WebView 可直接加载的 asset URL */
export function resolveCoverSrc(
  video: VideoItem,
  dataDir?: string | null
): string | undefined {
  if (video.cover_local && dataDir && isTauriRuntime()) {
    const normalizedRoot = dataDir.replace(/[\\/]+$/, "");
    const normalizedRel = video.cover_local.replace(/^[\\/]+/, "");
    const fullPath = `${normalizedRoot}/${normalizedRel}`.replace(/\\/g, "/");
    return convertFileSrc(fullPath);
  }
  return video.cover_url || undefined;
}

export async function loadVideos(): Promise<VideoItem[]> {
  if (isTauriRuntime()) {
    return await invoke<VideoItem[]>("load_videos");
  }
  const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as VideoItem[];
  } catch {
    return [];
  }
}

export async function saveVideos(videos: VideoItem[]): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("save_videos", { videos });
    return;
  }
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(videos));
}

export async function loadCategories(): Promise<CategoryItem[]> {
  if (isTauriRuntime()) {
    return await invoke<CategoryItem[]>("load_categories");
  }
  const raw = localStorage.getItem(LOCAL_CATEGORIES_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as CategoryItem[];
  } catch {
    return [];
  }
}

export async function saveCategories(
  categories: CategoryItem[]
): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("save_categories", { categories });
    return;
  }
  localStorage.setItem(LOCAL_CATEGORIES_KEY, JSON.stringify(categories));
}

export async function getDataPaths(): Promise<DataPaths | null> {
  if (!isTauriRuntime()) return null;
  return await invoke<DataPaths>("get_data_paths");
}

export async function openDouyinLoginWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("open_douyin_login_window");
    return;
  }
  window.open("https://www.douyin.com/", "_blank", "noopener,noreferrer");
}

export async function openDouyinPrivatePage(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("open_douyin_private_page");
    return;
  }
  window.open(
    "https://www.douyin.com/user/self?showTab=private",
    "_blank",
    "noopener,noreferrer"
  );
}

export async function extractVideosFromLoginWindow(): Promise<ExtractResult> {
  if (!isTauriRuntime()) {
    throw new Error("页面自动提取仅在 Tauri 桌面应用中可用");
  }
  return await invoke<ExtractResult>("extract_videos_from_login_window");
}

export async function downloadCover(
  awemeId: string,
  coverUrl: string
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("本地封面缓存仅在 Tauri 桌面应用中可用");
  }
  return await invoke<string>("download_cover", { awemeId, coverUrl });
}

export async function downloadCoversBatch(
  items: CoverTask[]
): Promise<CoverBatchResult> {
  if (!isTauriRuntime()) {
    return { downloaded: [], failed: [], skipped: 0 };
  }
  return await invoke<CoverBatchResult>("download_covers_batch", { items });
}

export async function listenCoverProgress(
  handler: (event: CoverProgressEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return await listen<CoverProgressEvent>("cover-download-progress", (e) => {
    handler(e.payload);
  });
}

export async function openVideoWindow(
  awemeId: string,
  title: string
): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("open_video_window", { awemeId, title });
    return;
  }
  window.open(
    `https://www.douyin.com/video/${awemeId}`,
    "_blank",
    "noopener,noreferrer"
  );
}

export interface FeedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FeedPlayerEvent {
  action: "next" | "prev" | "escape" | "ended" | "playing" | "paused" | "muted" | "unmuted" | "ready" | string;
}

export async function mountFeedPlayer(
  awemeId: string,
  bounds: FeedBounds,
  loopSingle: boolean,
  muted: boolean
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("mount_feed_player", {
    awemeId,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    loopSingle,
    muted,
  });
}

export async function updateFeedPlayerBounds(bounds: FeedBounds): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("update_feed_player_bounds", {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  });
}

export async function hideFeedPlayer(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_feed_player");
}

export async function setFeedPlayerOptions(
  loopSingle: boolean,
  muted: boolean
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_feed_player_options", { loopSingle, muted });
}

export async function toggleFeedPlayerPlay(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_feed_player_play");
}

export async function reloadFeedPlayer(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reload_feed_player");
}

export async function listenFeedPlayerEvent(
  handler: (event: FeedPlayerEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return await listen<FeedPlayerEvent>("feed-player-event", (e) => {
    handler(e.payload);
  });
}

export interface ResolvedMedia {
  aweme_id: string;
  media_type: "video" | "images" | string;
  stream_url?: string | null;
  image_urls: string[];
  audio_url?: string | null;
  width: number;
  height: number;
  duration_ms: number;
  title: string;
  cover_url?: string | null;
}

export async function resolveVideoMedia(
  awemeId: string,
  forceRefresh = false
): Promise<ResolvedMedia> {
  if (!isTauriRuntime()) {
    throw new Error("原生视频流解析仅在桌面客户端中可用");
  }
  return await invoke<ResolvedMedia>("resolve_video_media", {
    awemeId,
    forceRefresh,
  });
}

export async function prefetchVideoMedia(awemeId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("prefetch_video_media", { awemeId });
}

export type WindowMode = "gallery" | "feed" | "theater";

export async function setWindowMode(
  mode: WindowMode,
  videoSize?: { width: number; height: number } | null
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_window_mode", {
    mode,
    videoWidth: videoSize?.width ?? null,
    videoHeight: videoSize?.height ?? null,
  });
}
