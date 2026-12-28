use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

const PROXY_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

struct ProxyEntry {
    aweme_id: Option<String>,
    urls: Vec<String>,
    default_mime: String,
    cookie_header: Option<String>,
}

#[derive(Clone)]
pub struct MediaProxyState {
    inner: Arc<ProxyInner>,
}

struct ProxyInner {
    port: RwLock<Option<u16>>,
    token: String,
    counter: AtomicU64,
    entries: RwLock<HashMap<String, ProxyEntry>>,
    client: reqwest::Client,
    start_lock: tokio::sync::Mutex<()>,
}

impl MediaProxyState {
    pub fn new() -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(123456789);
        let token = format!("dpf{:x}", nanos);

        let client = reqwest::Client::builder()
            .user_agent(PROXY_USER_AGENT)
            .connect_timeout(Duration::from_secs(12))
            .build()
            .expect("failed to build media proxy http client");

        Self {
            inner: Arc::new(ProxyInner {
                port: RwLock::new(None),
                token,
                counter: AtomicU64::new(1),
                entries: RwLock::new(HashMap::new()),
                client,
                start_lock: tokio::sync::Mutex::new(()),
            }),
        }
    }

    pub async fn ensure_started(&self) -> Result<u16, String> {
        if let Ok(guard) = self.inner.port.read() {
            if let Some(p) = *guard {
                return Ok(p);
            }
        }

        let _lock = self.inner.start_lock.lock().await;
        if let Ok(guard) = self.inner.port.read() {
            if let Some(p) = *guard {
                return Ok(p);
            }
        }

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("启动本地流式代理失败: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("获取本地代理端口失败: {e}"))?
            .port();

        if let Ok(mut guard) = self.inner.port.write() {
            *guard = Some(port);
        }

        let inner = Arc::clone(&self.inner);
        tokio::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((socket, _)) => {
                        let inner_clone = Arc::clone(&inner);
                        tokio::spawn(async move {
                            let _ = handle_connection(socket, inner_clone).await;
                        });
                    }
                    Err(_) => break,
                }
            }
        });

        Ok(port)
    }

    pub async fn register(
        &self,
        aweme_id: Option<String>,
        urls: Vec<String>,
        default_mime: &str,
        cookie_header: Option<String>,
    ) -> Result<String, String> {
        let port = self.ensure_started().await?;
        let seq = self.inner.counter.fetch_add(1, Ordering::Relaxed);
        let key = format!("m{seq}");

        if let Ok(mut map) = self.inner.entries.write() {
            // 防止长时间刷片内存无限增长，仅保留最近 400 个流映射
            if map.len() > 400 {
                let drop_before = seq.saturating_sub(200);
                map.retain(|k, _| {
                    k.strip_prefix('m')
                        .and_then(|n| n.parse::<u64>().ok())
                        .map(|n| n >= drop_before)
                        .unwrap_or(false)
                });
            }
            map.insert(
                key.clone(),
                ProxyEntry {
                    aweme_id,
                    urls,
                    default_mime: default_mime.to_string(),
                    cookie_header,
                },
            );
        }

        Ok(format!(
            "http://127.0.0.1:{port}/media/{}/{key}",
            self.inner.token
        ))
    }

    pub fn evict_aweme_ids(&self, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        if let Ok(mut map) = self.inner.entries.write() {
            map.retain(|_, entry| match &entry.aweme_id {
                Some(id) => !ids.iter().any(|target| target == id),
                None => true,
            });
        }
    }
}

async fn write_error(socket: &mut TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = socket.write_all(resp.as_bytes()).await;
}

async fn handle_connection(mut socket: TcpStream, inner: Arc<ProxyInner>) -> Result<(), ()> {
    let mut reader = BufReader::new(&mut socket);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).await.map_err(|_| ())? == 0 {
        return Ok(());
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("");
    let path = raw_path.split('?').next().unwrap_or("");

    let mut range_header: Option<String> = None;
    let mut line = String::new();
    for _ in 0..64 {
        line.clear();
        let n = reader.read_line(&mut line).await.map_err(|_| ())?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            }
        }
    }

    // 释放 BufReader 借用，直接写入 socket
    drop(reader);

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\nConnection: close\r\n\r\n";
        let _ = socket.write_all(resp.as_bytes()).await;
        return Ok(());
    }

    if method != "GET" && method != "HEAD" {
        write_error(&mut socket, "405 Method Not Allowed", "Method not allowed").await;
        return Ok(());
    }

    let expected_prefix = format!("/media/{}/", inner.token);
    let key = match path.strip_prefix(&expected_prefix) {
        Some(k) if !k.is_empty() => k.to_string(),
        _ => {
            write_error(&mut socket, "404 Not Found", "Not found").await;
            return Ok(());
        }
    };

    let found = {
        let map = inner.entries.read().map_err(|_| ())?;
        map.get(&key).map(|entry| {
            (
                entry.urls.clone(),
                entry.default_mime.clone(),
                entry.cookie_header.clone(),
            )
        })
    };
    let (urls, default_mime, cookie_header) = match found {
        Some(v) => v,
        None => {
            write_error(&mut socket, "404 Not Found", "Media key expired").await;
            return Ok(());
        }
    };

    let mut upstream_resp: Option<reqwest::Response> = None;
    for url in &urls {
        let host_raw = url.split('/').nth(2).unwrap_or("unknown");
        let host = host_raw.split(':').next().unwrap_or(host_raw).to_ascii_lowercase();
        let mut req = inner
            .client
            .get(url)
            .header("Referer", "https://www.douyin.com/")
            .header("Accept", "*/*");

        if let Some(ref cookie) = cookie_header {
            let is_douyin_host = host == "douyin.com"
                || host.ends_with(".douyin.com")
                || host == "iesdouyin.com"
                || host.ends_with(".iesdouyin.com");
            if !cookie.is_empty() && is_douyin_host {
                req = req.header("Cookie", cookie);
            }
        }

        if let Some(ref rng) = range_header {
            req = req.header("Range", rng);
        }

        if let Ok(resp) = req.send().await {
            let ct_low = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_ascii_lowercase();
            let bad_non_media = (default_mime.starts_with("video/") || default_mime.starts_with("audio/"))
                && (ct_low.contains("text/html")
                    || ct_low.contains("application/json")
                    || ct_low.contains("text/plain"));
            if resp.status().is_success() && !bad_non_media {
                upstream_resp = Some(resp);
                break;
            }
        }
    }

    let mut resp = match upstream_resp {
        Some(r) => r,
        None => {
            write_error(&mut socket, "502 Bad Gateway", "Upstream media unavailable").await;
            return Ok(());
        }
    };

    let status_code = resp.status();
    let status_line = format!(
        "{} {}",
        status_code.as_u16(),
        status_code.canonical_reason().unwrap_or("OK")
    );

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty() && !s.contains("octet-stream"))
        .unwrap_or(&default_mime)
        .to_string();

    let content_length = resp
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let content_range = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let mut headers = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: {content_type}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nCache-Control: no-store\r\nConnection: close\r\n"
    );
    if let Some(cl) = content_length {
        headers.push_str(&format!("Content-Length: {cl}\r\n"));
    }
    if let Some(cr) = content_range {
        headers.push_str(&format!("Content-Range: {cr}\r\n"));
    }
    headers.push_str("\r\n");

    if socket.write_all(headers.as_bytes()).await.is_err() {
        return Ok(());
    }

    if method == "HEAD" {
        return Ok(());
    }

    // 纯内存逐块流式透传，零本地硬盘写入
    while let Ok(Some(chunk)) = resp.chunk().await {
        if socket.write_all(&chunk).await.is_err() {
            break;
        }
    }

    Ok(())
}
