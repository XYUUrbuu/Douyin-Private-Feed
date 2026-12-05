import { invoke } from "@tauri-apps/api/core";
import { DataPaths, VideoItem } from "../types/video";

const LOCAL_STORAGE_KEY = "douyin_private_feed_videos_v1";

/** 检测当前是否运行在 Tauri 桌面环境中（而非普通浏览器 npm run dev） */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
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
