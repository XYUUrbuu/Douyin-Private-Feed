(function () {
  if (window.__DPF_HEYBOX_RESOLVER_INSTALLED__) return;
  window.__DPF_HEYBOX_RESOLVER_INSTALLED__ = true;

  const cache = (window.__DPF_RESOLVED_MAP__ = window.__DPF_RESOLVED_MAP__ || {});
  let sigSeq = 0;
  let trackedRawId = null;
  let trackedSince = 0;
  const interceptedMediaByTarget = new Map();

  // 彻底静音并阻止后台解析窗口播放任何声音
  try {
    HTMLMediaElement.prototype.play = function () {
      try {
        this.muted = true;
        this.volume = 0;
        this.pause();
      } catch (_) {}
      return Promise.resolve();
    };
  } catch (_) {}

  function notifyResolved(fullId, payload) {
    try {
      sigSeq += 1;
      document.title = "__DPF_RES__:" + fullId + ":" + Date.now() + ":" + sigSeq;
    } catch (_) {}
    try {
      if (
        payload &&
        window.__DPF_RESOLVER_NATIVE__ &&
        typeof window.__DPF_RESOLVER_NATIVE__.onResolved === "function"
      ) {
        window.__DPF_RESOLVER_NATIVE__.onResolved(fullId, JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function normalizeHttpUrl(u) {
    if (typeof u !== "string") return null;
    const s = u.trim();
    if (s.startsWith("//")) return "https:" + s;
    if (s.startsWith("http://") || s.startsWith("https://")) return s;
    return null;
  }

  function isJunkMediaUrl(u) {
    if (typeof u !== "string") return true;
    const low = u.toLowerCase();
    if (!low.startsWith("http://") && !low.startsWith("https://")) return true;
    return (
      low.includes("avatar") ||
      low.includes("favicon") ||
      low.includes("logo") ||
      low.includes("placeholder") ||
      low.includes("empty_video") ||
      low.includes("login_guide") ||
      low.includes(".svg")
    );
  }

  function isVideoStreamUrl(u) {
    if (!u || isJunkMediaUrl(u)) return false;
    const path = u.split("?")[0].toLowerCase();
    return (
      path.endsWith(".m3u8") ||
      path.endsWith(".mp4") ||
      path.endsWith(".mov") ||
      path.endsWith(".webm") ||
      u.toLowerCase().includes(".m3u8?") ||
      u.toLowerCase().includes(".mp4?")
    );
  }

  function sortHeyboxVideoUrls(urls) {
    const score = (u) => {
      const low = u.toLowerCase();
      const path = low.split("?")[0];
      let s = path.endsWith(".mp4") ? 0 : path.endsWith(".m3u8") ? 1 : 2;
      if (low.includes("1080") || low.includes("hd") || low.includes("high") || low.includes("orig")) s -= 0.4;
      if (low.includes("360") || low.includes("sd") || low.includes("preview") || low.includes("low")) s += 0.5;
      return s;
    };
    const uniq = [];
    for (const u of urls) {
      const n = normalizeHttpUrl(u);
      if (n && !isJunkMediaUrl(n) && !uniq.includes(n)) uniq.push(n);
    }
    return uniq.sort((a, b) => score(a) - score(b));
  }

  function currentTargetRawId() {
    const m =
      location.href.match(/\/bbs\/(?:web\/)?link\/(\d{5,18})/) ||
      location.href.match(/\/app\/bbs\/link\/(\d{5,18})/) ||
      location.href.match(/[?&]link_id=(\d{5,18})/) ||
      location.href.match(/\/link\/(\d{5,18})/);
    const id = m ? m[1] : null;
    if (id && id !== trackedRawId) {
      trackedRawId = id;
      trackedSince = Date.now();
    }
    return id;
  }

  function commitResolved(rawId, videoUrls, imageUrls, meta) {
    if (!rawId) return null;
    const fullId = "heybox_" + rawId;
    const sortedVideos = sortHeyboxVideoUrls(videoUrls || []);
    const cleanImages = [];
    for (const img of imageUrls || []) {
      const n = normalizeHttpUrl(img);
      if (n && !isJunkMediaUrl(n) && !cleanImages.includes(n)) cleanImages.push(n);
    }

    if (sortedVideos.length === 0 && cleanImages.length === 0) return null;
    const isImages = sortedVideos.length === 0 && cleanImages.length > 0;

    const payload = {
      aweme_id: fullId,
      media_type: isImages ? "images" : "video",
      video_urls: isImages ? [] : sortedVideos.slice(0, 8),
      image_urls: isImages ? cleanImages : [],
      audio_urls: [],
      width: Number((meta && meta.width) || 0),
      height: Number((meta && meta.height) || 0),
      duration_ms: Number((meta && meta.duration_ms) || 0),
      title: String((meta && meta.title) || "").trim(),
      cover_url: normalizeHttpUrl(meta && meta.cover_url),
    };

    cache[fullId] = payload;
    notifyResolved(fullId, payload);
    return payload;
  }

  function parseRichBlocks(raw) {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === "string" && (raw.trim().startsWith("[") || raw.trim().startsWith("{"))) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.blocks)) return parsed.blocks;
      } catch (_) {}
    }
    return [];
  }

  function collectMediaFromLinkObject(obj, targetRawId) {
    if (!obj || typeof obj !== "object") return null;
    const rid = obj.link_id || obj.linkid || obj.linkId;
    if (rid && String(rid) !== String(targetRawId)) return null;

    const videoUrls = [];
    const imageUrls = [];
    let width = Number(obj.video_width || (obj.video && obj.video.width) || 0);
    let height = Number(obj.video_height || (obj.video && obj.video.height) || 0);
    let durationSec = Number(obj.video_duration || (obj.video && obj.video.duration) || 0);
    let coverUrl = obj.video_thumb || obj.video_cover || (obj.video && (obj.video.thumb || obj.video.cover)) || obj.cover || obj.thumb || null;
    const title = String(obj.title || obj.description || "").trim();

    function pushMaybeVideo(val) {
      if (typeof val === "string") {
        const n = normalizeHttpUrl(val);
        if (n && isVideoStreamUrl(n)) videoUrls.push(n);
      } else if (Array.isArray(val)) {
        val.forEach(pushMaybeVideo);
      } else if (val && typeof val === "object") {
        for (const k of ["url", "src", "play_url", "playUrl", "video_url", "videoUrl", "m3u8_url", "mp4_url", "hd_url", "sd_url", "origin_url", "default_url"]) {
          if (val[k]) pushMaybeVideo(val[k]);
        }
        if (!width && val.width) width = Number(val.width) || 0;
        if (!height && val.height) height = Number(val.height) || 0;
        if (!durationSec && val.duration) durationSec = Number(val.duration) || 0;
        if (!coverUrl && (val.thumb || val.cover || val.poster)) coverUrl = val.thumb || val.cover || val.poster;
      }
    }

    for (const k of ["video_url", "videoUrl", "video_hd_url", "video_sd_url", "video_m3u8", "m3u8_url", "mp4_url", "play_url", "playUrl", "video", "videos", "media", "video_info"]) {
      if (obj[k]) pushMaybeVideo(obj[k]);
    }

    const blocks = parseRichBlocks(obj.text || obj.content || obj.body);
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      const t = String(b.type || "").toLowerCase();
      if (t === "video" || b.video_url || b.m3u8_url || b.play_url) {
        pushMaybeVideo(b);
      } else if (typeof b.url === "string" && isVideoStreamUrl(b.url)) {
        pushMaybeVideo(b.url);
      } else if (t === "img" || t === "image") {
        const u = normalizeHttpUrl(b.url || b.original || b.src || b.thumb);
        if (u) imageUrls.push(u);
      }
    }

    for (const imgField of [obj.imgs, obj.images]) {
      if (Array.isArray(imgField)) {
        for (const it of imgField) {
          const u = typeof it === "string" ? it : (it && (it.url || it.original || it.src || it.thumb));
          if (u) imageUrls.push(u);
        }
      }
    }

    const durationMs = durationSec > 10000 ? Math.round(durationSec) : Math.round(durationSec * 1000);
    return commitResolved(targetRawId, videoUrls, imageUrls, {
      width,
      height,
      duration_ms: durationMs,
      title,
      cover_url: coverUrl,
    });
  }

  function walkDetailJson(obj, targetRawId, depth) {
    if (!obj || typeof obj !== "object" || depth > 7 || !targetRawId) return;
    if (Array.isArray(obj)) {
      for (const el of obj) {
        walkDetailJson(el, targetRawId, depth + 1);
        if (cache["heybox_" + targetRawId]) return;
      }
      return;
    }

    const rid = obj.link_id || obj.linkid || obj.linkId;
    if (rid && String(rid) === String(targetRawId)) {
      const res = collectMediaFromLinkObject(obj, targetRawId);
      if (res) return;
    }

    for (const k of ["result", "data", "link", "detail", "post", "article", "links"]) {
      if (obj[k] && typeof obj[k] === "object") {
        walkDetailJson(obj[k], targetRawId, depth + 1);
        if (cache["heybox_" + targetRawId]) return;
      }
    }
  }

  function recordInterceptedStreamUrl(rawUrl) {
    const targetRawId = currentTargetRawId();
    if (!targetRawId) return;
    const n = normalizeHttpUrl(rawUrl);
    if (!n || !isVideoStreamUrl(n)) return;
    const list = interceptedMediaByTarget.get(targetRawId) || [];
    if (!list.includes(n)) list.push(n);
    interceptedMediaByTarget.set(targetRawId, list);
    if (!cache["heybox_" + targetRawId]) {
      commitResolved(targetRawId, list, [], { title: document.title || "" });
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
      if (isVideoStreamUrl(reqUrl)) {
        recordInterceptedStreamUrl(reqUrl);
      }
      const resp = await origFetch.apply(this, args);
      try {
        if (reqUrl && reqUrl.toLowerCase().includes("xiaoheihe.cn") && !reqUrl.includes("/comment")) {
          resp
            .clone()
            .json()
            .then((json) => {
              const targetRawId = currentTargetRawId();
              if (targetRawId) walkDetailJson(json, targetRawId, 0);
            })
            .catch(() => {});
        }
      } catch (_) {}
      return resp;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__dpf_hb_r_url = typeof url === "string" ? url : String(url || "");
    if (isVideoStreamUrl(this.__dpf_hb_r_url)) {
      recordInterceptedStreamUrl(this.__dpf_hb_r_url);
    }
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    try {
      const u = this.__dpf_hb_r_url || "";
      if (u.toLowerCase().includes("xiaoheihe.cn") && !u.includes("/comment")) {
        this.addEventListener("load", function () {
          try {
            const targetRawId = currentTargetRawId();
            if (!targetRawId) return;
            if (this.responseType === "" || this.responseType === "text") {
              walkDetailJson(JSON.parse(this.responseText), targetRawId, 0);
            } else if (this.responseType === "json" && this.response) {
              walkDetailJson(this.response, targetRawId, 0);
            }
          } catch (_) {}
        });
      }
    } catch (_) {}
    return origSend.apply(this, args);
  };

  function scanDomFallback() {
    const targetRawId = currentTargetRawId();

    try {
      document.querySelectorAll("video, audio").forEach((m) => {
        m.muted = true;
        m.volume = 0;
        if (!m.paused) m.pause();
      });
    } catch (_) {}

    if (!targetRawId) return;
    const fullId = "heybox_" + targetRawId;
    if (cache[fullId]) return;

    try {
      if (window.__NUXT__) walkDetailJson(window.__NUXT__, targetRawId, 0);
      if (!cache[fullId] && window.__INITIAL_STATE__) walkDetailJson(window.__INITIAL_STATE__, targetRawId, 0);
      if (cache[fullId]) return;
    } catch (_) {}

    const hinted = interceptedMediaByTarget.get(targetRawId);
    if (hinted && hinted.length > 0) {
      commitResolved(targetRawId, hinted, [], { title: document.title || "" });
      return;
    }

    if (Date.now() - trackedSince < 2200) return;
    try {
      const urls = [];
      let mainVideo = null;
      document.querySelectorAll("video, video source").forEach((el) => {
        if (el.tagName === "VIDEO" && !mainVideo) mainVideo = el;
        const s = el.getAttribute("src") || el.currentSrc || "";
        if (s && !s.startsWith("blob:") && isVideoStreamUrl(s)) {
          if (!urls.includes(s)) urls.push(s);
        }
      });
      if (urls.length > 0) {
        commitResolved(targetRawId, urls, [], {
          width: (mainVideo && mainVideo.videoWidth) || 0,
          height: (mainVideo && mainVideo.videoHeight) || 0,
          duration_ms:
            mainVideo && mainVideo.duration && Number.isFinite(mainVideo.duration)
              ? Math.round(mainVideo.duration * 1000)
              : 0,
          title: document.title || "",
        });
      }
    } catch (_) {}
  }

  window.__DPF_GET_RESOLVED__ = function (id) {
    if (!cache[id]) scanDomFallback();
    const hit = cache[id];
    if (hit && String(hit.aweme_id) === String(id)) return hit;
    return null;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanDomFallback);
  } else {
    scanDomFallback();
  }
  setInterval(scanDomFallback, 350);
})();
