mod media_proxy;
mod scripts;

use media_proxy::MediaProxyState;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{
    webview::{Color, NewWindowResponse},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize,
    State, Url, WebviewBuilder, WebviewUrl, WebviewWindowBuilder,
};
use tokio::sync::Semaphore;

/// 所有共享持久化 `douyin_webview_profile` 的 WebView2 必须使用完全一致的启动参数，
/// 否则 Windows Edge WebView2 会因同目录环境参数不一致报错。
pub(crate) const DOUYIN_WEBVIEW_ARGS: &str = "--autoplay-policy=no-user-gesture-required";

const DOUYIN_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoItem {
    pub aweme_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    pub title: String,
    pub cover_url: Option<String>,
    pub cover_local: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_wide_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_wide_local: Option<String>,
    pub badge: Option<String>,
    pub tags: Vec<String>,
    #[serde(default)]
    pub is_favorite: bool,
    pub view_count: u64,
    pub created_at: String,
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategoryItem {
    pub id: String,
    pub name: String,
    pub color: String,
    pub video_ids: Vec<String>,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AppStateData {
    #[serde(default)]
    pub initialized: bool,
    #[serde(default)]
    pub deleted_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DataPaths {
    pub data_dir: String,
    pub videos_file: String,
    pub covers_dir: String,
    pub webview_profile_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractedVideo {
    pub aweme_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    pub title: String,
    pub cover_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_wide_url: Option<String>,
    pub created_at: Option<String>,
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_private: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_video: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AccountStatus {
    pub douyin_logged_in: bool,
    pub heybox_logged_in: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractResult {
    pub ok: bool,
    pub error: Option<String>,
    pub url: String,
    pub page_title: String,
    pub is_private_page: bool,
    pub dom_count: usize,
    pub captured_count: usize,
    pub items: Vec<ExtractedVideo>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CoverTask {
    pub aweme_id: String,
    pub cover_url: String,
    #[serde(default)]
    pub variant: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CoverDownloaded {
    pub aweme_id: String,
    pub cover_local: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CoverBatchResult {
    pub downloaded: Vec<CoverDownloaded>,
    pub failed: Vec<String>,
    pub skipped: usize,
}

#[derive(Debug, Clone, Serialize)]
struct CoverProgressEvent {
    completed: usize,
    total: usize,
    aweme_id: String,
    ok: bool,
}

#[derive(Debug, Clone, Serialize)]
struct FeedPlayerEvent {
    action: String,
}

#[derive(Debug, Default)]
struct EmbedStateInner {
    current_aweme_id: Option<String>,
    loop_single: bool,
    muted: bool,
    visible: bool,
}

struct EmbedPlayerState(Arc<Mutex<EmbedStateInner>>);

impl Default for EmbedPlayerState {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(EmbedStateInner {
            current_aweme_id: None,
            loop_single: true,
            muted: false,
            visible: false,
        })))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ResolvedMediaRaw {
    aweme_id: String,
    media_type: String,
    video_urls: Vec<String>,
    image_urls: Vec<String>,
    audio_urls: Vec<String>,
    width: u32,
    height: u32,
    duration_ms: u64,
    title: String,
    cover_url: Option<String>,
    #[serde(default)]
    cover_wide_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ResolvedMediaResponse {
    pub aweme_id: String,
    pub media_type: String,
    pub stream_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_format: Option<String>,
    pub image_urls: Vec<String>,
    pub audio_url: Option<String>,
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
    pub title: String,
    pub cover_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_wide_url: Option<String>,
}

struct ResolverState {
    cache: Arc<Mutex<HashMap<String, (ResolvedMediaRaw, Instant)>>>,
    waiters: Arc<Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>>,
    nav_lock: Arc<tokio::sync::Mutex<()>>,
    foreground_waiting: Arc<AtomicUsize>,
    bg_active_id: Arc<Mutex<Option<String>>>,
}

impl Default for ResolverState {
    fn default() -> Self {
        Self {
            cache: Arc::new(Mutex::new(HashMap::new())),
            waiters: Arc::new(Mutex::new(HashMap::new())),
            nav_lock: Arc::new(tokio::sync::Mutex::new(())),
            foreground_waiting: Arc::new(AtomicUsize::new(0)),
            bg_active_id: Arc::new(Mutex::new(None)),
        }
    }
}

impl ResolverState {
    fn evict_cache(&self, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.cache.lock() {
            for id in ids {
                guard.remove(id);
            }
        }
    }
}

struct HeyboxResolverState(ResolverState);

impl Default for HeyboxResolverState {
    fn default() -> Self {
        Self(ResolverState::default())
    }
}

struct ForegroundGuard(Arc<AtomicUsize>);

impl ForegroundGuard {
    fn acquire(counter: &Arc<AtomicUsize>) -> Self {
        counter.fetch_add(1, Ordering::SeqCst);
        Self(Arc::clone(counter))
    }
}

impl Drop for ForegroundGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

const RESOLVER_CACHE_TTL: Duration = Duration::from_secs(25 * 60);

#[derive(Debug, Clone)]
struct SavedGalleryBounds {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
}

#[derive(Debug)]
struct WindowLayoutInner {
    mode: String,
    gallery_bounds: Option<SavedGalleryBounds>,
    feed_size: Option<(u32, u32)>,
}

struct WindowLayoutState(Mutex<WindowLayoutInner>);

const DESKTOP_PASSCODE: &str = "8899";
/// 允许输错 2 次（第 1、2 次输错仍可重试，第 3 次仍错则锁定无法进入并退出）
const MAX_WRONG_ATTEMPTS: u8 = 2;

#[derive(Debug, Clone, Serialize)]
pub struct PasswordCheckResult {
    pub ok: bool,
    pub unlocked: bool,
    pub locked: bool,
    pub wrong_count: u8,
    pub max_wrong_allowed: u8,
    pub remaining_tries: u8,
}

#[derive(Debug, Default)]
struct DesktopLockInner {
    unlocked: bool,
    locked: bool,
    wrong_count: u8,
}

impl DesktopLockInner {
    fn verify(&mut self, passcode: &str) -> PasswordCheckResult {
        if self.unlocked {
            return PasswordCheckResult {
                ok: true,
                unlocked: true,
                locked: false,
                wrong_count: self.wrong_count,
                max_wrong_allowed: MAX_WRONG_ATTEMPTS,
                remaining_tries: (MAX_WRONG_ATTEMPTS + 1).saturating_sub(self.wrong_count),
            };
        }
        if self.locked {
            return PasswordCheckResult {
                ok: false,
                unlocked: false,
                locked: true,
                wrong_count: self.wrong_count,
                max_wrong_allowed: MAX_WRONG_ATTEMPTS,
                remaining_tries: 0,
            };
        }

        if passcode.trim() == DESKTOP_PASSCODE {
            self.unlocked = true;
            return PasswordCheckResult {
                ok: true,
                unlocked: true,
                locked: false,
                wrong_count: self.wrong_count,
                max_wrong_allowed: MAX_WRONG_ATTEMPTS,
                remaining_tries: (MAX_WRONG_ATTEMPTS + 1).saturating_sub(self.wrong_count),
            };
        }

        self.wrong_count = self.wrong_count.saturating_add(1);
        let max_total_tries = MAX_WRONG_ATTEMPTS + 1;
        if self.wrong_count > MAX_WRONG_ATTEMPTS {
            self.locked = true;
            return PasswordCheckResult {
                ok: false,
                unlocked: false,
                locked: true,
                wrong_count: self.wrong_count,
                max_wrong_allowed: MAX_WRONG_ATTEMPTS,
                remaining_tries: 0,
            };
        }

        PasswordCheckResult {
            ok: false,
            unlocked: false,
            locked: false,
            wrong_count: self.wrong_count,
            max_wrong_allowed: MAX_WRONG_ATTEMPTS,
            remaining_tries: max_total_tries.saturating_sub(self.wrong_count),
        }
    }
}

struct DesktopLockState(Mutex<DesktopLockInner>);

impl Default for DesktopLockState {
    fn default() -> Self {
        Self(Mutex::new(DesktopLockInner::default()))
    }
}

impl Default for WindowLayoutState {
    fn default() -> Self {
        Self(Mutex::new(WindowLayoutInner {
            mode: "lock".to_string(),
            gallery_bounds: None,
            feed_size: None,
        }))
    }
}

fn ensure_app_dirs(app: &AppHandle) -> Result<(PathBuf, PathBuf, PathBuf, PathBuf), String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    let covers_dir = data_dir.join("covers");
    let webview_profile_dir = data_dir.join("douyin_webview_profile");
    let videos_file = data_dir.join("videos.json");

    fs::create_dir_all(&covers_dir).map_err(|e| format!("创建封面目录失败: {e}"))?;
    fs::create_dir_all(&webview_profile_dir).map_err(|e| format!("创建登录态目录失败: {e}"))?;

    Ok((data_dir, videos_file, covers_dir, webview_profile_dir))
}

fn ensure_heybox_profile_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let (data_dir, _, _, _) = ensure_app_dirs(app)?;
    let profile_dir = data_dir.join("heybox_webview_profile");
    fs::create_dir_all(&profile_dir).map_err(|e| format!("创建小黑盒登录态目录失败: {e}"))?;
    Ok(profile_dir)
}

fn is_heybox_id(id: &str) -> bool {
    id.starts_with("heybox_")
}

fn strip_heybox_prefix(id: &str) -> &str {
    id.strip_prefix("heybox_").unwrap_or(id)
}

fn sanitize_aweme_id(aweme_id: &str) -> Result<String, String> {
    let trimmed = aweme_id.trim();
    if trimmed.is_empty() || trimmed.len() > 48 {
        return Err(format!("无效的作品 ID: {aweme_id}"));
    }
    if let Some(rest) = trimmed.strip_prefix("heybox_") {
        if rest.is_empty() || rest.len() > 32 || !rest.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(format!("无效的小黑盒作品 ID: {aweme_id}"));
        }
        return Ok(trimmed.to_string());
    }
    if !trimmed.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!("无效的作品 ID: {aweme_id}"));
    }
    Ok(trimmed.to_string())
}

fn build_cover_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(DOUYIN_USER_AGENT)
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

fn atomic_write_bytes(dest: &Path, bytes: &[u8], label: &str) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败({label}): {e}"))?;
    }
    let file_name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let tmp_path = dest.with_file_name(format!("{file_name}.tmp"));
    {
        let mut f = fs::File::create(&tmp_path)
            .map_err(|e| format!("写入临时文件失败({label}): {e}"))?;
        f.write_all(bytes)
            .map_err(|e| format!("写入临时内容失败({label}): {e}"))?;
        let _ = f.sync_all();
    }
    fs::rename(&tmp_path, dest).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("保存 {label} 失败: {e}")
    })?;
    Ok(())
}

async fn download_single_cover(
    client: &reqwest::Client,
    covers_dir: &Path,
    aweme_id: &str,
    cover_url: &str,
    is_wide: bool,
) -> Result<(String, bool), String> {
    let clean_id = sanitize_aweme_id(aweme_id)?;
    let filename = if is_wide {
        format!("{clean_id}_wide.jpg")
    } else {
        format!("{clean_id}.jpg")
    };
    let rel_path = format!("covers/{filename}");
    let dest = covers_dir.join(&filename);

    // 已缓存且文件有效则跳过
    if let Ok(meta) = fs::metadata(&dest) {
        if meta.len() > 512 {
            return Ok((rel_path, true));
        }
    }

    let trimmed_url = cover_url.trim();
    if !trimmed_url.starts_with("http://") && !trimmed_url.starts_with("https://") {
        return Err("封面地址不是有效的 HTTP(S) 链接".to_string());
    }

    let referer = if is_heybox_id(&clean_id)
        || trimmed_url.contains("xiaoheihe.cn")
        || trimmed_url.contains("max-c.com")
        || trimmed_url.contains("heybox")
    {
        "https://www.xiaoheihe.cn/"
    } else {
        "https://www.douyin.com/"
    };

    let resp = client
        .get(trimmed_url)
        .header("Referer", referer)
        .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
        .send()
        .await
        .map_err(|e| format!("请求封面失败: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("封面下载返回 HTTP {}", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取封面字节失败: {e}"))?;
    if bytes.len() < 256 {
        return Err("封面文件内容异常偏小".to_string());
    }

    atomic_write_bytes(&dest, &bytes, "封面文件")?;

    Ok((rel_path, false))
}

#[tauri::command]
fn get_data_paths(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<DataPaths, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (data_dir, videos_file, covers_dir, webview_profile_dir) = ensure_app_dirs(&app)?;
    Ok(DataPaths {
        data_dir: data_dir.to_string_lossy().to_string(),
        videos_file: videos_file.to_string_lossy().to_string(),
        covers_dir: covers_dir.to_string_lossy().to_string(),
        webview_profile_dir: webview_profile_dir.to_string_lossy().to_string(),
    })
}

fn ensure_desktop_unlocked(lock_state: &State<'_, DesktopLockState>) -> Result<(), String> {
    let unlocked = lock_state
        .0
        .lock()
        .map(|g| g.unlocked)
        .unwrap_or(false);
    if !unlocked {
        return Err("应用尚未解锁".to_string());
    }
    Ok(())
}

#[tauri::command]
fn load_videos(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<Vec<VideoItem>, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (_, videos_file, covers_dir, _) = ensure_app_dirs(&app)?;
    if !videos_file.exists() {
        return Ok(Vec::new());
    }
    let content =
        fs::read_to_string(&videos_file).map_err(|e| format!("读取 videos.json 失败: {e}"))?;
    let mut videos: Vec<VideoItem> =
        serde_json::from_str(&content).map_err(|e| format!("解析 videos.json 失败: {e}"))?;

    // 自动校验本地封面（竖截默认封面 + 横屏原图封面）是否存在，避免手动清理缓存后出现失效路径
    for v in &mut videos {
        if let Some(local) = &v.cover_local {
            let p = covers_dir
                .parent()
                .map(|root| root.join(local))
                .unwrap_or_else(|| PathBuf::from(local));
            if !p.exists() {
                v.cover_local = None;
            }
        } else if let Ok(clean_id) = sanitize_aweme_id(&v.aweme_id) {
            let candidate = covers_dir.join(format!("{clean_id}.jpg"));
            if candidate.exists() {
                v.cover_local = Some(format!("covers/{clean_id}.jpg"));
            }
        }

        if let Some(local_wide) = &v.cover_wide_local {
            let p = covers_dir
                .parent()
                .map(|root| root.join(local_wide))
                .unwrap_or_else(|| PathBuf::from(local_wide));
            if !p.exists() {
                v.cover_wide_local = None;
            }
        } else if let Ok(clean_id) = sanitize_aweme_id(&v.aweme_id) {
            let candidate_wide = covers_dir.join(format!("{clean_id}_wide.jpg"));
            if candidate_wide.exists() {
                v.cover_wide_local = Some(format!("covers/{clean_id}_wide.jpg"));
            }
        }
    }

    Ok(videos)
}

#[tauri::command]
fn save_videos(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    videos: Vec<VideoItem>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (_, videos_file, _, _) = ensure_app_dirs(&app)?;
    let content =
        serde_json::to_string_pretty(&videos).map_err(|e| format!("序列化视频列表失败: {e}"))?;
    atomic_write_bytes(&videos_file, content.as_bytes(), "videos.json")?;
    Ok(())
}

#[tauri::command]
fn load_categories(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<Vec<CategoryItem>, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (data_dir, _, _, _) = ensure_app_dirs(&app)?;
    let categories_file = data_dir.join("categories.json");
    if !categories_file.exists() {
        return Ok(Vec::new());
    }
    let content = fs::read_to_string(&categories_file)
        .map_err(|e| format!("读取 categories.json 失败: {e}"))?;
    let categories: Vec<CategoryItem> = serde_json::from_str(&content)
        .map_err(|e| format!("解析 categories.json 失败: {e}"))?;
    Ok(categories)
}

#[tauri::command]
fn save_categories(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    mut categories: Vec<CategoryItem>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    // 严格保证最多两级分类：清理空字符串 parent_id，并拒绝任何挂在二级分类或不存在父级下的三级节点
    for cat in &mut categories {
        if let Some(pid) = &cat.parent_id {
            if pid.trim().is_empty() || pid == &cat.id {
                cat.parent_id = None;
            }
        }
    }
    let root_ids: std::collections::HashSet<String> = categories
        .iter()
        .filter(|c| c.parent_id.is_none())
        .map(|c| c.id.clone())
        .collect();
    for cat in &mut categories {
        if let Some(pid) = &cat.parent_id {
            if !root_ids.contains(pid) {
                return Err("最多支持两级分类，不能在二级分类下继续新建子分类".to_string());
            }
        }
    }

    let (data_dir, _, _, _) = ensure_app_dirs(&app)?;
    let categories_file = data_dir.join("categories.json");
    let content = serde_json::to_string_pretty(&categories)
        .map_err(|e| format!("序列化分类列表失败: {e}"))?;
    atomic_write_bytes(&categories_file, content.as_bytes(), "categories.json")?;
    Ok(())
}

#[tauri::command]
fn load_app_state(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<AppStateData, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (data_dir, videos_file, _, _) = ensure_app_dirs(&app)?;
    let state_file = data_dir.join("app_state.json");
    if !state_file.exists() {
        return Ok(AppStateData {
            initialized: videos_file.exists(),
            deleted_ids: Vec::new(),
        });
    }
    let content = fs::read_to_string(&state_file)
        .map_err(|e| format!("读取 app_state.json 失败: {e}"))?;
    let mut state: AppStateData = serde_json::from_str(&content).unwrap_or_default();
    if videos_file.exists() {
        state.initialized = true;
    }
    state.deleted_ids = state
        .deleted_ids
        .into_iter()
        .filter_map(|id| sanitize_aweme_id(&id).ok())
        .collect();
    Ok(state)
}

#[tauri::command]
fn save_app_state(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    mut state: AppStateData,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let mut seen = std::collections::HashSet::new();
    state.deleted_ids = state
        .deleted_ids
        .into_iter()
        .filter_map(|id| sanitize_aweme_id(&id).ok())
        .filter(|id| seen.insert(id.clone()))
        .collect();
    let (data_dir, _, _, _) = ensure_app_dirs(&app)?;
    let state_file = data_dir.join("app_state.json");
    let content = serde_json::to_string_pretty(&state)
        .map_err(|e| format!("序列化应用状态失败: {e}"))?;
    atomic_write_bytes(&state_file, content.as_bytes(), "app_state.json")?;
    Ok(())
}

async fn ensure_douyin_login_window(app: &AppHandle, target_url: &str, force_navigate: bool) -> Result<(), String> {
    let url = Url::parse(target_url).map_err(|e| e.to_string())?;

    if let Some(existing) = app.get_webview_window("douyin-login") {
        if force_navigate {
            let _ = existing.navigate(url);
        }
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let (_, _, _, profile_dir) = ensure_app_dirs(app)?;

    WebviewWindowBuilder::new(app, "douyin-login", WebviewUrl::External(url))
        .title("登录抖音 / 私密作品页（登录态将持久保留）")
        .inner_size(1160.0, 780.0)
        .user_agent(DOUYIN_USER_AGENT)
        .data_directory(profile_dir)
        .additional_browser_args(DOUYIN_WEBVIEW_ARGS)
        .initialization_script(scripts::DOUYIN_SYNC_INIT_SCRIPT)
        .build()
        .map_err(|e| format!("打开抖音窗口失败: {e}"))?;

    Ok(())
}

/// 打开带有持久化 Edge WebView2 用户数据目录的抖音登录窗口
/// 注意：Windows 下在 Tauri 命令中创建 WebviewWindow 必须使用 async fn，否则会与 WebView2 COM/STA 主线程死锁导致白屏。
#[tauri::command]
async fn open_douyin_login_window(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    ensure_douyin_login_window(&app, "https://www.douyin.com/", false).await
}

/// 打开（或直接导航到）抖音「我的 -> 作品 -> 私密作品」页面，并自动尝试切到「私密作品」子标签
#[tauri::command]
async fn open_douyin_private_page(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    if let Some(existing) = app.get_webview_window("douyin-login") {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        let current_url = existing.url().map(|u| u.to_string()).unwrap_or_default();
        if current_url.contains("douyin.com/user/self") {
            let _ = existing.eval("window.__DPF_CLICK_PRIVATE_PILL__ && window.__DPF_CLICK_PRIVATE_PILL__();");
            return Ok(());
        }
    }
    ensure_douyin_login_window(
        &app,
        "https://www.douyin.com/user/self?showTab=post&dpf_auto_private=1",
        true,
    )
    .await
}

/// 从已打开的抖音内置窗口提取当前页面已加载的作品列表（DOM + React Fiber + 被动滚动缓存）
#[tauri::command]
async fn extract_videos_from_login_window(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<ExtractResult, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let login_webview = app
        .get_webview("douyin-login")
        .ok_or_else(|| "请先点击「打开抖音私密页」并在窗口中打开你的私密作品列表".to_string())?;

    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx_holder = std::sync::Mutex::new(Some(tx));

    login_webview
        .eval_with_callback(scripts::DOUYIN_EXTRACT_SCRIPT, move |raw| {
            if let Ok(mut guard) = tx_holder.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(raw);
                }
            }
        })
        .map_err(|e| format!("执行页面提取脚本失败: {e}"))?;

    let raw = tokio::time::timeout(Duration::from_secs(10), rx)
        .await
        .map_err(|_| "提取超时，请确认抖音页面已加载完成后重试".to_string())?
        .map_err(|_| "页面提取通道已关闭".to_string())?;

    // WebView2 ExecuteScript 对字符串返回值会做一层 JSON 转义，兼容字符串与对象两种形态
    let parsed_value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("解析页面返回数据失败: {e}"))?;

    let result: ExtractResult = match parsed_value {
        serde_json::Value::String(inner) => serde_json::from_str(&inner)
            .map_err(|e| format!("解析提取结果 JSON 失败: {e}"))?,
        other => serde_json::from_value(other)
            .map_err(|e| format!("解析提取结果对象失败: {e}"))?,
    };

    if !result.ok {
        return Err(result
            .error
            .unwrap_or_else(|| "页面提取脚本返回未知错误".to_string()));
    }

    Ok(result)
}

async fn ensure_heybox_login_window(
    app: &AppHandle,
    target_url: &str,
    force_navigate: bool,
) -> Result<(), String> {
    let url = Url::parse(target_url).map_err(|e| e.to_string())?;

    if let Some(existing) = app.get_webview_window("heybox-login") {
        if force_navigate {
            let _ = existing.navigate(url);
        }
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let profile_dir = ensure_heybox_profile_dir(app)?;

    WebviewWindowBuilder::new(app, "heybox-login", WebviewUrl::External(url))
        .title("登录小黑盒（登录成功后可直接关闭此窗口）")
        .inner_size(1180.0, 800.0)
        .user_agent(DOUYIN_USER_AGENT)
        .data_directory(profile_dir)
        .additional_browser_args(DOUYIN_WEBVIEW_ARGS)
        .initialization_script(scripts::HEYBOX_SYNC_INIT_SCRIPT)
        .build()
        .map_err(|e| format!("打开小黑盒窗口失败: {e}"))?;

    Ok(())
}

/// 打开带有独立持久化 WebView2 目录的小黑盒登录窗口（直达网页社区页，避免官网首页下载二维码误导）
#[tauri::command]
async fn open_heybox_login_window(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    ensure_heybox_login_window(&app, "https://www.xiaoheihe.cn/app/bbs/home", false).await
}

/// 打开小黑盒个人主页或创作者中心页面，便于查看并同步「仅自己可见」视频
#[tauri::command]
async fn open_heybox_private_page(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    entry: Option<String>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let target = match entry.as_deref() {
        Some("profile") => "https://www.xiaoheihe.cn/app/user/profile",
        _ => "https://www.xiaoheihe.cn/creator",
    };
    ensure_heybox_login_window(&app, target, true).await
}

/// 从已打开的小黑盒内置窗口提取当前页面已加载的作品列表（API 被动缓存 + DOM）
#[tauri::command]
async fn extract_heybox_videos_from_login_window(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<ExtractResult, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let login_webview = app
        .get_webview("heybox-login")
        .ok_or_else(|| "请先点击「打开小黑盒页面」并在窗口中登录查看你的内容列表".to_string())?;

    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx_holder = std::sync::Mutex::new(Some(tx));

    login_webview
        .eval_with_callback(scripts::HEYBOX_EXTRACT_SCRIPT, move |raw| {
            if let Ok(mut guard) = tx_holder.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(raw);
                }
            }
        })
        .map_err(|e| format!("执行小黑盒提取脚本失败: {e}"))?;

    let raw = tokio::time::timeout(Duration::from_secs(10), rx)
        .await
        .map_err(|_| "提取超时，请确认小黑盒页面已加载完成后重试".to_string())?
        .map_err(|_| "页面提取通道已关闭".to_string())?;

    let parsed_value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("解析小黑盒返回数据失败: {e}"))?;

    let result: ExtractResult = match parsed_value {
        serde_json::Value::String(inner) => serde_json::from_str(&inner)
            .map_err(|e| format!("解析小黑盒提取结果 JSON 失败: {e}"))?,
        other => serde_json::from_value(other)
            .map_err(|e| format!("解析小黑盒提取结果对象失败: {e}"))?,
    };

    if !result.ok {
        return Err(result
            .error
            .unwrap_or_else(|| "小黑盒页面提取脚本返回未知错误".to_string()));
    }

    Ok(result)
}

fn has_profile_cookies(profile_dir: &Path) -> bool {
    let candidates = [
        profile_dir.join("EBWebView").join("Default").join("Network").join("Cookies"),
        profile_dir.join("EBWebView").join("Default").join("Cookies"),
    ];
    candidates.iter().any(|p| {
        fs::metadata(p).map(|m| m.len() > 2048).unwrap_or(false)
    })
}

/// 返回抖音 / 小黑盒当前持久化登录状态。
/// 重要：必须使用 `async fn` 并在后台线程带超时查询 WebView2 Cookie，
/// 否则 Windows 下在同步命令（UI STA 主线程）中调用 `cookies_for_url` 会导致全窗口消息循环死锁（无法登录、窗口关不掉）。
#[tauri::command]
async fn get_account_status(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<AccountStatus, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (data_dir, _, _, douyin_profile) = ensure_app_dirs(&app)?;
    let heybox_profile = data_dir.join("heybox_webview_profile");

    let app_clone = app.clone();
    let cookie_probe = tokio::time::timeout(
        Duration::from_millis(1500),
        tokio::task::spawn_blocking(move || {
            (
                collect_douyin_cookie_header(&app_clone),
                collect_heybox_cookie_header(&app_clone),
            )
        }),
    )
    .await
    .ok()
    .and_then(|res| res.ok());

    let (douyin_cookie, heybox_cookie) = cookie_probe.unwrap_or((None, None));

    let douyin_logged_in = match douyin_cookie {
        Some(ref raw) => {
            raw.contains("sessionid=")
                || raw.contains("sessionid_ss=")
                || raw.contains("sid_tt=")
                || raw.contains("uid_tt=")
                || raw.contains("passport_auth_status=")
        }
        None => has_profile_cookies(&douyin_profile),
    };

    let heybox_logged_in = match heybox_cookie {
        Some(ref raw) => {
            raw.contains("x_xhh_tokenid=")
                || raw.contains("user_pkey=")
                || raw.contains("pkey=")
                || raw.contains("heybox_id=")
                || raw.contains("session")
        }
        None => has_profile_cookies(&heybox_profile),
    };

    Ok(AccountStatus {
        douyin_logged_in,
        heybox_logged_in,
    })
}

/// 下载单条作品封面到本地 covers/{aweme_id}[_wide].jpg（不下载视频本体）
#[tauri::command]
async fn download_cover(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    aweme_id: String,
    cover_url: String,
    variant: Option<String>,
) -> Result<String, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (_, _, covers_dir, _) = ensure_app_dirs(&app)?;
    let client = build_cover_http_client()?;
    let is_wide = variant.as_deref() == Some("wide");
    let (rel_path, _) =
        download_single_cover(&client, &covers_dir, &aweme_id, &cover_url, is_wide).await?;
    Ok(rel_path)
}

/// 批量缓存封面到本地 covers/ 目录，控制并发为 4 并实时向前端推送进度事件
#[tauri::command]
async fn download_covers_batch(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    items: Vec<CoverTask>,
) -> Result<CoverBatchResult, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (_, _, covers_dir, _) = ensure_app_dirs(&app)?;
    let total = items.len();
    if total == 0 {
        return Ok(CoverBatchResult {
            downloaded: Vec::new(),
            failed: Vec::new(),
            skipped: 0,
        });
    }

    let client = Arc::new(build_cover_http_client()?);
    let semaphore = Arc::new(Semaphore::new(4));
    let covers_dir = Arc::new(covers_dir);
    let completed_counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));

    let mut handles = Vec::with_capacity(total);
    for task in items {
        let client = Arc::clone(&client);
        let sem = Arc::clone(&semaphore);
        let covers_dir = Arc::clone(&covers_dir);
        let app_clone = app.clone();
        let counter = Arc::clone(&completed_counter);
        let is_wide = task.variant.as_deref() == Some("wide");
        let variant_tag = task.variant.clone();

        handles.push(tokio::spawn(async move {
            let _permit = sem.acquire().await.ok();
            let res = download_single_cover(
                &client,
                &covers_dir,
                &task.aweme_id,
                &task.cover_url,
                is_wide,
            )
            .await;
            let done = counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
            let ok = res.is_ok();
            let _ = app_clone.emit(
                "cover-download-progress",
                CoverProgressEvent {
                    completed: done,
                    total,
                    aweme_id: task.aweme_id.clone(),
                    ok,
                },
            );
            (task.aweme_id, variant_tag, res)
        }));
    }

    let mut downloaded = Vec::new();
    let mut failed = Vec::new();
    let mut skipped = 0usize;

    for handle in handles {
        match handle.await {
            Ok((aweme_id, variant_tag, Ok((cover_local, was_skipped)))) => {
                if was_skipped {
                    skipped += 1;
                }
                downloaded.push(CoverDownloaded {
                    aweme_id,
                    cover_local,
                    variant: variant_tag,
                });
            }
            Ok((aweme_id, _, Err(_))) => {
                failed.push(aweme_id);
            }
            Err(_) => {}
        }
    }

    Ok(CoverBatchResult {
        downloaded,
        failed,
        skipped,
    })
}

fn evict_resolver_js_cache(app: &AppHandle, ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    if let Ok(ids_json) = serde_json::to_string(ids) {
        let js = format!(
            "try{{if(window.__DPF_RESOLVED_MAP__){{for(const id of {ids_json}){{delete window.__DPF_RESOLVED_MAP__[id];}}}}}}catch(_){{}}"
        );
        for label in ["douyin-resolver", "heybox-resolver"] {
            if let Some(existing) = app.get_webview_window(label) {
                let _ = existing.eval(&js);
            }
        }
    }
}

/// 删除单条作品的本地封面缓存（并清理后台解析器与本地流代理缓存）
#[tauri::command]
async fn delete_video_cover(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    resolver: State<'_, ResolverState>,
    heybox_resolver: State<'_, HeyboxResolverState>,
    proxy: State<'_, MediaProxyState>,
    aweme_id: String,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (_, _, covers_dir, _) = ensure_app_dirs(&app)?;
    let clean_id = sanitize_aweme_id(&aweme_id)?;
    let dest = covers_dir.join(format!("{clean_id}.jpg"));
    if dest.exists() {
        fs::remove_file(&dest).map_err(|e| format!("删除本地封面失败: {e}"))?;
    }
    let dest_wide = covers_dir.join(format!("{clean_id}_wide.jpg"));
    if dest_wide.exists() {
        let _ = fs::remove_file(&dest_wide);
    }
    let ids = vec![clean_id];
    resolver.evict_cache(&ids);
    heybox_resolver.0.evict_cache(&ids);
    proxy.evict_aweme_ids(&ids);
    evict_resolver_js_cache(&app, &ids);
    Ok(())
}

/// 批量删除作品的本地封面缓存与内存解析器/代理缓存
#[tauri::command]
async fn delete_videos_assets(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    resolver: State<'_, ResolverState>,
    heybox_resolver: State<'_, HeyboxResolverState>,
    proxy: State<'_, MediaProxyState>,
    aweme_ids: Vec<String>,
) -> Result<usize, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let (_, _, covers_dir, _) = ensure_app_dirs(&app)?;
    let mut cleaned = Vec::with_capacity(aweme_ids.len());
    let mut removed_covers = 0usize;
    for raw_id in aweme_ids {
        if let Ok(clean_id) = sanitize_aweme_id(&raw_id) {
            let dest = covers_dir.join(format!("{clean_id}.jpg"));
            if dest.exists() && fs::remove_file(&dest).is_ok() {
                removed_covers += 1;
            }
            let dest_wide = covers_dir.join(format!("{clean_id}_wide.jpg"));
            if dest_wide.exists() {
                let _ = fs::remove_file(&dest_wide);
            }
            cleaned.push(clean_id);
        }
    }
    resolver.evict_cache(&cleaned);
    heybox_resolver.0.evict_cache(&cleaned);
    proxy.evict_aweme_ids(&cleaned);
    evict_resolver_js_cache(&app, &cleaned);
    Ok(removed_covers)
}

/// 使用对应平台的持久化登录态打开原页独立窗口播放（支持抖音与小黑盒）
#[tauri::command]
async fn open_video_window(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    aweme_id: String,
    title: String,
    source_url: Option<String>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let clean_id = sanitize_aweme_id(&aweme_id)?;
    let is_hb = is_heybox_id(&clean_id);
    let (win_label, profile_dir, video_url_str, win_w, win_h) = if is_hb {
        let raw_id = strip_heybox_prefix(&clean_id);
        let fallback = format!("https://www.xiaoheihe.cn/app/bbs/link/{raw_id}");
        let target = source_url
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
            .unwrap_or(fallback);
        (
            "heybox-player",
            ensure_heybox_profile_dir(&app)?,
            target,
            1060.0,
            780.0,
        )
    } else {
        let (_, _, _, douyin_profile) = ensure_app_dirs(&app)?;
        (
            "douyin-player",
            douyin_profile,
            format!("https://www.douyin.com/video/{clean_id}"),
            520.0,
            860.0,
        )
    };
    let url = Url::parse(&video_url_str).map_err(|e| e.to_string())?;

    let window_title = if title.is_empty() {
        format!("播放作品 - {}", strip_heybox_prefix(&clean_id))
    } else {
        title
    };

    if let Some(existing) = app.get_webview_window(win_label) {
        existing
            .navigate(url)
            .map_err(|e| format!("切换视频地址失败: {e}"))?;
        let _ = existing.set_title(&window_title);
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, win_label, WebviewUrl::External(url))
        .title(window_title)
        .inner_size(win_w, win_h)
        .user_agent(DOUYIN_USER_AGENT)
        .data_directory(profile_dir)
        .additional_browser_args(DOUYIN_WEBVIEW_ARGS)
        .build()
        .map_err(|e| format!("打开视频播放窗口失败: {e}"))?;

    Ok(())
}

/// M3：在主窗口中央舞台区域挂载/切换嵌入式子 WebView2，实现同一界面纯净上下刷
#[tauri::command]
async fn mount_feed_player(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    state: State<'_, EmbedPlayerState>,
    aweme_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    loop_single: bool,
    muted: bool,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let clean_id = sanitize_aweme_id(&aweme_id)?;
    let (_, _, _, profile_dir) = ensure_app_dirs(&app)?;
    let video_url_str = format!("https://www.douyin.com/video/{}", clean_id);
    let url = Url::parse(&video_url_str).map_err(|e| e.to_string())?;

    let safe_w = width.max(120.0);
    let safe_h = height.max(180.0);
    let pos = LogicalPosition::new(x.max(0.0), y.max(0.0));
    let size = LogicalSize::new(safe_w, safe_h);

    let prev_id = {
        let mut guard = state.0.lock().map_err(|_| "播放器状态锁异常".to_string())?;
        let old = guard.current_aweme_id.clone();
        guard.current_aweme_id = Some(clean_id.clone());
        guard.loop_single = loop_single;
        guard.muted = muted;
        guard.visible = true;
        old
    };

    if let Some(existing) = app.get_webview("douyin-embed") {
        let _ = existing.set_position(pos);
        let _ = existing.set_size(size);
        let _ = existing.show();

        let apply_js = format!(
            "window.__DPF_APPLY_OPTIONS__ && window.__DPF_APPLY_OPTIONS__({}, {});",
            loop_single, muted
        );
        if prev_id.as_deref() != Some(clean_id.as_str()) {
            existing
                .navigate(url)
                .map_err(|e| format!("内嵌播放器切换视频失败: {e}"))?;
            let _ = existing.eval(&apply_js);
        } else {
            let _ = existing.eval(&format!(
                "{} window.__DPF_RESUME__ && window.__DPF_RESUME__();",
                apply_js
            ));
        }
        return Ok(());
    }

    let main_window = app
        .get_window("main")
        .ok_or_else(|| "无法获取主窗口句柄".to_string())?;

    let init_script = format!(
        "window.__DPF_LOOP__ = {}; window.__DPF_MUTED__ = {};\n{}",
        loop_single,
        muted,
        scripts::DOUYIN_EMBED_PURIFY_SCRIPT
    );

    let app_for_title = app.clone();
    let state_for_load = Arc::clone(&state.0);

    let builder = WebviewBuilder::new("douyin-embed", WebviewUrl::External(url))
        .data_directory(profile_dir)
        .additional_browser_args(DOUYIN_WEBVIEW_ARGS)
        .background_color(Color(11, 12, 18, 255))
        .initialization_script(&init_script)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_page_load(move |webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                if let Ok(guard) = state_for_load.lock() {
                    let js = format!(
                        "window.__DPF_APPLY_OPTIONS__ && window.__DPF_APPLY_OPTIONS__({}, {});",
                        guard.loop_single, guard.muted
                    );
                    let _ = webview.eval(&js);
                }
            }
        })
        .on_document_title_changed(move |_webview, title| {
            if let Some(rest) = title.strip_prefix("__DPF_EVT__:") {
                if let Some(action) = rest.split(':').next() {
                    let _ = app_for_title.emit(
                        "feed-player-event",
                        FeedPlayerEvent {
                            action: action.to_string(),
                        },
                    );
                }
            }
        });

    main_window
        .add_child(builder, pos, size)
        .map_err(|e| format!("挂载内嵌子 WebView 失败: {e}"))?;

    Ok(())
}

/// 窗口缩放时实时同步内嵌子 WebView 坐标与尺寸
#[tauri::command]
async fn update_feed_player_bounds(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    if let Some(webview) = app.get_webview("douyin-embed") {
        let _ = webview.set_position(LogicalPosition::new(x.max(0.0), y.max(0.0)));
        let _ = webview.set_size(LogicalSize::new(width.max(120.0), height.max(180.0)));
    }
    Ok(())
}

/// 返回画廊或打开弹窗时隐藏内嵌子 WebView 并立即静音暂停视频
#[tauri::command]
async fn hide_feed_player(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    state: State<'_, EmbedPlayerState>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    if let Ok(mut guard) = state.0.lock() {
        guard.visible = false;
    }
    if let Some(webview) = app.get_webview("douyin-embed") {
        let _ = webview.eval("window.__DPF_PAUSE__ && window.__DPF_PAUSE__();");
        let _ = webview.hide();
    }
    Ok(())
}

/// 同步单条循环与静音开关到内嵌播放器
#[tauri::command]
async fn set_feed_player_options(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    state: State<'_, EmbedPlayerState>,
    loop_single: bool,
    muted: bool,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    if let Ok(mut guard) = state.0.lock() {
        guard.loop_single = loop_single;
        guard.muted = muted;
    }
    if let Some(webview) = app.get_webview("douyin-embed") {
        let js = format!(
            "window.__DPF_APPLY_OPTIONS__ && window.__DPF_APPLY_OPTIONS__({}, {});",
            loop_single, muted
        );
        let _ = webview.eval(&js);
    }
    Ok(())
}

/// 切换内嵌播放器暂停 / 播放
#[tauri::command]
async fn toggle_feed_player_play(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    if let Some(webview) = app.get_webview("douyin-embed") {
        let _ = webview.eval("window.__DPF_TOGGLE_PLAY__ && window.__DPF_TOGGLE_PLAY__();");
    }
    Ok(())
}

/// 重新加载当前内嵌视频（遇到网络抖动或页面未加载出播放器时一键刷新）
#[tauri::command]
async fn reload_feed_player(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    state: State<'_, EmbedPlayerState>,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let aweme_id = {
        let guard = state.0.lock().map_err(|_| "播放器状态锁异常".to_string())?;
        guard.current_aweme_id.clone()
    };
    if let (Some(webview), Some(id)) = (app.get_webview("douyin-embed"), aweme_id) {
        let url = Url::parse(&format!("https://www.douyin.com/video/{}", id))
            .map_err(|e| e.to_string())?;
        webview
            .navigate(url)
            .map_err(|e| format!("刷新视频失败: {e}"))?;
    }
    Ok(())
}

async fn eval_get_resolved(
    app: &AppHandle,
    webview_label: &str,
    clean_id: &str,
) -> Result<Option<ResolvedMediaRaw>, String> {
    let webview = match app.get_webview(webview_label) {
        Some(w) => w,
        None => return Ok(None),
    };

    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx_holder = Mutex::new(Some(tx));
    let js = format!(
        "(function(){{ try {{ var d = window.__DPF_GET_RESOLVED__ && window.__DPF_GET_RESOLVED__('{}'); return d ? JSON.stringify(d) : 'null'; }} catch(e){{ return 'null'; }} }})()",
        clean_id
    );

    webview
        .eval_with_callback(&js, move |raw| {
            if let Ok(mut guard) = tx_holder.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(raw);
                }
            }
        })
        .map_err(|e| format!("读取解析结果失败: {e}"))?;

    let raw = match tokio::time::timeout(Duration::from_secs(3), rx).await {
        Ok(Ok(s)) => s,
        _ => return Ok(None),
    };

    let val: serde_json::Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(_) => return Ok(None),
    };

    match val {
        serde_json::Value::Null => Ok(None),
        serde_json::Value::String(inner) => {
            if inner == "null" || inner.is_empty() {
                Ok(None)
            } else {
                Ok(serde_json::from_str::<ResolvedMediaRaw>(&inner).ok())
            }
        }
        other => Ok(serde_json::from_value::<ResolvedMediaRaw>(other).ok()),
    }
}

async fn resolve_raw_media(
    app: &AppHandle,
    resolver: &ResolverState,
    clean_id: &str,
    force_refresh: bool,
    is_background: bool,
) -> Result<ResolvedMediaRaw, String> {
    let is_hb = is_heybox_id(clean_id);
    let webview_label = if is_hb {
        "heybox-resolver"
    } else {
        "douyin-resolver"
    };

    if force_refresh {
        if let Ok(mut guard) = resolver.cache.lock() {
            guard.remove(clean_id);
        }
    } else if let Ok(guard) = resolver.cache.lock() {
        if let Some((cached, ts)) = guard.get(clean_id) {
            if ts.elapsed() < RESOLVER_CACHE_TTL {
                return Ok(cached.clone());
            }
        }
    }

    if is_background && resolver.foreground_waiting.load(Ordering::SeqCst) > 0 {
        return Err("后台预取已让位于前景播放".to_string());
    }

    let _fg_guard = if !is_background {
        let g = ForegroundGuard::acquire(&resolver.foreground_waiting);
        // 立刻唤醒正在等待的后台预解析，释放 nav_lock 给前景点播
        let bg_id = resolver
            .bg_active_id
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());
        if let Some(id) = bg_id {
            if let Ok(mut w) = resolver.waiters.lock() {
                if let Some(bg_tx) = w.remove(&id) {
                    let _ = bg_tx.send(());
                }
            }
        }
        Some(g)
    } else {
        None
    };

    let _nav_guard = resolver.nav_lock.lock().await;

    if is_background && resolver.foreground_waiting.load(Ordering::SeqCst) > 0 {
        return Err("后台预取已让位于前景播放".to_string());
    }

    // 拿到串行锁后再复查一次缓存，避免重复解析
    if !force_refresh {
        if let Ok(guard) = resolver.cache.lock() {
            if let Some((cached, ts)) = guard.get(clean_id) {
                if ts.elapsed() < RESOLVER_CACHE_TTL {
                    return Ok(cached.clone());
                }
            }
        }
    }

    let (profile_dir, target_url_str, init_script, resolver_title) = if is_hb {
        let raw_id = strip_heybox_prefix(clean_id);
        (
            ensure_heybox_profile_dir(app)?,
            format!("https://www.xiaoheihe.cn/app/bbs/link/{raw_id}"),
            scripts::HEYBOX_RESOLVER_INIT_SCRIPT,
            "dpf-heybox-resolver",
        )
    } else {
        let (_, _, _, douyin_profile) = ensure_app_dirs(app)?;
        (
            douyin_profile,
            format!("https://www.douyin.com/video/{clean_id}"),
            scripts::DOUYIN_RESOLVER_INIT_SCRIPT,
            "dpf-resolver",
        )
    };
    let url = Url::parse(&target_url_str).map_err(|e| e.to_string())?;

    let (tx, mut rx) = tokio::sync::oneshot::channel::<()>();
    if let Ok(mut w) = resolver.waiters.lock() {
        w.insert(clean_id.to_string(), tx);
    }
    if is_background {
        if let Ok(mut active) = resolver.bg_active_id.lock() {
            *active = Some(clean_id.to_string());
        }
    }

    if let Some(existing) = app.get_webview_window(webview_label) {
        // 先清空旧缓存中该 ID（强制刷新时）
        if force_refresh {
            let _ = existing.eval(&format!(
                "try{{ if(window.__DPF_RESOLVED_MAP__) delete window.__DPF_RESOLVED_MAP__['{}']; }}catch(_){{}}",
                clean_id
            ));
        }
        existing
            .navigate(url)
            .map_err(|e| format!("后台解析器导航失败: {e}"))?;
    } else {
        let waiters_clone = Arc::clone(&resolver.waiters);
        WebviewWindowBuilder::new(app, webview_label, WebviewUrl::External(url))
            .title(resolver_title)
            .inner_size(960.0, 720.0)
            .visible(false)
            .skip_taskbar(true)
            .user_agent(DOUYIN_USER_AGENT)
            .data_directory(profile_dir)
            .additional_browser_args(DOUYIN_WEBVIEW_ARGS)
            .initialization_script(init_script)
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_document_title_changed(move |_win, title| {
                if let Some(rest) = title.strip_prefix("__DPF_RES__:") {
                    if let Some(id) = rest.split(':').next() {
                        if let Ok(mut map) = waiters_clone.lock() {
                            if let Some(sender) = map.remove(id) {
                                let _ = sender.send(());
                            }
                        }
                    }
                }
            })
            .build()
            .map_err(|e| format!("创建后台解析器失败: {e}"))?;
    }

    let total_wait = if is_background {
        Duration::from_secs(8)
    } else if is_hb {
        Duration::from_secs(14)
    } else {
        Duration::from_secs(12)
    };
    let deadline = Instant::now() + total_wait;
    let mut found: Option<ResolvedMediaRaw> = None;

    while Instant::now() < deadline {
        if is_background && resolver.foreground_waiting.load(Ordering::SeqCst) > 0 {
            break;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        let step = remaining.min(Duration::from_millis(450));

        let (signaled, rx_completed) = match tokio::time::timeout(step, &mut rx).await {
            Ok(Ok(())) => (true, true),
            Ok(Err(_)) => (false, true),
            Err(_) => (false, false),
        };

        if is_background && resolver.foreground_waiting.load(Ordering::SeqCst) > 0 {
            break;
        }

        if rx_completed {
            let (_tx2, rx2) = tokio::sync::oneshot::channel();
            rx = rx2;
        }

        if let Ok(Some(data)) = eval_get_resolved(app, webview_label, clean_id).await {
            found = Some(data);
            break;
        }

        if signaled {
            tokio::time::sleep(Duration::from_millis(80)).await;
            if let Ok(Some(data)) = eval_get_resolved(app, webview_label, clean_id).await {
                found = Some(data);
                break;
            }
        }
    }

    if let Ok(mut w) = resolver.waiters.lock() {
        w.remove(clean_id);
    }
    if is_background {
        if let Ok(mut active) = resolver.bg_active_id.lock() {
            if active.as_deref() == Some(clean_id) {
                active.take();
            }
        }
    }

    let resolved = found.ok_or_else(|| {
        if is_hb {
            "未能解析到该小黑盒作品的视频流（可能小黑盒登录态已过期或触发验证，请在右上角「账号 → 小黑盒」登录后重试，或点「独立窗口打开」）".to_string()
        } else {
            "未能解析到该私密作品的视频流（可能抖音登录态已过期，请在右上角「账号 → 抖音」重新扫码，或点击「独立窗口」查看）".to_string()
        }
    })?;

    if let Ok(mut guard) = resolver.cache.lock() {
        guard.insert(clean_id.to_string(), (resolved.clone(), Instant::now()));
    }

    Ok(resolved)
}

fn collect_douyin_cookie_header(app: &AppHandle) -> Option<String> {
    let webview = app
        .get_webview("douyin-resolver")
        .or_else(|| app.get_webview("douyin-login"))?;

    let mut pairs: HashMap<String, String> = HashMap::new();
    for raw_url in [
        "https://www.douyin.com/",
        "https://douyin.com/",
        "https://video-web-cn.douyin.com/",
        "https://www.iesdouyin.com/",
        "https://iesdouyin.com/",
    ] {
        if let Ok(u) = Url::parse(raw_url) {
            if let Ok(cookies) = webview.cookies_for_url(u) {
                for c in cookies {
                    pairs.insert(c.name().to_string(), c.value().to_string());
                }
            }
        }
    }

    if pairs.is_empty() {
        return None;
    }

    let joined = pairs
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    Some(joined)
}

fn collect_heybox_cookie_header(app: &AppHandle) -> Option<String> {
    let webview = app
        .get_webview("heybox-resolver")
        .or_else(|| app.get_webview("heybox-login"))?;

    let mut pairs: HashMap<String, String> = HashMap::new();
    for raw_url in [
        "https://www.xiaoheihe.cn/",
        "https://xiaoheihe.cn/",
        "https://api.xiaoheihe.cn/",
    ] {
        if let Ok(u) = Url::parse(raw_url) {
            if let Ok(cookies) = webview.cookies_for_url(u) {
                for c in cookies {
                    pairs.insert(c.name().to_string(), c.value().to_string());
                }
            }
        }
    }

    if pairs.is_empty() {
        return None;
    }

    let joined = pairs
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    Some(joined)
}

async fn wrap_with_proxy(
    app: &AppHandle,
    proxy: &MediaProxyState,
    raw: ResolvedMediaRaw,
) -> Result<ResolvedMediaResponse, String> {
    let is_hb = is_heybox_id(&raw.aweme_id);
    let (cookie_header, referer, cookie_domains) = if is_hb {
        (
            collect_heybox_cookie_header(app),
            "https://www.xiaoheihe.cn/",
            vec!["xiaoheihe.cn".to_string()],
        )
    } else {
        (
            collect_douyin_cookie_header(app),
            "https://www.douyin.com/",
            vec!["douyin.com".to_string(), "iesdouyin.com".to_string()],
        )
    };
    let aweme_tag = Some(raw.aweme_id.clone());

    let primary_is_hls = raw
        .video_urls
        .first()
        .map(|u| {
            let path = u.split('?').next().unwrap_or(u).to_ascii_lowercase();
            path.ends_with(".m3u8")
        })
        .unwrap_or(false);

    let (stream_url, stream_format) = if !raw.video_urls.is_empty() {
        let mime = if primary_is_hls {
            "application/vnd.apple.mpegurl"
        } else {
            "video/mp4"
        };
        let proxied = proxy
            .register(
                aweme_tag.clone(),
                raw.video_urls,
                mime,
                cookie_header.clone(),
                referer,
                cookie_domains.clone(),
            )
            .await?;
        (
            Some(proxied),
            Some(if primary_is_hls { "hls" } else { "mp4" }.to_string()),
        )
    } else {
        (None, None)
    };

    let mut proxied_images = Vec::with_capacity(raw.image_urls.len());
    for img_url in raw.image_urls {
        proxied_images.push(
            proxy
                .register(
                    aweme_tag.clone(),
                    vec![img_url],
                    "image/jpeg",
                    cookie_header.clone(),
                    referer,
                    cookie_domains.clone(),
                )
                .await?,
        );
    }

    let audio_url = if !raw.audio_urls.is_empty() {
        Some(
            proxy
                .register(
                    aweme_tag,
                    raw.audio_urls,
                    "audio/mpeg",
                    cookie_header,
                    referer,
                    cookie_domains,
                )
                .await?,
        )
    } else {
        None
    };

    Ok(ResolvedMediaResponse {
        aweme_id: raw.aweme_id,
        media_type: raw.media_type,
        stream_url,
        stream_format,
        image_urls: proxied_images,
        audio_url,
        width: raw.width,
        height: raw.height,
        duration_ms: raw.duration_ms,
        title: raw.title,
        cover_url: raw.cover_url,
        cover_wide_url: raw.cover_wide_url,
    })
}

/// 解析作品的真实视频流/图文地址（支持抖音 MP4 与小黑盒 MP4/HLS .m3u8），通过本地零落盘代理返回
#[tauri::command]
async fn resolve_video_media(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    resolver: State<'_, ResolverState>,
    heybox_resolver: State<'_, HeyboxResolverState>,
    proxy: State<'_, MediaProxyState>,
    aweme_id: String,
    force_refresh: Option<bool>,
) -> Result<ResolvedMediaResponse, String> {
    ensure_desktop_unlocked(&lock_state)?;
    let clean_id = sanitize_aweme_id(&aweme_id)?;
    let target_resolver = if is_heybox_id(&clean_id) {
        &heybox_resolver.0
    } else {
        &*resolver
    };
    let raw = resolve_raw_media(
        &app,
        target_resolver,
        &clean_id,
        force_refresh.unwrap_or(false),
        false,
    )
    .await?;
    wrap_with_proxy(&app, &proxy, raw).await
}

/// 在后台静默预解析下一条视频，让用户上下切换时秒开无等待（前景点播时自动抢占让位）
#[tauri::command]
async fn prefetch_video_media(
    app: AppHandle,
    lock_state: State<'_, DesktopLockState>,
    resolver: State<'_, ResolverState>,
    heybox_resolver: State<'_, HeyboxResolverState>,
    aweme_id: String,
) -> Result<(), String> {
    ensure_desktop_unlocked(&lock_state)?;
    let clean_id = sanitize_aweme_id(&aweme_id)?;
    let target_resolver = if is_heybox_id(&clean_id) {
        &heybox_resolver.0
    } else {
        &*resolver
    };
    let _ = resolve_raw_media(&app, target_resolver, &clean_id, false, true).await;
    Ok(())
}

/// 校验 Windows 桌面端启动密码（8899，允许输错 2 次，第 3 次仍错则永久锁定本次会话）
#[tauri::command]
fn verify_desktop_password(
    lock_state: State<'_, DesktopLockState>,
    passcode: String,
) -> Result<PasswordCheckResult, String> {
    let mut guard = lock_state
        .0
        .lock()
        .map_err(|_| "解锁状态锁异常".to_string())?;
    Ok(guard.verify(&passcode))
}

/// 主动退出 Windows 桌面端应用（用于密码输错锁定或点击退出按钮）
#[tauri::command]
fn exit_desktop_app(app: AppHandle) {
    app.exit(0);
}

/// 在画廊宽屏模式（"gallery"）、紧凑手机竖屏上下刷模式（"feed"）
/// 与大屏横屏视频自适应影院模式（"theater"）之间自动切换窗口尺寸并记忆位置
#[tauri::command]
async fn set_window_mode(
    app: AppHandle,
    layout: State<'_, WindowLayoutState>,
    lock_state: State<'_, DesktopLockState>,
    mode: String,
    video_width: Option<u32>,
    video_height: Option<u32>,
) -> Result<(), String> {
    let target_mode = match mode.as_str() {
        "lock" => "lock",
        "feed" => "feed",
        "theater" => "theater",
        _ => "gallery",
    };
    if target_mode != "lock" {
        ensure_desktop_unlocked(&lock_state)?;
    }
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "无法获取主窗口".to_string())?;

    let mut guard = layout
        .0
        .lock()
        .map_err(|_| "窗口布局状态锁异常".to_string())?;

    let has_video_dims = matches!((video_width, video_height), (Some(w), Some(h)) if w > 0 && h > 0);
    if guard.mode == target_mode && !(target_mode == "theater" && has_video_dims) {
        return Ok(());
    }

    // 离开画廊模式时快照当前画廊尺寸、位置与最大化状态
    if guard.mode == "gallery" && target_mode != "gallery" {
        let maximized = win.is_maximized().unwrap_or(false);
        let size = win.inner_size().unwrap_or(PhysicalSize::new(1280, 820));
        let pos = win.outer_position().unwrap_or(PhysicalPosition::new(120, 80));
        guard.gallery_bounds = Some(SavedGalleryBounds {
            width: size.width,
            height: size.height,
            x: pos.x,
            y: pos.y,
            maximized,
        });
    }

    // 离开紧凑竖屏上下刷模式时记忆用户手动调整过的紧凑窗口大小
    if guard.mode == "feed" && target_mode != "feed" && !win.is_maximized().unwrap_or(false) {
        if let Ok(cur) = win.inner_size() {
            if cur.width >= 300 && cur.height >= 500 && cur.width < 700 {
                guard.feed_size = Some((cur.width, cur.height));
            }
        }
    }

    let scale = win.scale_factor().unwrap_or(1.0);
    let (mon_logical_w, mon_logical_h) = win
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| {
            (
                m.size().width as f64 / scale,
                m.size().height as f64 / scale,
            )
        })
        .unwrap_or((1600.0, 960.0));

    if target_mode == "lock" {
        if win.is_maximized().unwrap_or(false) {
            let _ = win.unmaximize();
        }
        let _ = win.set_min_size(Some(LogicalSize::new(380.0, 280.0)));
        let _ = win.set_size(LogicalSize::new(420.0, 310.0));
        let _ = win.set_resizable(false);
        let _ = win.center();
        guard.mode = "lock".to_string();
    } else if target_mode == "feed" {
        let _ = win.set_resizable(true);
        if win.is_maximized().unwrap_or(false) {
            let _ = win.unmaximize();
        }

        let _ = win.set_min_size(Some(LogicalSize::new(320.0, 540.0)));

        if let Some((fw, fh)) = guard.feed_size {
            let _ = win.set_size(PhysicalSize::new(fw, fh));
        } else {
            // 自适应当前显示器高度：紧凑贴合 9:16 手机比例，不顶到任务栏
            let feed_h = (mon_logical_h - 110.0).clamp(580.0, 760.0).round();
            let feed_w = (feed_h * 9.0 / 16.0).round().clamp(340.0, 440.0);
            let _ = win.set_size(LogicalSize::new(feed_w, feed_h));
        }
        let _ = win.center();
        guard.mode = "feed".to_string();
    } else if target_mode == "theater" {
        let _ = win.set_resizable(true);
        if win.is_maximized().unwrap_or(false) {
            let _ = win.unmaximize();
        }

        let _ = win.set_min_size(Some(LogicalSize::new(420.0, 320.0)));

        // 大屏影院可用区域：留足任务栏与标题栏呼吸空间，画面足够大且精准贴合视频比例
        let max_w = (mon_logical_w * 0.84).clamp(720.0, 1460.0);
        let max_h = (mon_logical_h - 110.0).clamp(480.0, 900.0);

        let (target_w, target_h) = if let (Some(vw), Some(vh)) = (video_width, video_height) {
            if vw > 0 && vh > 0 {
                let ratio = (vw as f64) / (vh as f64);
                let (w, h) = if max_w / max_h > ratio {
                    (max_h * ratio, max_h)
                } else {
                    (max_w, max_w / ratio)
                };
                (
                    w.round().clamp(420.0, max_w),
                    h.round().clamp(320.0, max_h),
                )
            } else {
                let init_w = max_w.min(1360.0);
                let init_h = (init_w * 9.0 / 16.0).min(max_h);
                ((init_h * 16.0 / 9.0).round(), init_h.round())
            }
        } else {
            // 初始打开（元数据尚未返回前）：默认大号 16:9 横屏窗口
            let init_w = max_w.min(1360.0);
            let init_h = (init_w * 9.0 / 16.0).min(max_h);
            ((init_h * 16.0 / 9.0).round(), init_h.round())
        };

        let should_resize = match win.inner_size() {
            Ok(cur) => {
                let cur_w = cur.width as f64 / scale;
                let cur_h = cur.height as f64 / scale;
                (cur_w - target_w).abs() > 4.0 || (cur_h - target_h).abs() > 4.0
            }
            Err(_) => true,
        };

        if should_resize || guard.mode != "theater" {
            let _ = win.set_size(LogicalSize::new(target_w, target_h));
            let _ = win.center();
        }
        guard.mode = "theater".to_string();
    } else {
        let _ = win.set_resizable(true);
        let _ = win.set_min_size(Some(LogicalSize::new(900.0, 640.0)));

        if let Some(saved) = guard.gallery_bounds.clone() {
            if saved.maximized {
                let _ = win.maximize();
            } else {
                let _ = win.set_size(PhysicalSize::new(saved.width, saved.height));
                let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
            }
        } else {
            let _ = win.set_size(LogicalSize::new(1280.0, 820.0));
            let _ = win.center();
        }
        guard.mode = "gallery".to_string();
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(EmbedPlayerState::default())
        .manage(ResolverState::default())
        .manage(HeyboxResolverState::default())
        .manage(MediaProxyState::new())
        .manage(WindowLayoutState::default())
        .manage(DesktopLockState::default())
        .setup(|app| {
            // 在高分屏（如 1.25x / 1.5x / 2x）下显式按逻辑像素尺寸初始化紧凑密码框并居中
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_min_size(Some(LogicalSize::new(380.0, 280.0)));
                let _ = win.set_size(LogicalSize::new(420.0, 310.0));
                let _ = win.set_resizable(false);
                let _ = win.center();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // 关闭主窗口时确保连同隐藏的后台解析器一并退出，避免残留后台进程
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
                )
            {
                window.app_handle().exit(0);
            } else if matches!(window.label(), "douyin-login" | "heybox-login")
                && matches!(event, tauri::WindowEvent::Destroyed)
            {
                let _ = window.app_handle().emit("account-status-changed", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_data_paths,
            load_videos,
            save_videos,
            load_categories,
            save_categories,
            load_app_state,
            save_app_state,
            open_douyin_login_window,
            open_douyin_private_page,
            extract_videos_from_login_window,
            open_heybox_login_window,
            open_heybox_private_page,
            extract_heybox_videos_from_login_window,
            get_account_status,
            download_cover,
            download_covers_batch,
            delete_video_cover,
            delete_videos_assets,
            open_video_window,
            mount_feed_player,
            update_feed_player_bounds,
            hide_feed_player,
            set_feed_player_options,
            toggle_feed_player_play,
            reload_feed_player,
            resolve_video_media,
            prefetch_video_media,
            set_window_mode,
            verify_desktop_password,
            exit_desktop_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passcode_unlocks_immediately_on_correct_input() {
        let mut lock = DesktopLockInner::default();
        let res = lock.verify("8899");
        assert!(res.ok);
        assert!(res.unlocked);
        assert!(!res.locked);
        assert_eq!(res.wrong_count, 0);
    }

    #[test]
    fn passcode_allows_two_wrong_attempts_then_succeeds_on_third() {
        let mut lock = DesktopLockInner::default();

        let r1 = lock.verify("1234");
        assert!(!r1.ok);
        assert!(!r1.locked);
        assert_eq!(r1.wrong_count, 1);
        assert_eq!(r1.remaining_tries, 2);

        let r2 = lock.verify("0000");
        assert!(!r2.ok);
        assert!(!r2.locked);
        assert_eq!(r2.wrong_count, 2);
        assert_eq!(r2.remaining_tries, 1);

        let r3 = lock.verify("8899");
        assert!(r3.ok);
        assert!(r3.unlocked);
        assert!(!r3.locked);
    }

    #[test]
    fn passcode_locks_permanently_after_exceeding_two_wrong_attempts() {
        let mut lock = DesktopLockInner::default();

        assert!(!lock.verify("1111").locked);
        assert!(!lock.verify("2222").locked);

        let r3 = lock.verify("3333");
        assert!(!r3.ok);
        assert!(r3.locked);
        assert_eq!(r3.wrong_count, 3);
        assert_eq!(r3.remaining_tries, 0);

        // 锁定后即使再输入正确密码也无法进入
        let r4 = lock.verify("8899");
        assert!(!r4.ok);
        assert!(!r4.unlocked);
        assert!(r4.locked);
    }

    #[test]
    fn sanitize_accepts_douyin_and_heybox_ids_and_rejects_traversal() {
        assert_eq!(sanitize_aweme_id("7321098765432109876").unwrap(), "7321098765432109876");
        assert_eq!(sanitize_aweme_id("heybox_12345678").unwrap(), "heybox_12345678");
        assert!(is_heybox_id("heybox_12345678"));
        assert_eq!(strip_heybox_prefix("heybox_12345678"), "12345678");
        assert!(sanitize_aweme_id("heybox_../evil").is_err());
        assert!(sanitize_aweme_id("../secret").is_err());
        assert!(sanitize_aweme_id("heybox_").is_err());
    }
}
