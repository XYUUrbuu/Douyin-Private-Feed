use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use reqwest::Url;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

const PROXY_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

struct ProxyEntry {
    aweme_id: Option<String>,
    urls: Vec<String>,
    default_mime: String,
    cookie_header: Option<String>,
    referer: String,
    cookie_domains: Vec<String>,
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
        referer: &str,
        cookie_domains: Vec<String>,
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
                    referer: referer.to_string(),
                    cookie_domains,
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

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for &b in input.as_bytes() {
        let safe = matches!(
            b,
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~'
        );
        if safe {
            out.push(b as char);
        } else {
            out.push('%');
            let hi = b >> 4;
            let lo = b & 0x0f;
            out.push(if hi < 10 { (b'0' + hi) as char } else { (b'A' + hi - 10) as char });
            out.push(if lo < 10 { (b'0' + lo) as char } else { (b'A' + lo - 10) as char });
        }
    }
    out
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                if i + 2 >= bytes.len() {
                    return None;
                }
                let hi = (bytes[i + 1] as char).to_digit(16)?;
                let lo = (bytes[i + 2] as char).to_digit(16)?;
                out.push(((hi << 4) | lo) as u8);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn extract_query_param(raw_query: &str, name: &str) -> Option<String> {
    for pair in raw_query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == name {
                return percent_decode(v);
            }
        }
    }
    None
}

fn host_matches_domains(host: &str, domains: &[String]) -> bool {
    let lower = host.to_ascii_lowercase();
    for d in domains {
        let dom = d.trim().trim_start_matches('.').to_ascii_lowercase();
        if dom.is_empty() {
            continue;
        }
        if lower == dom || lower.ends_with(&format!(".{dom}")) {
            return true;
        }
    }
    false
}

fn is_hls_manifest(url: &str, content_type: &str, default_mime: &str) -> bool {
    let ct_low = content_type.to_ascii_lowercase();
    let dm_low = default_mime.to_ascii_lowercase();
    if ct_low.contains("mpegurl") || dm_low.contains("mpegurl") {
        return true;
    }
    let path_only = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    path_only.ends_with(".m3u8")
}

fn rewrite_m3u8_manifest(manifest: &str, base_url: &Url, proxy_hls_prefix: &str) -> String {
    let mut out = String::with_capacity(manifest.len() + 256);

    for raw_line in manifest.lines() {
        let line = raw_line.trim_end_matches('\r');
        let trimmed = line.trim();

        if trimmed.is_empty() {
            out.push_str("\n");
            continue;
        }

        if trimmed.starts_with('#') {
            // 重写 #EXT-X-KEY / #EXT-X-MAP / #EXT-X-MEDIA 等标签内的 URI="..."
            if let Some(rewritten) = rewrite_tag_uri_attr(line, base_url, proxy_hls_prefix) {
                out.push_str(&rewritten);
            } else {
                out.push_str(line);
            }
            out.push('\n');
            continue;
        }

        if let Ok(resolved) = base_url.join(trimmed) {
            let s = resolved.as_str();
            if s.starts_with("http://") || s.starts_with("https://") {
                out.push_str(proxy_hls_prefix);
                out.push_str(&percent_encode(s));
                out.push('\n');
                continue;
            }
        }

        out.push_str(line);
        out.push('\n');
    }

    out
}

fn rewrite_tag_uri_attr(line: &str, base_url: &Url, proxy_hls_prefix: &str) -> Option<String> {
    let marker = "URI=\"";
    let start_idx = line.find(marker)?;
    let val_start = start_idx + marker.len();
    let rest = &line[val_start..];
    let end_rel = rest.find('"')?;
    let raw_uri = &rest[..end_rel];
    let resolved = base_url.join(raw_uri.trim()).ok()?;
    let resolved_str = resolved.as_str();
    if !resolved_str.starts_with("http://") && !resolved_str.starts_with("https://") {
        return None;
    }

    let mut rebuilt = String::with_capacity(line.len() + proxy_hls_prefix.len() + 64);
    rebuilt.push_str(&line[..val_start]);
    rebuilt.push_str(proxy_hls_prefix);
    rebuilt.push_str(&percent_encode(resolved_str));
    rebuilt.push_str(&rest[end_rel..]);
    Some(rebuilt)
}

async fn write_error(socket: &mut TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = socket.write_all(resp.as_bytes()).await;
}

async fn fetch_upstream(
    client: &reqwest::Client,
    url: &str,
    referer: &str,
    cookie_header: Option<&str>,
    cookie_domains: &[String],
    range_header: Option<&str>,
    default_mime: &str,
) -> Option<reqwest::Response> {
    let host_raw = url.split('/').nth(2).unwrap_or("unknown");
    let host = host_raw.split(':').next().unwrap_or(host_raw);

    let mut req = client.get(url).header("Accept", "*/*");
    if !referer.is_empty() {
        req = req.header("Referer", referer);
    }

    if let Some(cookie) = cookie_header {
        if !cookie.is_empty() && host_matches_domains(host, cookie_domains) {
            req = req.header("Cookie", cookie);
        }
    }

    if let Some(rng) = range_header {
        req = req.header("Range", rng);
    }

    if let Ok(resp) = req.send().await {
        let ct_low = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        let expecting_hls = is_hls_manifest(url, &ct_low, default_mime);
        let bad_non_media = !expecting_hls
            && (default_mime.starts_with("video/") || default_mime.starts_with("audio/"))
            && (ct_low.contains("text/html")
                || ct_low.contains("application/json")
                || ct_low.contains("text/plain"));
        if resp.status().is_success() && !bad_non_media {
            return Some(resp);
        }
    }
    None
}

async fn handle_connection(mut socket: TcpStream, inner: Arc<ProxyInner>) -> Result<(), ()> {
    let mut reader = BufReader::new(&mut socket);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).await.map_err(|_| ())? == 0 {
        return Ok(());
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("");
    let (path, raw_query) = match raw_target.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (raw_target, None),
    };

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

    let media_prefix = format!("/media/{}/", inner.token);
    let hls_prefix = format!("/hls/{}/", inner.token);

    let (key, explicit_hls_url) = if let Some(k) = path.strip_prefix(&media_prefix) {
        if k.is_empty() {
            write_error(&mut socket, "404 Not Found", "Not found").await;
            return Ok(());
        }
        (k.to_string(), None)
    } else if let Some(k) = path.strip_prefix(&hls_prefix) {
        if k.is_empty() {
            write_error(&mut socket, "404 Not Found", "Not found").await;
            return Ok(());
        }
        let target_url = raw_query
            .and_then(|q| extract_query_param(q, "u"))
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"));
        match target_url {
            Some(u) => (k.to_string(), Some(u)),
            None => {
                write_error(&mut socket, "400 Bad Request", "Invalid HLS target").await;
                return Ok(());
            }
        }
    } else {
        write_error(&mut socket, "404 Not Found", "Not found").await;
        return Ok(());
    };

    let found = {
        let map = inner.entries.read().map_err(|_| ())?;
        map.get(&key).map(|entry| {
            (
                entry.urls.clone(),
                entry.default_mime.clone(),
                entry.cookie_header.clone(),
                entry.referer.clone(),
                entry.cookie_domains.clone(),
            )
        })
    };
    let (urls, default_mime, cookie_header, referer, cookie_domains) = match found {
        Some(v) => v,
        None => {
            write_error(&mut socket, "404 Not Found", "Media key expired").await;
            return Ok(());
        }
    };

    let candidate_urls: Vec<String> = match explicit_hls_url {
        Some(u) => vec![u],
        None => urls,
    };

    let mut chosen_url = String::new();
    let mut upstream_resp: Option<reqwest::Response> = None;
    for url in &candidate_urls {
        let effective_mime = if path.starts_with(&hls_prefix) {
            if url.split('?').next().unwrap_or(url).to_ascii_lowercase().ends_with(".m3u8") {
                "application/vnd.apple.mpegurl"
            } else {
                "application/octet-stream"
            }
        } else {
            default_mime.as_str()
        };
        let eff_range = if is_hls_manifest(url, "", effective_mime) {
            None
        } else {
            range_header.as_deref()
        };
        if let Some(resp) = fetch_upstream(
            &inner.client,
            url,
            &referer,
            cookie_header.as_deref(),
            &cookie_domains,
            eff_range,
            effective_mime,
        )
        .await
        {
            chosen_url = url.clone();
            upstream_resp = Some(resp);
            break;
        }
    }

    let mut resp = match upstream_resp {
        Some(r) => r,
        None => {
            write_error(&mut socket, "502 Bad Gateway", "Upstream media unavailable").await;
            return Ok(());
        }
    };

    let raw_ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    // 若为 HLS .m3u8 播放列表，在内存中将分片/子列表/密钥 URI 重写回本机代理（零落盘）
    if is_hls_manifest(&chosen_url, &raw_ct, &default_mime) {
        let final_url = resp.url().clone();
        let port = inner.port.read().ok().and_then(|g| *g).unwrap_or(0);
        let hls_base = format!("http://127.0.0.1:{port}/hls/{}/{key}?u=", inner.token);

        if method == "HEAD" {
            let headers = "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl; charset=utf-8\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
            let _ = socket.write_all(headers.as_bytes()).await;
            return Ok(());
        }

        let body_text = match resp.text().await {
            Ok(t) => t,
            Err(_) => {
                write_error(&mut socket, "502 Bad Gateway", "Failed to read HLS manifest").await;
                return Ok(());
            }
        };
        let rewritten = rewrite_m3u8_manifest(&body_text, &final_url, &hls_base);
        let bytes = rewritten.as_bytes();
        let headers = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
            bytes.len()
        );
        if socket.write_all(headers.as_bytes()).await.is_ok() {
            let _ = socket.write_all(bytes).await;
        }
        return Ok(());
    }

    let status_code = resp.status();
    let status_line = format!(
        "{} {}",
        status_code.as_u16(),
        status_code.canonical_reason().unwrap_or("OK")
    );

    let fallback_mime = if path.starts_with(&hls_prefix) {
        let low = chosen_url.to_ascii_lowercase();
        if low.contains(".m4s") || low.contains(".mp4") {
            "video/mp4"
        } else if low.contains(".ts") {
            "video/mp2t"
        } else {
            "application/octet-stream"
        }
    } else {
        default_mime.as_str()
    };

    let content_type = if !raw_ct.is_empty() && !raw_ct.contains("octet-stream") {
        raw_ct
    } else {
        fallback_mime.to_string()
    };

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_encode_decode_roundtrip() {
        let raw = "https://cdn.xiaoheihe.cn/v/abc 123/seg_01.ts?a=1&b=2%203";
        let enc = percent_encode(raw);
        assert!(!enc.contains('?'));
        assert!(!enc.contains('&'));
        assert_eq!(percent_decode(&enc).as_deref(), Some(raw));
    }

    #[test]
    fn rewrites_relative_hls_segments_and_tag_uris() {
        let base = Url::parse("https://vod.xiaoheihe.cn/stream/720p/index.m3u8?auth=abc").unwrap();
        let manifest = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXT-X-MAP:URI=\"../init.mp4\"\n#EXTINF:4.0,\nseg001.ts\nhttps://other.cdn.com/seg002.ts?x=1\n";
        let prefix = "http://127.0.0.1:9999/hls/tok/m1?u=";
        let rewritten = rewrite_m3u8_manifest(manifest, &base, prefix);

        assert!(rewritten.contains(&format!(
            "URI=\"{prefix}{}\"",
            percent_encode("https://vod.xiaoheihe.cn/stream/720p/key.bin")
        )));
        assert!(rewritten.contains(&format!(
            "URI=\"{prefix}{}\"",
            percent_encode("https://vod.xiaoheihe.cn/stream/init.mp4")
        )));
        assert!(rewritten.contains(&format!(
            "{prefix}{}",
            percent_encode("https://vod.xiaoheihe.cn/stream/720p/seg001.ts")
        )));
        assert!(rewritten.contains(&format!(
            "{prefix}{}",
            percent_encode("https://other.cdn.com/seg002.ts?x=1")
        )));
    }
}
