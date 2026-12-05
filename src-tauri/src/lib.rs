use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoItem {
    pub aweme_id: String,
    pub title: String,
    pub cover_url: Option<String>,
    pub cover_local: Option<String>,
    pub badge: Option<String>,
    pub tags: Vec<String>,
    pub is_favorite: bool,
    pub view_count: u64,
    pub created_at: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DataPaths {
    pub data_dir: String,
    pub videos_file: String,
    pub covers_dir: String,
    pub webview_profile_dir: String,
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

#[tauri::command]
fn get_data_paths(app: AppHandle) -> Result<DataPaths, String> {
    let (data_dir, videos_file, covers_dir, webview_profile_dir) = ensure_app_dirs(&app)?;
    Ok(DataPaths {
        data_dir: data_dir.to_string_lossy().to_string(),
        videos_file: videos_file.to_string_lossy().to_string(),
        covers_dir: covers_dir.to_string_lossy().to_string(),
        webview_profile_dir: webview_profile_dir.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn load_videos(app: AppHandle) -> Result<Vec<VideoItem>, String> {
    let (_, videos_file, _, _) = ensure_app_dirs(&app)?;
    if !videos_file.exists() {
        return Ok(Vec::new());
    }
    let content = fs::read_to_string(&videos_file).map_err(|e| format!("读取 videos.json 失败: {e}"))?;
    let videos: Vec<VideoItem> =
        serde_json::from_str(&content).map_err(|e| format!("解析 videos.json 失败: {e}"))?;
    Ok(videos)
}

#[tauri::command]
fn save_videos(app: AppHandle, videos: Vec<VideoItem>) -> Result<(), String> {
    let (_, videos_file, _, _) = ensure_app_dirs(&app)?;
    let content =
        serde_json::to_string_pretty(&videos).map_err(|e| format!("序列化视频列表失败: {e}"))?;
    fs::write(&videos_file, content).map_err(|e| format!("写入 videos.json 失败: {e}"))?;
    Ok(())
}

/// 打开带有持久化 Edge WebView2 用户数据目录的抖音登录窗口
/// 注意：Windows 下在 Tauri 命令中创建 WebviewWindow 必须使用 async fn，否则会与 WebView2 COM/STA 主线程死锁导致白屏。
#[tauri::command]
async fn open_douyin_login_window(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("douyin-login") {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let (_, _, _, profile_dir) = ensure_app_dirs(&app)?;
    let url = Url::parse("https://www.douyin.com/").map_err(|e| e.to_string())?;

    WebviewWindowBuilder::new(&app, "douyin-login", WebviewUrl::External(url))
        .title("登录抖音（登录态将持久保留用于播放私密作品）")
        .inner_size(1120.0, 760.0)
        .data_directory(profile_dir)
        .build()
        .map_err(|e| format!("打开抖音登录窗口失败: {e}"))?;

    Ok(())
}

/// 使用同一份持久化登录态打开指定私密视频进行流式播放（M1 实测入口，M3 升级为内嵌子视图）
#[tauri::command]
async fn open_video_window(
    app: AppHandle,
    aweme_id: String,
    title: String,
) -> Result<(), String> {
    let (_, _, _, profile_dir) = ensure_app_dirs(&app)?;
    let video_url_str = format!("https://www.douyin.com/video/{}", aweme_id);
    let url = Url::parse(&video_url_str).map_err(|e| e.to_string())?;

    let window_title = if title.is_empty() {
        format!("播放作品 - {}", aweme_id)
    } else {
        title
    };

    // 如果播放窗口已存在，直接复用并导航到新视频，避免异步 close 与重建同 label 窗口的竞态
    if let Some(existing) = app.get_webview_window("douyin-player") {
        existing
            .navigate(url)
            .map_err(|e| format!("切换视频地址失败: {e}"))?;
        let _ = existing.set_title(&window_title);
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, "douyin-player", WebviewUrl::External(url))
        .title(window_title)
        .inner_size(520.0, 860.0)
        .data_directory(profile_dir)
        .build()
        .map_err(|e| format!("打开视频播放窗口失败: {e}"))?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_data_paths,
            load_videos,
            save_videos,
            open_douyin_login_window,
            open_video_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
