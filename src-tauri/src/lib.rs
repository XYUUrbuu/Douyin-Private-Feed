mod scripts;

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::Semaphore;

/// 所有共享持久化 `douyin_webview_profile` 的 WebView2 必须使用完全一致的启动参数，
/// 否则 Windows Edge WebView2 会因同目录环境参数不一致报错。
pub(crate) const DOUYIN_WEBVIEW_ARGS: &str = "--autoplay-policy=no-user-gesture-required";

const DOUYIN_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractedVideo {
    pub aweme_id: String,
    pub title: String,
    pub cover_url: Option<String>,
    pub created_at: Option<String>,
    pub source: Option<String>,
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
}

#[derive(Debug, Clone, Serialize)]
pub struct CoverDownloaded {
    pub aweme_id: String,
    pub cover_local: String,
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

fn sanitize_aweme_id(aweme_id: &str) -> Result<String, String> {
    let trimmed = aweme_id.trim();
    if trimmed.is_empty() || !trimmed.chars().all(|c| c.is_ascii_digit()) {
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

async fn download_single_cover(
    client: &reqwest::Client,
    covers_dir: &Path,
    aweme_id: &str,
    cover_url: &str,
) -> Result<(String, bool), String> {
    let clean_id = sanitize_aweme_id(aweme_id)?;
    let rel_path = format!("covers/{clean_id}.jpg");
    let dest = covers_dir.join(format!("{clean_id}.jpg"));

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

    let resp = client
        .get(trimmed_url)
        .header("Referer", "https://www.douyin.com/")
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

    let tmp_path = covers_dir.join(format!("{clean_id}.jpg.tmp"));
    fs::write(&tmp_path, &bytes).map_err(|e| format!("写入临时封面文件失败: {e}"))?;
    fs::rename(&tmp_path, &dest).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("保存封面文件失败: {e}")
    })?;

    Ok((rel_path, false))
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
    let (_, videos_file, covers_dir, _) = ensure_app_dirs(&app)?;
    if !videos_file.exists() {
        return Ok(Vec::new());
    }
    let content =
        fs::read_to_string(&videos_file).map_err(|e| format!("读取 videos.json 失败: {e}"))?;
    let mut videos: Vec<VideoItem> =
        serde_json::from_str(&content).map_err(|e| format!("解析 videos.json 失败: {e}"))?;

    // 自动校验本地封面是否存在，避免手动清理缓存后出现失效路径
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
    }

    Ok(videos)
}

#[tauri::command]
fn save_videos(app: AppHandle, videos: Vec<VideoItem>) -> Result<(), String> {
    let (data_dir, videos_file, _, _) = ensure_app_dirs(&app)?;
    let content =
        serde_json::to_string_pretty(&videos).map_err(|e| format!("序列化视频列表失败: {e}"))?;
    let tmp_file = data_dir.join("videos.json.tmp");
    fs::write(&tmp_file, content).map_err(|e| format!("写入临时索引失败: {e}"))?;
    fs::rename(&tmp_file, &videos_file).map_err(|e| {
        let _ = fs::remove_file(&tmp_file);
        format!("保存 videos.json 失败: {e}")
    })?;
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
async fn open_douyin_login_window(app: AppHandle) -> Result<(), String> {
    ensure_douyin_login_window(&app, "https://www.douyin.com/", false).await
}

/// 打开（或直接导航到）抖音「我的 -> 私密作品」页面，供 M2 半自动提取使用
#[tauri::command]
async fn open_douyin_private_page(app: AppHandle) -> Result<(), String> {
    ensure_douyin_login_window(&app, "https://www.douyin.com/user/self?showTab=private", true).await
}

/// 从已打开的抖音内置窗口提取当前页面已加载的作品列表（DOM + React Fiber + 被动滚动缓存）
#[tauri::command]
async fn extract_videos_from_login_window(app: AppHandle) -> Result<ExtractResult, String> {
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

/// 下载单条作品封面到本地 covers/{aweme_id}.jpg（不下载视频本体）
#[tauri::command]
async fn download_cover(
    app: AppHandle,
    aweme_id: String,
    cover_url: String,
) -> Result<String, String> {
    let (_, _, covers_dir, _) = ensure_app_dirs(&app)?;
    let client = build_cover_http_client()?;
    let (rel_path, _) = download_single_cover(&client, &covers_dir, &aweme_id, &cover_url).await?;
    Ok(rel_path)
}

/// 批量缓存封面到本地 covers/ 目录，控制并发为 4 并实时向前端推送进度事件
#[tauri::command]
async fn download_covers_batch(
    app: AppHandle,
    items: Vec<CoverTask>,
) -> Result<CoverBatchResult, String> {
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

        handles.push(tokio::spawn(async move {
            let _permit = sem.acquire().await.ok();
            let res =
                download_single_cover(&client, &covers_dir, &task.aweme_id, &task.cover_url).await;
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
            (task.aweme_id, res)
        }));
    }

    let mut downloaded = Vec::new();
    let mut failed = Vec::new();
    let mut skipped = 0usize;

    for handle in handles {
        match handle.await {
            Ok((aweme_id, Ok((cover_local, was_skipped)))) => {
                if was_skipped {
                    skipped += 1;
                }
                downloaded.push(CoverDownloaded {
                    aweme_id,
                    cover_local,
                });
            }
            Ok((aweme_id, Err(_))) => {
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

/// 删除单条作品的本地封面缓存（供后续作品清理使用）
#[tauri::command]
fn delete_video_cover(app: AppHandle, aweme_id: String) -> Result<(), String> {
    let (_, _, covers_dir, _) = ensure_app_dirs(&app)?;
    let clean_id = sanitize_aweme_id(&aweme_id)?;
    let dest = covers_dir.join(format!("{clean_id}.jpg"));
    if dest.exists() {
        fs::remove_file(&dest).map_err(|e| format!("删除本地封面失败: {e}"))?;
    }
    Ok(())
}

/// 使用同一份持久化登录态打开指定私密视频进行独立窗口播放（向后兼容 M1 入口）
#[tauri::command]
async fn open_video_window(
    app: AppHandle,
    aweme_id: String,
    title: String,
) -> Result<(), String> {
    let (_, _, _, profile_dir) = ensure_app_dirs(&app)?;
    let clean_id = sanitize_aweme_id(&aweme_id)?;
    let video_url_str = format!("https://www.douyin.com/video/{}", clean_id);
    let url = Url::parse(&video_url_str).map_err(|e| e.to_string())?;

    let window_title = if title.is_empty() {
        format!("播放作品 - {}", clean_id)
    } else {
        title
    };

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
        .additional_browser_args(DOUYIN_WEBVIEW_ARGS)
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
            open_douyin_private_page,
            extract_videos_from_login_window,
            download_cover,
            download_covers_batch,
            delete_video_cover,
            open_video_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
