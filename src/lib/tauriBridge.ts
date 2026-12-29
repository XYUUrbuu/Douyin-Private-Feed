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
const LOCAL_APP_STATE_KEY = "douyin_private_feed_app_state_v1";

export interface AppStateData {
  initialized: boolean;
  deleted_ids: string[];
}

interface AndroidBridgeApi {
  invoke: (requestId: string, command: string, argsJson: string) => void;
}

declare global {
  interface Window {
    __DPF_ANDROID__?: AndroidBridgeApi;
    __DPF_ANDROID_RESOLVE__?: (
      requestId: string,
      ok: boolean,
      payloadJson: string
    ) => void;
    __DPF_ANDROID_EMIT__?: (eventName: string, payloadJson: string) => void;
    __DPF_HANDLE_BACK__?: () => "handled" | "exit";
    __DPF_PAUSE_MEDIA__?: () => void;
  }
}

/** 是否运行在 Windows/桌面 Tauri 环境中 */
export function isTauriDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 是否运行在 Android 原生客户端壳中 */
export function isAndroidApp(): boolean {
  return typeof window !== "undefined" && typeof window.__DPF_ANDROID__?.invoke === "function";
}

/** 是否运行在任意原生客户端中（Tauri 桌面端或 Android 手机端） */
export function isTauriRuntime(): boolean {
  return isTauriDesktop() || isAndroidApp();
}

// ---------- Android 异步 RPC & 事件分发层 ----------
let androidReqSeq = 0;
const androidPending = new Map<
  string,
  { resolve: (v: unknown) => void; reject: (err: Error) => void }
>();
const androidEventListeners = new Map<string, Set<(payload: unknown) => void>>();

function ensureAndroidHooksInstalled() {
  if (typeof window === "undefined") return;
  if (!window.__DPF_ANDROID_RESOLVE__) {
    window.__DPF_ANDROID_RESOLVE__ = (
      requestId: string,
      ok: boolean,
      payloadJson: string
    ) => {
      const pending = androidPending.get(requestId);
      if (!pending) return;
      androidPending.delete(requestId);
      if (!ok) {
        let msg = payloadJson || "Android 原生调用失败";
        try {
          const parsed = JSON.parse(payloadJson);
          if (typeof parsed === "string") msg = parsed;
        } catch {
          // 保留纯文本错误
        }
        pending.reject(new Error(msg));
        return;
      }
      if (!payloadJson || payloadJson === "null" || payloadJson === "undefined") {
        pending.resolve(undefined);
        return;
      }
      try {
        pending.resolve(JSON.parse(payloadJson));
      } catch {
        pending.resolve(payloadJson);
      }
    };
  }

  if (!window.__DPF_ANDROID_EMIT__) {
    window.__DPF_ANDROID_EMIT__ = (eventName: string, payloadJson: string) => {
      const listeners = androidEventListeners.get(eventName);
      if (!listeners || listeners.size === 0) return;
      let parsed: unknown = payloadJson;
      try {
        parsed = JSON.parse(payloadJson);
      } catch {
        // 保留原始文本
      }
      for (const fn of Array.from(listeners)) {
        try {
          fn(parsed);
        } catch (err) {
          console.error(`Android event listener error [${eventName}]:`, err);
        }
      }
    };
  }
}

function invokeAndroid<T>(
  command: string,
  args: Record<string, unknown> = {},
  timeoutMs = 30000
): Promise<T> {
  ensureAndroidHooksInstalled();
  const bridge = window.__DPF_ANDROID__;
  if (!bridge) {
    return Promise.reject(new Error("Android 原生桥未就绪"));
  }
  const requestId = `a_${++androidReqSeq}_${Date.now()}`;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (androidPending.delete(requestId)) {
        reject(new Error(`操作超时：${command}`));
      }
    }, timeoutMs);

    androidPending.set(requestId, {
      resolve: (val) => {
        window.clearTimeout(timer);
        resolve(val as T);
      },
      reject: (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    });

    try {
      bridge.invoke(requestId, command, JSON.stringify(args));
    } catch (err) {
      window.clearTimeout(timer);
      androidPending.delete(requestId);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function subscribeAndroidEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): () => void {
  ensureAndroidHooksInstalled();
  let set = androidEventListeners.get(eventName);
  if (!set) {
    set = new Set();
    androidEventListeners.set(eventName, set);
  }
  const wrapped = (payload: unknown) => handler(payload as T);
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
  };
}

function resolveLocalCoverFile(
  relPath: string | undefined,
  dataDir?: string | null
): string | undefined {
  if (!relPath || !dataDir) return undefined;
  const normalizedRoot = dataDir.replace(/[\\/]+$/, "");
  const normalizedRel = relPath.replace(/^[\\/]+/, "");
  if (isAndroidApp() && /^https?:\/\//i.test(normalizedRoot)) {
    return `${normalizedRoot}/${normalizedRel}`;
  }
  if (isTauriDesktop()) {
    const fullPath = `${normalizedRoot}/${normalizedRel}`.replace(/\\/g, "/");
    return convertFileSrc(fullPath);
  }
  return undefined;
}

/** 将作品的本地封面相对路径解析为 WebView 可直接加载的 URL（支持竖截默认封面与横屏原图封面） */
export function resolveCoverSrc(
  video: VideoItem,
  dataDir?: string | null,
  variant: "vertical" | "wide" = "vertical"
): string | undefined {
  if (variant === "wide") {
    return (
      resolveLocalCoverFile(video.cover_wide_local, dataDir) ||
      video.cover_wide_url ||
      resolveLocalCoverFile(video.cover_local, dataDir) ||
      video.cover_url ||
      undefined
    );
  }
  return (
    resolveLocalCoverFile(video.cover_local, dataDir) ||
    video.cover_url ||
    resolveLocalCoverFile(video.cover_wide_local, dataDir) ||
    video.cover_wide_url ||
    undefined
  );
}

export async function loadVideos(): Promise<VideoItem[]> {
  if (isTauriDesktop()) {
    return await invoke<VideoItem[]>("load_videos");
  }
  if (isAndroidApp()) {
    return await invokeAndroid<VideoItem[]>("load_videos");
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
  if (isTauriDesktop()) {
    await invoke("save_videos", { videos });
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("save_videos", { videos });
    return;
  }
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(videos));
}

export async function loadCategories(): Promise<CategoryItem[]> {
  if (isTauriDesktop()) {
    return await invoke<CategoryItem[]>("load_categories");
  }
  if (isAndroidApp()) {
    return await invokeAndroid<CategoryItem[]>("load_categories");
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
  if (isTauriDesktop()) {
    await invoke("save_categories", { categories });
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("save_categories", { categories });
    return;
  }
  localStorage.setItem(LOCAL_CATEGORIES_KEY, JSON.stringify(categories));
}

export async function loadAppState(): Promise<AppStateData> {
  if (isTauriDesktop()) {
    return await invoke<AppStateData>("load_app_state");
  }
  if (isAndroidApp()) {
    return await invokeAndroid<AppStateData>("load_app_state");
  }
  const raw = localStorage.getItem(LOCAL_APP_STATE_KEY);
  const hasVideos = localStorage.getItem(LOCAL_STORAGE_KEY) !== null;
  if (!raw) {
    return { initialized: hasVideos, deleted_ids: [] };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AppStateData>;
    return {
      initialized: Boolean(parsed.initialized) || hasVideos,
      deleted_ids: Array.isArray(parsed.deleted_ids) ? parsed.deleted_ids : [],
    };
  } catch {
    return { initialized: hasVideos, deleted_ids: [] };
  }
}

export async function saveAppState(state: AppStateData): Promise<void> {
  if (isTauriDesktop()) {
    await invoke("save_app_state", { state });
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("save_app_state", { state });
    return;
  }
  localStorage.setItem(LOCAL_APP_STATE_KEY, JSON.stringify(state));
}

export async function getDataPaths(): Promise<DataPaths | null> {
  if (isTauriDesktop()) {
    return await invoke<DataPaths>("get_data_paths");
  }
  if (isAndroidApp()) {
    return await invokeAndroid<DataPaths>("get_data_paths");
  }
  return null;
}

export async function openDouyinLoginWindow(): Promise<void> {
  if (isTauriDesktop()) {
    await invoke("open_douyin_login_window");
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("open_douyin_login_window");
    return;
  }
  window.open("https://www.douyin.com/", "_blank", "noopener,noreferrer");
}

export async function openDouyinPrivatePage(): Promise<void> {
  if (isTauriDesktop()) {
    await invoke("open_douyin_private_page");
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("open_douyin_private_page");
    return;
  }
  window.open(
    "https://www.douyin.com/user/self?showTab=private",
    "_blank",
    "noopener,noreferrer"
  );
}

export async function extractVideosFromLoginWindow(): Promise<ExtractResult> {
  if (isTauriDesktop()) {
    return await invoke<ExtractResult>("extract_videos_from_login_window");
  }
  if (isAndroidApp()) {
    return await invokeAndroid<ExtractResult>(
      "extract_videos_from_login_window",
      {},
      15000
    );
  }
  throw new Error("页面自动提取仅在桌面端或安卓客户端中可用");
}

export interface AccountStatus {
  douyin_logged_in: boolean;
  heybox_logged_in: boolean;
}

export async function getAccountStatus(): Promise<AccountStatus> {
  if (isTauriDesktop()) {
    try {
      return await invoke<AccountStatus>("get_account_status");
    } catch {
      return { douyin_logged_in: false, heybox_logged_in: false };
    }
  }
  if (isAndroidApp()) {
    try {
      return await invokeAndroid<AccountStatus>("get_account_status", {}, 5000);
    } catch {
      return { douyin_logged_in: false, heybox_logged_in: false };
    }
  }
  return { douyin_logged_in: false, heybox_logged_in: false };
}

export async function listenAccountStatusChanged(
  handler: () => void
): Promise<UnlistenFn> {
  if (isTauriDesktop()) {
    return await listen("account-status-changed", () => handler());
  }
  if (isAndroidApp()) {
    return subscribeAndroidEvent<unknown>("account-status-changed", () => handler());
  }
  return () => {};
}

export async function openHeyboxLoginWindow(): Promise<void> {
  if (isTauriDesktop()) {
    await invoke("open_heybox_login_window");
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("open_heybox_login_window");
    return;
  }
  window.open("https://www.xiaoheihe.cn/app/bbs/home", "_blank", "noopener,noreferrer");
}

export async function openHeyboxPrivatePage(
  entry: "creator" | "profile" = "creator"
): Promise<void> {
  if (isTauriDesktop()) {
    await invoke("open_heybox_private_page", { entry });
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("open_heybox_private_page", { entry });
    return;
  }
  const url =
    entry === "profile"
      ? "https://www.xiaoheihe.cn/app/user/profile"
      : "https://www.xiaoheihe.cn/creator";
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function extractHeyboxVideosFromLoginWindow(): Promise<ExtractResult> {
  if (isTauriDesktop()) {
    return await invoke<ExtractResult>("extract_heybox_videos_from_login_window");
  }
  if (isAndroidApp()) {
    return await invokeAndroid<ExtractResult>(
      "extract_heybox_videos_from_login_window",
      {},
      15000
    );
  }
  throw new Error("小黑盒页面自动提取仅在桌面端或安卓客户端中可用");
}

export async function downloadCover(
  awemeId: string,
  coverUrl: string,
  variant: "default" | "wide" = "default"
): Promise<string> {
  if (isTauriDesktop()) {
    return await invoke<string>("download_cover", {
      awemeId,
      coverUrl,
      variant: variant === "wide" ? "wide" : null,
    });
  }
  if (isAndroidApp()) {
    return await invokeAndroid<string>("download_cover", {
      awemeId,
      coverUrl,
      variant,
    });
  }
  throw new Error("本地封面缓存仅在客户端中可用");
}

export async function downloadCoversBatch(
  items: CoverTask[]
): Promise<CoverBatchResult> {
  if (isTauriDesktop()) {
    return await invoke<CoverBatchResult>("download_covers_batch", { items });
  }
  if (isAndroidApp()) {
    return await invokeAndroid<CoverBatchResult>(
      "download_covers_batch",
      { items },
      180000
    );
  }
  return { downloaded: [], failed: [], skipped: 0 };
}

export async function listenCoverProgress(
  handler: (event: CoverProgressEvent) => void
): Promise<UnlistenFn> {
  if (isTauriDesktop()) {
    return await listen<CoverProgressEvent>("cover-download-progress", (e) => {
      handler(e.payload);
    });
  }
  if (isAndroidApp()) {
    return subscribeAndroidEvent<CoverProgressEvent>(
      "cover-download-progress",
      handler
    );
  }
  return () => {};
}

export function listenAndroidExtractResult(
  handler: (result: ExtractResult) => void
): () => void {
  if (!isAndroidApp()) return () => {};
  return subscribeAndroidEvent<ExtractResult>("android-extract-result", handler);
}

export async function openVideoWindow(
  awemeId: string,
  title: string,
  sourceUrl?: string | null
): Promise<void> {
  if (isTauriDesktop()) {
    await invoke("open_video_window", {
      awemeId,
      title,
      sourceUrl: sourceUrl ?? null,
    });
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("open_video_window", {
      awemeId,
      title,
      sourceUrl: sourceUrl ?? null,
    });
    return;
  }
  const fallback = awemeId.startsWith("heybox_")
    ? sourceUrl || `https://www.xiaoheihe.cn/app/bbs/link/${awemeId.slice("heybox_".length)}`
    : `https://www.douyin.com/video/${awemeId}`;
  window.open(fallback, "_blank", "noopener,noreferrer");
}

export interface FeedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FeedPlayerEvent {
  action:
    | "next"
    | "prev"
    | "escape"
    | "ended"
    | "playing"
    | "paused"
    | "muted"
    | "unmuted"
    | "ready"
    | string;
}

export async function mountFeedPlayer(
  awemeId: string,
  bounds: FeedBounds,
  loopSingle: boolean,
  muted: boolean
): Promise<void> {
  if (!isTauriDesktop()) return;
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
  if (!isTauriDesktop()) return;
  await invoke("update_feed_player_bounds", {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  });
}

export async function hideFeedPlayer(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke("hide_feed_player");
}

export async function setFeedPlayerOptions(
  loopSingle: boolean,
  muted: boolean
): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke("set_feed_player_options", { loopSingle, muted });
}

export async function toggleFeedPlayerPlay(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke("toggle_feed_player_play");
}

export async function reloadFeedPlayer(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke("reload_feed_player");
}

export async function listenFeedPlayerEvent(
  handler: (event: FeedPlayerEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) {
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
  stream_format?: "hls" | "mp4" | string | null;
  image_urls: string[];
  audio_url?: string | null;
  width: number;
  height: number;
  duration_ms: number;
  title: string;
  cover_url?: string | null;
  cover_wide_url?: string | null;
}

const RESOLVED_MEDIA_TTL_MS = 20 * 60 * 1000;
const resolvedMediaCache = new Map<string, { data: ResolvedMedia; ts: number }>();

/** 同步读取前端内存中的已解析代理地址，实现上下刷切集首帧零闪烁 */
export function getSyncCachedVideoMedia(awemeId: string): ResolvedMedia | null {
  const hit = resolvedMediaCache.get(awemeId);
  if (!hit) return null;
  if (Date.now() - hit.ts >= RESOLVED_MEDIA_TTL_MS) {
    resolvedMediaCache.delete(awemeId);
    return null;
  }
  return hit.data;
}

function putSyncCachedVideoMedia(awemeId: string, data: ResolvedMedia) {
  resolvedMediaCache.set(awemeId, { data, ts: Date.now() });
  if (resolvedMediaCache.size > 160) {
    const oldestKey = resolvedMediaCache.keys().next().value;
    if (oldestKey) resolvedMediaCache.delete(oldestKey);
  }
}

/** 清理前端内存中的已解析直链缓存 */
export function evictResolvedMediaCache(awemeIds: string[]): void {
  for (const id of awemeIds) {
    if (id) resolvedMediaCache.delete(id);
  }
}

/** 删除单条视频的本地封面缓存，并同步清理前端及原生解析器/流代理缓存 */
export async function deleteVideoCover(awemeId: string): Promise<void> {
  evictResolvedMediaCache([awemeId]);
  if (isTauriDesktop()) {
    await invoke("delete_video_cover", { awemeId });
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("delete_video_cover", { awemeId }, 10000);
  }
}

/** 批量删除视频的本地封面缓存，并同步清理前端及原生解析器/流代理缓存 */
export async function deleteVideosAssets(awemeIds: string[]): Promise<number> {
  const unique = Array.from(new Set(awemeIds.filter(Boolean)));
  if (unique.length === 0) return 0;
  evictResolvedMediaCache(unique);
  if (isTauriDesktop()) {
    return await invoke<number>("delete_videos_assets", { awemeIds: unique });
  }
  if (isAndroidApp()) {
    return await invokeAndroid<number>(
      "delete_videos_assets",
      { awemeIds: unique },
      20000
    );
  }
  return 0;
}

export async function resolveVideoMedia(
  awemeId: string,
  forceRefresh = false
): Promise<ResolvedMedia> {
  if (forceRefresh) {
    resolvedMediaCache.delete(awemeId);
  } else {
    const syncHit = getSyncCachedVideoMedia(awemeId);
    if (syncHit) return syncHit;
  }
  if (isTauriDesktop()) {
    const res = await invoke<ResolvedMedia>("resolve_video_media", {
      awemeId,
      forceRefresh,
    });
    putSyncCachedVideoMedia(awemeId, res);
    return res;
  }
  if (isAndroidApp()) {
    const res = await invokeAndroid<ResolvedMedia>(
      "resolve_video_media",
      { awemeId, forceRefresh },
      25000
    );
    putSyncCachedVideoMedia(awemeId, res);
    return res;
  }
  throw new Error("原生视频流解析仅在桌面端或安卓客户端中可用");
}

export async function prefetchVideoMedia(awemeId: string): Promise<void> {
  if (isTauriDesktop()) {
    await invoke("prefetch_video_media", { awemeId });
    return;
  }
  if (isAndroidApp()) {
    await invokeAndroid<void>("prefetch_video_media", { awemeId }, 5000);
  }
}

/** 批量提交高优先级预取队列（Android 原生同时解析直链并并行缓冲首段 1.5 MB 到内存） */
export async function prefetchVideoBatch(awemeIds: string[]): Promise<void> {
  const unique = Array.from(new Set(awemeIds.filter(Boolean)));
  if (unique.length === 0) return;
  if (isAndroidApp()) {
    await invokeAndroid<void>("prefetch_video_batch", { awemeIds: unique }, 5000).catch(
      () => {}
    );
    return;
  }
  if (isTauriDesktop()) {
    await invoke("prefetch_video_media", { awemeId: unique[0] }).catch(() => {});
  }
}

/** 非阻塞查询 Android 原生已预热完成的代理流信息（不触发网络加载），用于静默挂载下一条 <video> */
export async function getCachedVideoMedia(
  awemeId: string
): Promise<ResolvedMedia | null> {
  const syncHit = getSyncCachedVideoMedia(awemeId);
  if (syncHit) return syncHit;
  if (!isAndroidApp()) return null;
  try {
    const res = await invokeAndroid<ResolvedMedia | null>(
      "get_cached_video_media",
      { awemeId },
      3000
    );
    if (res && res.aweme_id === awemeId) {
      putSyncCachedVideoMedia(awemeId, res);
      return res;
    }
    return null;
  } catch {
    return null;
  }
}

export interface MediaWarmupStatus {
  started: boolean;
  reason?: string | null;
  running: boolean;
  phase: "idle" | "harvest" | "resolving" | "buffering" | "done" | "skipped" | string;
  ready: number;
  target: number;
  resolvedCount: number;
  bufferedCount: number;
  cacheMb: number;
}

/** 启动 Android 视频流与首段内存预热（未登录自动跳过，绝不写视频到本地硬盘） */
export async function startMediaWarmup(
  awemeIds: string[],
  targetCount = 6,
  bgLimit = 14,
  forceRestartHarvest = false
): Promise<MediaWarmupStatus | null> {
  if (!isAndroidApp()) return null;
  try {
    return await invokeAndroid<MediaWarmupStatus>(
      "start_media_warmup",
      { awemeIds, targetCount, bgLimit, forceRestartHarvest },
      8000
    );
  } catch {
    return null;
  }
}

export function listenAndroidWarmupProgress(
  handler: (status: MediaWarmupStatus) => void
): () => void {
  if (!isAndroidApp()) return () => {};
  return subscribeAndroidEvent<MediaWarmupStatus>(
    "android-warmup-progress",
    handler
  );
}

export function listenAndroidBrowserClosed(handler: () => void): () => void {
  if (!isAndroidApp()) return () => {};
  return subscribeAndroidEvent<unknown>("android-browser-closed", () => {
    handler();
  });
}

export type WindowMode = "lock" | "gallery" | "feed" | "theater";

export async function setWindowMode(
  mode: WindowMode,
  videoSize?: { width: number; height: number } | null
): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke("set_window_mode", {
    mode,
    videoWidth: videoSize?.width ?? null,
    videoHeight: videoSize?.height ?? null,
  });
}

export interface PasswordCheckResult {
  ok: boolean;
  unlocked: boolean;
  locked: boolean;
  wrong_count: number;
  max_wrong_allowed: number;
  remaining_tries: number;
}

/** 校验 Windows 桌面端访问密码（由 Rust 后端状态机校验并记录失败次数） */
export async function verifyDesktopPassword(
  passcode: string
): Promise<PasswordCheckResult> {
  if (!isTauriDesktop()) {
    return {
      ok: true,
      unlocked: true,
      locked: false,
      wrong_count: 0,
      max_wrong_allowed: 2,
      remaining_tries: 3,
    };
  }
  return await invoke<PasswordCheckResult>("verify_desktop_password", {
    passcode,
  });
}

/** 退出 Windows 桌面端进程 */
export async function exitDesktopApp(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke("exit_desktop_app").catch(() => {});
}

/** 保持 Android 播放视频时屏幕常亮（桌面端静默忽略） */
export async function setKeepScreenOn(keepOn: boolean): Promise<void> {
  if (!isAndroidApp()) return;
  try {
    await invokeAndroid<void>("set_keep_screen_on", { keepOn }, 5000);
  } catch {
    // 忽略非关键错误
  }
}

export type ScreenOrientationMode = "portrait" | "landscape" | "sensor";

/** 切换 Android 原生横屏/竖屏及沉浸式隐藏系统栏（桌面端静默忽略） */
export async function setScreenOrientation(
  orientation: ScreenOrientationMode
): Promise<void> {
  if (!isAndroidApp()) return;
  try {
    await invokeAndroid<void>(
      "set_screen_orientation",
      { orientation },
      5000
    );
  } catch {
    // 忽略非关键错误
  }
}

/** 触发 Android 轻触震动反馈（如长按进入倍速 / 切换 1.5x·2.0x·3.0x 档位） */
export function triggerHapticTick(): void {
  if (isAndroidApp()) {
    invokeAndroid<void>("haptic_tick", {}, 2000).catch(() => {});
    return;
  }
  try {
    navigator.vibrate?.(12);
  } catch {
    // 忽略不支持震动的设备
  }
}

export function listenAndroidOrientationChange(
  handler: (landscape: boolean) => void
): () => void {
  if (!isAndroidApp()) return () => {};
  return subscribeAndroidEvent<{ landscape?: boolean }>(
    "android-orientation-change",
    (payload) => {
      if (typeof payload?.landscape === "boolean") {
        handler(payload.landscape);
      }
    }
  );
}

/** 跨平台可靠复制文本 */
export async function copyTextReliable(text: string): Promise<boolean> {
  if (isAndroidApp()) {
    try {
      await invokeAndroid<void>("copy_text", { text }, 5000);
      return true;
    } catch {
      return false;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 导出备份 JSON：Android 写入系统下载目录，桌面/浏览器触发本地文件保存 */
export async function exportBackupJson(
  filename: string,
  content: string
): Promise<string> {
  if (isAndroidApp()) {
    return await invokeAndroid<string>(
      "export_backup_json",
      { filename, content },
      15000
    );
  }
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
