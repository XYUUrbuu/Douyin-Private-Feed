(function () {
  if (window.__DPF_RESOLVER_INSTALLED__) return;
  window.__DPF_RESOLVER_INSTALLED__ = true;

  const cache = (window.__DPF_RESOLVED_MAP__ = window.__DPF_RESOLVED_MAP__ || {});
  let sigSeq = 0;
  let trackedTargetId = null;
  let trackedSince = 0;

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

  function isJunkMediaUrl(u) {
    if (typeof u !== "string") return true;
    const low = u.toLowerCase();
    if (!low.startsWith("http://") && !low.startsWith("https://")) return true;
    return (
      low.includes("bytednsdoc.com") ||
      low.includes("bytegoofy.com") ||
      low.includes("fe-static") ||
      low.includes("douyin_pc_client") ||
      low.includes("/obj/douyin-") ||
      low.includes("login_guide") ||
      low.includes("login-guide") ||
      low.includes("empty_video") ||
      low.includes("placeholder")
    );
  }

  function isTrustedDouyinVideoUrl(u) {
    if (isJunkMediaUrl(u)) return false;
    const low = u.toLowerCase();
    return (
      low.includes("douyinvod.com") ||
      low.includes("bytevcloudcdn.com") ||
      low.includes("zjcdn.com") ||
      low.includes("toutiaovod.com") ||
      low.includes("snssdk.com") ||
      low.includes("amemv.com") ||
      low.includes("video-web-cn.douyin.com") ||
      low.includes("/aweme/v1/play")
    );
  }

  function cleanUrls(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const u of list) {
      if (typeof u === "string" && !isJunkMediaUrl(u)) {
        if (!out.includes(u)) out.push(u);
      }
    }
    return out;
  }

  function sortVideoUrls(urls) {
    const score = (u) => {
      const low = u.toLowerCase();
      if (
        low.includes("douyinvod.com") ||
        low.includes("bytevcloudcdn.com") ||
        low.includes("zjcdn.com") ||
        low.includes("toutiaovod.com")
      ) {
        return 0;
      }
      if (low.includes("snssdk.com") || low.includes("amemv.com")) return 1;
      if (low.includes("video-web-cn.douyin.com")) return 2;
      return 3;
    };
    return [...urls].sort((a, b) => score(a) - score(b));
  }

  function currentTargetId() {
    const m =
      location.href.match(/\/video\/(\d{15,22})/) ||
      location.href.match(/\/note\/(\d{15,22})/) ||
      location.href.match(/modal_id=(\d{15,22})/);
    const id = m ? m[1] : null;
    if (id && id !== trackedTargetId) {
      trackedTargetId = id;
      trackedSince = Date.now();
    }
    return id;
  }

  function extractFromAwemeDetail(item, expectedId, sourceTag) {
    if (!item || typeof item !== "object") return null;
    const rawId = item.aweme_id || item.awemeId;
    if (!rawId) return null;
    const awemeId = String(rawId).trim();
    if (!/^\d{15,22}$/.test(awemeId)) return null;
    // 严格校验必须与当前目标作品 ID 一致，杜绝把推荐/关联/广告视频错当成当前作品
    if (expectedId && awemeId !== expectedId) return null;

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
      const dataSize = Number((addr && (addr.data_size || addr.dataSize)) || 0);
      if (dataSize > 0 && dataSize < 8192) continue;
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
      typeof video.playApi === "string" && !isJunkMediaUrl(video.playApi)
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
      _source: sourceTag || "detail",
    };

    cache[awemeId] = payload;
    notifyResolved(awemeId, payload);
    return payload;
  }

  function walkAndExtract(obj, targetId, depth, sourceTag) {
    if (!obj || typeof obj !== "object" || depth > 7 || !targetId) return;
    if (Array.isArray(obj)) {
      for (const el of obj) {
        if (el && typeof el === "object") {
          const id = String(el.aweme_id || el.awemeId || "");
          if (id === targetId && (el.video || el.images)) {
            extractFromAwemeDetail(el, targetId, sourceTag);
            return;
          } else {
            walkAndExtract(el, targetId, depth + 1, sourceTag);
          }
        }
      }
      return;
    }

    const id = String(obj.aweme_id || obj.awemeId || "");
    if (id === targetId && (obj.video || obj.images)) {
      extractFromAwemeDetail(obj, targetId, sourceTag);
      return;
    }

    if (obj.aweme_detail) {
      extractFromAwemeDetail(obj.aweme_detail, targetId, sourceTag);
      return;
    }
    if (obj.awemeDetail) {
      extractFromAwemeDetail(obj.awemeDetail, targetId, sourceTag);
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
        walkAndExtract(obj[key], targetId, depth + 1, sourceTag);
      }
    }
  }

  function isDetailApiUrl(reqUrl) {
    if (!reqUrl) return false;
    const s = String(reqUrl);
    if (!s.includes("/aweme/v1/web/")) return false;
    // 严格排除推荐流/相关推荐/热门流，避免抓错其它作品
    if (
      s.includes("/aweme/related") ||
      s.includes("/aweme/feed") ||
      s.includes("/tab/feed") ||
      s.includes("/module/feed") ||
      s.includes("/channel/feed") ||
      s.includes("/aweme/favorite") ||
      s.includes("/general/search")
    ) {
      return false;
    }
    return (
      s.includes("/aweme/detail") ||
      s.includes("/aweme/post") ||
      s.includes("/aweme/private")
    );
  }

  function inspectNetworkJson(json, reqUrl) {
    try {
      const targetId = currentTargetId();
      if (!targetId) return;
      if (json && json.aweme_detail) {
        extractFromAwemeDetail(json.aweme_detail, targetId, "network_detail");
        return;
      }
      if (json && Array.isArray(json.aweme_list)) {
        for (const item of json.aweme_list) {
          if (String((item && (item.aweme_id || item.awemeId)) || "") === targetId) {
            extractFromAwemeDetail(item, targetId, "network_list");
            return;
          }
        }
        return;
      }
      if (String(reqUrl || "").includes("detail")) {
        walkAndExtract(json, targetId, 0, "network_walk");
      }
    } catch (_) {}
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
        if (isDetailApiUrl(reqUrl)) {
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
      if (this.__dpf_r_url && isDetailApiUrl(this.__dpf_r_url)) {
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

  function inspectPlayerFiber(targetId) {
    try {
      const roots = document.querySelectorAll('[data-e2e="feed-active-video"], .xgplayer, video');
      for (const el of roots) {
        const key = Object.keys(el).find(
          (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactProps$")
        );
        if (!key) continue;
        let node = el[key];
        for (let depth = 0; depth < 12 && node; depth++) {
          const props = node.memoizedProps || node.pendingProps || node;
          const candidates = [
            props && props.awemeInfo,
            props && props.awemeDetail,
            props && props.aweme_detail,
            props && props.aweme,
            props && props.item,
            props && props.videoInfo,
            props && props.data,
          ];
          for (const c of candidates) {
            if (!c || typeof c !== "object") continue;
            const id = String(c.awemeId || c.aweme_id || "");
            if (id === targetId && (c.video || c.images)) {
              const res = extractFromAwemeDetail(c, targetId, "fiber");
              if (res) return true;
            }
          }
          node = node.return;
        }
      }
    } catch (_) {}
    return false;
  }

  function scanDomFallback() {
    const targetId = currentTargetId();

    // 持续保持后台解析页静音暂停
    try {
      document.querySelectorAll("video, audio").forEach((m) => {
        m.muted = true;
        m.volume = 0;
        if (!m.paused) m.pause();
      });
    } catch (_) {}

    if (!targetId || cache[targetId]) return;

    // 1. 严格按 targetId 匹配 SSR _ROUTER_DATA / RENDER_DATA
    try {
      if (window._ROUTER_DATA) {
        walkAndExtract(window._ROUTER_DATA, targetId, 0, "router_data");
        if (cache[targetId]) return;
      }
      const rd = document.getElementById("RENDER_DATA");
      if (rd && rd.textContent) {
        const parsed = JSON.parse(decodeURIComponent(rd.textContent));
        walkAndExtract(parsed, targetId, 0, "render_data");
        if (cache[targetId]) return;
      }
    } catch (_) {}

    // 2. 检查主播放器容器 React Fiber（严格匹配 targetId）
    if (inspectPlayerFiber(targetId)) return;

    // 3. 兜底 DOM <video> 抓取：
    // 必须等待 >= 5000ms 让官方 aweme/detail 接口优先完成，且严格限定在主播放器内并过滤掉 2 秒宣传/登录/推荐视频！
    if (Date.now() - trackedSince < 5000) return;

    try {
      const stageRoot =
        document.querySelector('[data-e2e="feed-active-video"]') ||
        document.querySelector(".xgplayer");
      if (!stageRoot) return;

      const urls = [];
      stageRoot.querySelectorAll("video, video source").forEach((el) => {
        // 排除侧边推荐栏、登录弹窗、引导浮层中的占位视频
        if (
          el.closest('[data-e2e="related-video-list"]') ||
          el.closest("aside") ||
          el.closest('[class*="login"]') ||
          el.closest('[class*="guide"]') ||
          el.closest('[class*="recommend"]')
        ) {
          return;
        }
        const s = el.getAttribute("src") || el.currentSrc || "";
        if (s && !s.startsWith("blob:") && isTrustedDouyinVideoUrl(s)) {
          if (!urls.includes(s)) urls.push(s);
        }
      });

      if (urls.length > 0) {
        const v = stageRoot.querySelector("video");
        if (!v || (v.videoWidth > 0 && (v.videoWidth < 180 || v.videoHeight < 180))) {
          return;
        }
        const payload = {
          aweme_id: targetId,
          media_type: "video",
          video_urls: sortVideoUrls(urls),
          image_urls: [],
          audio_urls: [],
          width: (v && v.videoWidth) || 0,
          height: (v && v.videoHeight) || 0,
          duration_ms:
            v && v.duration && Number.isFinite(v.duration)
              ? Math.round(v.duration * 1000)
              : 0,
          title: "",
          cover_url: null,
          _source: "dom_fallback",
        };
        cache[targetId] = payload;
        notifyResolved(targetId, payload);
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
