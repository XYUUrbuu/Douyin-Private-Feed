(function () {
  if (window.__DPF_RESOLVER_INSTALLED__) return;
  window.__DPF_RESOLVER_INSTALLED__ = true;

  const cache = (window.__DPF_RESOLVED_MAP__ = window.__DPF_RESOLVED_MAP__ || {});
  let sigSeq = 0;

  // 彻底静音并阻止后台解析 WebView 播放任何声音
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

  function notifyResolved(awemeId, payload) {
    try {
      if (
        window.__DPF_RESOLVER_NATIVE__ &&
        typeof window.__DPF_RESOLVER_NATIVE__.onResolved === "function"
      ) {
        window.__DPF_RESOLVER_NATIVE__.onResolved(awemeId, JSON.stringify(payload));
      }
    } catch (_) {}
    try {
      sigSeq += 1;
      document.title = "__DPF_RES__:" + awemeId + ":" + Date.now() + ":" + sigSeq;
    } catch (_) {}
  }

  function cleanUrls(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const u of list) {
      if (typeof u === "string" && (u.startsWith("http://") || u.startsWith("https://"))) {
        if (!out.includes(u)) out.push(u);
      }
    }
    return out;
  }

  function sortVideoUrls(urls) {
    const score = (u) => {
      if (u.includes("douyinvod.com") || u.includes("bytevcloudcdn.com")) return 0;
      if (u.includes("snssdk.com") || u.includes("amemv.com")) return 1;
      return 2;
    };
    return [...urls].sort((a, b) => score(a) - score(b));
  }

  function extractFromAwemeDetail(item) {
    if (!item || typeof item !== "object") return null;
    const rawId = item.aweme_id || item.awemeId;
    if (!rawId) return null;
    const awemeId = String(rawId).trim();
    if (!/^\d{15,22}$/.test(awemeId)) return null;

    const title = String(item.desc || item.title || "").trim();
    const durationMs = Number(item.duration || (item.video && item.video.duration) || 0);

    const rawImages = Array.isArray(item.images) ? item.images : [];
    const imageUrls = [];
    for (const img of rawImages) {
      const candidates = cleanUrls((img && (img.url_list || img.urlList)) || []);
      const best =
        candidates.find((u) => !u.includes(".heic") && !u.includes("tplv-dy-water")) ||
        candidates.find((u) => !u.includes(".heic")) ||
        candidates[0];
      if (best) imageUrls.push(best);
    }

    const audioUrls = cleanUrls(
      (item.music && item.music.play_url && item.music.play_url.url_list) ||
        (item.music && item.music.playUrl && item.music.playUrl.urlList) ||
        (item.music && item.music.play_url && item.music.play_url.urlList) ||
        []
    );

    const video = item.video || {};
    const h264Urls = [];
    const otherUrls = [];

    const rawBitRates = video.bit_rate || video.bitRate;
    const bitRates = Array.isArray(rawBitRates) ? [...rawBitRates] : [];
    bitRates.sort(
      (a, b) => Number((b && (b.bit_rate || b.bitRate)) || 0) - Number((a && (a.bit_rate || a.bitRate)) || 0)
    );

    for (const br of bitRates) {
      const addr = br && (br.play_addr || br.playAddr);
      const urls = cleanUrls((addr && (addr.url_list || addr.urlList)) || []);
      const isHevc =
        Number((br && (br.is_bytevc1 !== undefined ? br.is_bytevc1 : br.isBytevc1)) || 0) === 1 ||
        Number((br && br.is_h265) || 0) === 1 ||
        String((br && br.gear_name) || "").toLowerCase().includes("bytevc1");
      if (isHevc) {
        otherUrls.push(...urls);
      } else {
        h264Urls.push(...urls);
      }
    }

    const playAddrH264 = cleanUrls(
      (video.play_addr_h264 && video.play_addr_h264.url_list) ||
        (video.playAddrH264 && video.playAddrH264.urlList) ||
        []
    );
    const playAddr = cleanUrls(
      (video.play_addr && video.play_addr.url_list) ||
        (video.playAddr && video.playAddr.urlList) ||
        []
    );
    const playApi =
      typeof video.playApi === "string" && video.playApi.startsWith("http")
        ? [video.playApi]
        : [];

    const mergedVideoUrls = [];
    for (const u of [
      ...sortVideoUrls(h264Urls),
      ...sortVideoUrls(playAddrH264),
      ...sortVideoUrls(playAddr),
      ...sortVideoUrls(otherUrls),
      ...playApi,
    ]) {
      if (!mergedVideoUrls.includes(u)) mergedVideoUrls.push(u);
    }

    const awemeType = Number(item.aweme_type !== undefined ? item.aweme_type : item.awemeType);
    const isImagePost =
      imageUrls.length > 0 && (awemeType === 68 || mergedVideoUrls.length === 0);

    if (!isImagePost && mergedVideoUrls.length === 0 && imageUrls.length === 0) {
      return null;
    }

    const coverList = cleanUrls(
      (video.cover && video.cover.url_list) ||
        (video.cover && video.cover.urlList) ||
        (video.origin_cover && video.origin_cover.url_list) ||
        []
    );

    const payload = {
      aweme_id: awemeId,
      media_type: isImagePost ? "images" : "video",
      video_urls: isImagePost ? [] : mergedVideoUrls.slice(0, 8),
      image_urls: isImagePost ? imageUrls : [],
      audio_urls: isImagePost ? audioUrls.slice(0, 4) : [],
      width: Number(video.width || 0),
      height: Number(video.height || 0),
      duration_ms: durationMs,
      title,
      cover_url: coverList.find((u) => !u.includes(".heic")) || coverList[0] || null,
    };

    cache[awemeId] = payload;
    notifyResolved(awemeId, payload);
    return payload;
  }

  function walkAndExtract(obj, targetId, depth) {
    if (!obj || typeof obj !== "object" || depth > 7) return;
    if (Array.isArray(obj)) {
      for (const el of obj) {
        if (el && typeof el === "object") {
          const id = String(el.aweme_id || el.awemeId || "");
          if (id && (!targetId || id === targetId) && (el.video || el.images)) {
            extractFromAwemeDetail(el);
          } else {
            walkAndExtract(el, targetId, depth + 1);
          }
        }
      }
      return;
    }

    const id = String(obj.aweme_id || obj.awemeId || "");
    if (id && (!targetId || id === targetId) && (obj.video || obj.images)) {
      extractFromAwemeDetail(obj);
      return;
    }

    if (obj.aweme_detail) {
      extractFromAwemeDetail(obj.aweme_detail);
      return;
    }
    if (obj.awemeDetail) {
      extractFromAwemeDetail(obj.awemeDetail);
      return;
    }

    for (const key of Object.keys(obj)) {
      if (
        key === "aweme_list" ||
        key === "awemeList" ||
        key === "loaderData" ||
        key === "data" ||
        key === "aweme" ||
        key === "detail"
      ) {
        walkAndExtract(obj[key], targetId, depth + 1);
      }
    }
  }

  function currentTargetId() {
    const m =
      location.href.match(/\/video\/(\d{15,22})/) ||
      location.href.match(/\/note\/(\d{15,22})/) ||
      location.href.match(/modal_id=(\d{15,22})/);
    return m ? m[1] : null;
  }

  function inspectNetworkJson(json, reqUrl) {
    try {
      const targetId = currentTargetId();
      if (json && json.aweme_detail) {
        extractFromAwemeDetail(json.aweme_detail);
        return;
      }
      if (json && Array.isArray(json.aweme_list)) {
        for (const item of json.aweme_list) {
          if (!targetId || String((item && (item.aweme_id || item.awemeId)) || "") === targetId) {
            extractFromAwemeDetail(item);
          }
        }
        return;
      }
      if (String(reqUrl || "").includes("detail")) {
        walkAndExtract(json, targetId, 0);
      }
    } catch (_) {}
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
        if (reqUrl.includes("/aweme/v1/web/aweme/")) {
          resp
            .clone()
            .json()
            .then((json) => inspectNetworkJson(json, reqUrl))
            .catch(() => {});
        }
      } catch (_) {}
      return resp;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__dpf_r_url = typeof url === "string" ? url : String(url || "");
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (this.__dpf_r_url && this.__dpf_r_url.includes("/aweme/v1/web/aweme/")) {
        this.addEventListener("load", function () {
          try {
            if (this.responseType === "" || this.responseType === "text") {
              inspectNetworkJson(JSON.parse(this.responseText), this.__dpf_r_url);
            } else if (this.responseType === "json" && this.response) {
              inspectNetworkJson(this.response, this.__dpf_r_url);
            }
          } catch (_) {}
        });
      }
    } catch (_) {}
    return origSend.apply(this, args);
  };

  function scanDomFallback() {
    const targetId = currentTargetId();
    if (!targetId || cache[targetId]) return;

    try {
      if (window._ROUTER_DATA) {
        walkAndExtract(window._ROUTER_DATA, targetId, 0);
        if (cache[targetId]) return;
      }
      const rd = document.getElementById("RENDER_DATA");
      if (rd && rd.textContent) {
        const parsed = JSON.parse(decodeURIComponent(rd.textContent));
        walkAndExtract(parsed, targetId, 0);
        if (cache[targetId]) return;
      }
    } catch (_) {}

    try {
      const urls = [];
      document.querySelectorAll("video, video source").forEach((el) => {
        const s = el.getAttribute("src") || el.currentSrc || "";
        if (s && s.startsWith("http") && !s.startsWith("blob:")) {
          if (!urls.includes(s)) urls.push(s);
        }
      });
      if (urls.length > 0) {
        const v = document.querySelector("video");
        const payload = {
          aweme_id: targetId,
          media_type: "video",
          video_urls: sortVideoUrls(urls),
          image_urls: [],
          audio_urls: [],
          width: (v && v.videoWidth) || 0,
          height: (v && v.videoHeight) || 0,
          duration_ms: v && v.duration && Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : 0,
          title: "",
          cover_url: null,
        };
        cache[targetId] = payload;
        notifyResolved(targetId, payload);
      }
    } catch (_) {}

    try {
      document.querySelectorAll("video, audio").forEach((m) => {
        m.muted = true;
        m.volume = 0;
        if (!m.paused) m.pause();
      });
    } catch (_) {}
  }

  window.__DPF_GET_RESOLVED__ = function (id) {
    if (!cache[id]) scanDomFallback();
    return cache[id] || null;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanDomFallback);
  } else {
    scanDomFallback();
  }
  setInterval(scanDomFallback, 300);
})();
