/// 注入到抖音登录/私密页窗口的轻量被动监听脚本。
/// 合规边界：绝不主动发起任何额外请求或高频爬虫接口，仅在用户自己滚动浏览「我的 -> 作品 -> 私密作品」时，
/// 被动记录抖音网页自身正常拉取并渲染过的私密作品 aweme_list（解决 200+ 作品虚拟滚动卸载旧 DOM 的问题）。
pub const DOUYIN_SYNC_INIT_SCRIPT: &str = r#"
(function () {
  if (window.__DPF_SYNC_INSTALLED__) return;
  window.__DPF_SYNC_INSTALLED__ = true;

  const store = (window.__DPF_CAPTURED__ = window.__DPF_CAPTURED__ || new Map());

  function isPrivatePillActive() {
    try {
      const nodes = Array.from(document.querySelectorAll("div, span, button, a, li"));
      for (const el of nodes) {
        if (el.children.length > 2) continue;
        const text = (el.textContent || "").trim();
        if (!text.startsWith("私密作品") && text !== "私密") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const cls = String(el.className || "");
        const parentCls = String(el.parentElement?.className || "");
        const style = getComputedStyle(el);
        const color = style.color || "";
        // 抖音 2026 子标签选中态通常带 active/selected 类或高亮色（粉红/纯白）
        if (
          el.getAttribute("aria-selected") === "true" ||
          cls.includes("active") ||
          cls.includes("selected") ||
          parentCls.includes("active") ||
          color.includes("254, 44, 85") ||
          color.includes("255, 44, 85")
        ) {
          return true;
        }
      }
    } catch (_) {}
    return (
      location.href.includes("showTab=private") ||
      location.href.includes("tab=private")
    );
  }

  function tryAutoClickPrivatePill() {
    if (!location.href.includes("dpf_auto_private=1")) return;
    if (window.__DPF_AUTO_CLICKED_PRIVATE__) return;

    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > 30 || window.__DPF_AUTO_CLICKED_PRIVATE__) {
        clearInterval(timer);
        return;
      }
      const candidates = Array.from(document.querySelectorAll("div, span, button, li"));
      for (const el of candidates) {
        if (el.children.length > 2) continue;
        const text = (el.textContent || "").trim();
        if (text === "私密作品" || /^私密作品\s*\d*$/.test(text)) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 20 && rect.height > 14 && rect.top > 120 && rect.top < 700) {
            window.__DPF_AUTO_CLICKED_PRIVATE__ = true;
            clearInterval(timer);
            el.click();
            return;
          }
        }
      }
    }, 350);
  }

  function pickCoverUrl(item) {
    const candidates = [
      item?.video?.cover?.url_list,
      item?.video?.cover?.urlList,
      item?.video?.origin_cover?.url_list,
      item?.video?.originCover?.urlList,
      item?.video?.dynamic_cover?.url_list,
      item?.images?.[0]?.url_list,
      item?.images?.[0]?.urlList,
    ];
    for (const list of candidates) {
      if (Array.isArray(list)) {
        const good = list.find(
          (u) => typeof u === "string" && u.startsWith("http") && !u.includes(".heic")
        );
        if (good) return good;
        const any = list.find((u) => typeof u === "string" && u.startsWith("http"));
        if (any) return any;
      }
    }
    return null;
  }

  function recordAweme(item, reqUrl) {
    if (!item || typeof item !== "object") return;
    const rawId = item.aweme_id || item.awemeId;
    if (!rawId) return;
    const id = String(rawId).trim();
    if (!/^\d{15,22}$/.test(id)) return;

    const title = String(item.desc || item.title || "").trim();
    const coverUrl = pickCoverUrl(item);
    const createTime = Number(item.create_time || item.createTime || 0);
    const createdAt =
      createTime > 1_000_000_000
        ? new Date(createTime * 1000).toISOString()
        : null;

    const privateStatus = item.status?.private_status ?? item.status?.privateStatus;
    const isPrivate =
      privateStatus === 2 ||
      item.status?.is_private === true ||
      item.is_private === true ||
      String(reqUrl || "").includes("private") ||
      isPrivatePillActive();

    const prev = store.get(id);
    store.set(id, {
      aweme_id: id,
      title: title || prev?.title || "",
      cover_url: coverUrl || prev?.cover_url || null,
      created_at: createdAt || prev?.created_at || null,
      is_private: Boolean(isPrivate || prev?.is_private),
      source: isPrivate ? "private_network" : "post_network",
    });
  }

  function shouldObserveUrl(urlStr) {
    if (!urlStr || !urlStr.includes("/aweme/v1/web/")) return false;
    // 严格排除喜欢/收藏/历史/推荐/搜索等非本人私密作品接口
    const excluded = [
      "/aweme/favorite",
      "/aweme/collect",
      "/aweme/history",
      "/aweme/feed",
      "/aweme/related",
      "/tab/feed",
      "/general/search",
      "/search/item",
      "/module/feed",
      "/channel/feed",
      "/mix/aweme",
    ];
    if (excluded.some((p) => urlStr.includes(p))) return false;
    return (
      urlStr.includes("/aweme/private") ||
      urlStr.includes("/aweme/post") ||
      urlStr.includes("/aweme/list")
    );
  }

  function inspectPayload(data, url) {
    if (!data || typeof data !== "object") return;
    const list = data.aweme_list || data.awemeList || data.data?.aweme_list;
    if (Array.isArray(list)) {
      for (const item of list) {
        recordAweme(item, url);
      }
    }
  }

  // 被动监听 fetch 响应（仅限个人作品/私密作品列表 JSON）
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        if (shouldObserveUrl(reqUrl)) {
          const clone = resp.clone();
          clone
            .json()
            .then((json) => inspectPayload(json, reqUrl))
            .catch(() => {});
        }
      } catch (_) {}
      return resp;
    };
  }

  // 被动监听 XHR 响应
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__dpf_url = typeof url === "string" ? url : String(url || "");
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (shouldObserveUrl(this.__dpf_url)) {
        this.addEventListener("load", function () {
          try {
            if (this.responseType === "" || this.responseType === "text") {
              const json = JSON.parse(this.responseText);
              inspectPayload(json, this.__dpf_url);
            } else if (this.responseType === "json" && this.response) {
              inspectPayload(this.response, this.__dpf_url);
            }
          } catch (_) {}
        });
      }
    } catch (_) {}
    return origSend.apply(this, args);
  };

  window.__DPF_CLICK_PRIVATE_PILL__ = function () {
    window.__DPF_AUTO_CLICKED_PRIVATE__ = false;
    const candidates = Array.from(document.querySelectorAll("div, span, button, li"));
    for (const el of candidates) {
      if (el.children.length > 2) continue;
      const text = (el.textContent || "").trim();
      if (text === "私密作品" || /^私密作品\s*\d*$/.test(text)) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 20 && rect.height > 14 && rect.top > 120 && rect.top < 700) {
          el.click();
          return true;
        }
      }
    }
    return false;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", tryAutoClickPrivatePill);
  } else {
    tryAutoClickPrivatePill();
  }
})();
"#;

/// 在用户点击「提取当前页面已加载作品」时执行的页面提取脚本。
/// 同时结合：1) 当前可见作品网格 DOM + React Fiber 属性；2) 滚动期间被动缓存的私密 aweme_list（防虚拟滚动丢失）。
pub const DOUYIN_EXTRACT_SCRIPT: &str = r#"
(function () {
  try {
    const url = location.href || "";
    const pageTitle = document.title || "";

    function detectPrivateActive() {
      if (url.includes("showTab=private") || url.includes("tab=private")) return true;
      const nodes = Array.from(document.querySelectorAll("div, span, button, li"));
      for (const el of nodes) {
        if (el.children.length > 2) continue;
        const t = (el.textContent || "").trim();
        if (!t.startsWith("私密作品") && t !== "私密") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const cls = String(el.className || "");
        const parentCls = String(el.parentElement?.className || "");
        const color = getComputedStyle(el).color || "";
        if (
          el.getAttribute("aria-selected") === "true" ||
          cls.includes("active") ||
          cls.includes("selected") ||
          parentCls.includes("active") ||
          color.includes("254, 44, 85") ||
          color.includes("255, 44, 85")
        ) {
          return true;
        }
      }
      return false;
    }

    const isPrivatePage = detectPrivateActive();

    function extractIdFromStr(str) {
      if (!str) return null;
      const s = String(str);
      const m =
        s.match(/\/video\/(\d{15,22})/) ||
        s.match(/\/note\/(\d{15,22})/) ||
        s.match(/modal_id=(\d{15,22})/) ||
        s.match(/aweme_id=(\d{15,22})/);
      return m ? m[1] : null;
    }

    function pickBestCoverFromObj(obj) {
      if (!obj || typeof obj !== "object") return null;
      const lists = [
        obj?.video?.cover?.urlList,
        obj?.video?.cover?.url_list,
        obj?.video?.originCover?.urlList,
        obj?.video?.origin_cover?.url_list,
        obj?.images?.[0]?.urlList,
        obj?.images?.[0]?.url_list,
      ];
      for (const list of lists) {
        if (Array.isArray(list)) {
          const good = list.find(
            (u) => typeof u === "string" && u.startsWith("http") && !u.includes(".heic")
          );
          if (good) return good;
          const any = list.find((u) => typeof u === "string" && u.startsWith("http"));
          if (any) return any;
        }
      }
      return null;
    }

    function inspectReactFiber(el) {
      try {
        const key = Object.keys(el).find(
          (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactProps$")
        );
        if (!key) return null;
        let node = el[key];
        for (let depth = 0; depth < 8 && node; depth++) {
          const props = node.memoizedProps || node.pendingProps || node;
          const candidates = [
            props?.awemeInfo,
            props?.aweme,
            props?.item,
            props?.data,
            props?.post,
            props?.videoInfo,
            props,
          ];
          for (const c of candidates) {
            if (!c || typeof c !== "object") continue;
            const rawId = c.awemeId || c.aweme_id || c.itemId || c.id;
            if (rawId && /^\d{15,22}$/.test(String(rawId))) {
              const ct = Number(c.createTime || c.create_time || 0);
              return {
                aweme_id: String(rawId),
                title: String(c.desc || c.title || "").trim(),
                cover_url: pickBestCoverFromObj(c),
                created_at:
                  ct > 1_000_000_000 ? new Date(ct * 1000).toISOString() : null,
              };
            }
          }
          node = node.return;
        }
      } catch (_) {}
      return null;
    }

    function pickCardImg(container) {
      const imgs = Array.from(container.querySelectorAll("img"));
      for (const img of imgs) {
        const src = img.currentSrc || img.src || img.getAttribute("data-src") || "";
        if (!src || !src.startsWith("http")) continue;
        if (src.includes("avatar") || src.includes("logo") || src.includes("icon")) continue;
        return { src, alt: (img.alt || "").trim() };
      }
      return { src: null, alt: "" };
    }

    function cleanCardTitle(container, imgAlt) {
      const texts = Array.from(container.querySelectorAll("p, span, div"))
        .map((n) =>
          n.childNodes.length === 1 && n.firstChild?.nodeType === 3
            ? n.textContent.trim()
            : ""
        )
        .filter((t) => {
          if (!t || t.length < 2) return false;
          if (/^\d+(\.\d+)?[万wW]?$/.test(t)) return false;
          if (/^\d{1,2}:\d{2}$/.test(t)) return false;
          if (["私密", "私密作品", "置顶", "图文", "合集", "共创", "朋友可见"].includes(t)) {
            return false;
          }
          return true;
        });
      texts.sort((a, b) => b.length - a.length);
      if (texts[0]) return texts[0];
      if (imgAlt && imgAlt.length >= 2) {
        // 去掉抖音 img.alt 中自动拼接的 "昵称：" 前缀
        return imgAlt.replace(/^[^：:]{1,20}[：:]\s*/, "").trim() || imgAlt;
      }
      return "";
    }

    const domMap = new Map();

    // 仅扫描作品列表中可见且含卡片面积的条目，避免误扫隐藏面板或非作品链接
    const postRoot =
      document.querySelector('[data-e2e="user-post-list"]') ||
      document.querySelector('[data-e2e="scroll-list"]') ||
      document;

    const cardNodes = new Set([
      ...postRoot.querySelectorAll('li'),
      ...postRoot.querySelectorAll('a[href*="/video/"], a[href*="/note/"], a[href*="modal_id="]'),
    ]);

    for (const el of cardNodes) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 60) continue;

      const href = el.getAttribute("href") || el.querySelector("a")?.getAttribute("href") || "";
      let awemeId = extractIdFromStr(href);
      const fiberInfo = inspectReactFiber(el);
      if (!awemeId && fiberInfo?.aweme_id) {
        awemeId = fiberInfo.aweme_id;
      }
      if (!awemeId) continue;

      const imgInfo = pickCardImg(el);
      // 跳过没有任何图片且无 Fiber 数据的杂项链接
      if (!imgInfo.src && !fiberInfo?.cover_url) continue;

      const title =
        fiberInfo?.title ||
        cleanCardTitle(el, imgInfo.alt) ||
        `私密作品 ${awemeId.slice(-6)}`;
      const coverUrl = fiberInfo?.cover_url || imgInfo.src || null;

      const prev = domMap.get(awemeId);
      domMap.set(awemeId, {
        aweme_id: awemeId,
        title: title.length >= (prev?.title?.length || 0) ? title : prev.title,
        cover_url: coverUrl || prev?.cover_url || null,
        created_at: fiberInfo?.created_at || prev?.created_at || null,
        source: "dom",
      });
    }

    // 合并滚动过程中被动缓存的私密作品列表
    const capturedStore =
      window.__DPF_CAPTURED__ instanceof Map ? window.__DPF_CAPTURED__ : new Map();
    const capturedList = Array.from(capturedStore.values());
    const privateCaptured = capturedList.filter((x) => x.is_private);
    const chosenCaptured = isPrivatePage ? privateCaptured : [];

    const merged = new Map();
    for (const [id, item] of domMap.entries()) {
      merged.set(id, item);
    }
    for (const item of chosenCaptured) {
      const prev = merged.get(item.aweme_id);
      if (prev) {
        merged.set(item.aweme_id, {
          aweme_id: item.aweme_id,
          title:
            item.title && item.title.length >= prev.title.length
              ? item.title
              : prev.title,
          cover_url: item.cover_url || prev.cover_url || null,
          created_at: item.created_at || prev.created_at || null,
          source: "merged",
        });
      } else {
        merged.set(item.aweme_id, {
          aweme_id: item.aweme_id,
          title: item.title || `私密作品 ${item.aweme_id.slice(-6)}`,
          cover_url: item.cover_url || null,
          created_at: item.created_at || null,
          source: "captured",
        });
      }
    }

    const items = Array.from(merged.values());
    return JSON.stringify({
      ok: true,
      url,
      page_title: pageTitle,
      is_private_page: isPrivatePage,
      dom_count: domMap.size,
      captured_count: chosenCaptured.length,
      items,
    });
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: String(err && err.message ? err.message : err),
      url: location.href || "",
      page_title: document.title || "",
      is_private_page: false,
      dom_count: 0,
      captured_count: 0,
      items: [],
    });
  }
})();
"#;

/// M3：注入到嵌入式子 WebView（douyin-embed）的抖音播放页净化与交互接管脚本。
/// 1) 隐藏抖音网页端顶部栏、左侧导航栏、右侧推荐/评论区、切视频浮标与登录弹窗，仅保留纯净竖屏视频播放器；
/// 2) 接管滚轮、键盘（↑/↓、W/S、Space、M、Esc）与播完事件，通过 document.title 零延迟、抗 CSP 地回传给 Rust；
/// 3) 适配单条循环与播完自动切下一条（兼容 xgplayer 内部自带循环）。
pub const DOUYIN_EMBED_PURIFY_SCRIPT: &str = r#"
(function () {
  if (window.__DPF_EMBED_INSTALLED__) return;
  window.__DPF_EMBED_INSTALLED__ = true;

  if (typeof window.__DPF_LOOP__ !== "boolean") window.__DPF_LOOP__ = true;
  if (typeof window.__DPF_MUTED__ !== "boolean") window.__DPF_MUTED__ = false;

  let evtSeq = 0;
  let lastWheelTs = 0;
  let endedFiredForHref = "";
  let readyFiredForHref = "";
  let currentVideo = null;

  function emit(action) {
    try {
      evtSeq += 1;
      document.title = "__DPF_EVT__:" + action + ":" + Date.now() + ":" + evtSeq;
    } catch (_) {}
  }

  function injectBaseCss() {
    if (document.getElementById("dpf-purify-style")) return;
    const style = document.createElement("style");
    style.id = "dpf-purify-style";
    style.textContent = `
      html, body {
        background: #0b0c12 !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        overflow: hidden !important;
        scrollbar-width: none !important;
      }

      ::-webkit-scrollbar {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }

      /* 仅当视频舞台成功接管后，隐藏周围导航、推荐和评论区 */
      html.dpf-purified #douyin-header,
      html.dpf-purified #douyin-navigation,
      html.dpf-purified [data-e2e="douyin-navigation"],
      html.dpf-purified [data-e2e="video-detail-right-sidebar"],
      html.dpf-purified [data-e2e="related-video-list"],
      html.dpf-purified [data-e2e="comment-list"],
      html.dpf-purified header,
      html.dpf-purified nav,
      html.dpf-purified aside,
      html.dpf-purified [class*="login-guide"],
      html.dpf-purified [id*="login-full-panel"],
      html.dpf-purified [class*="download-guide"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }

      [data-dpf-stage="1"] {
        position: fixed !important;
        inset: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        max-width: 100vw !important;
        max-height: 100vh !important;
        margin: 0 !important;
        padding: 0 !important;
        z-index: 2147483600 !important;
        background: #000 !important;
        overflow: hidden !important;
        border-radius: 0 !important;
      }

      [data-dpf-stage="1"] video {
        width: 100% !important;
        height: 100% !important;
        max-width: 100% !important;
        max-height: 100% !important;
        object-fit: contain !important;
        background: #000 !important;
      }

      /* 隐藏播放器内部干扰浮层（切视频箭头、右侧点赞/分享/更多栏、下载提示），保留底部进度与音量条 */
      [data-dpf-stage="1"] [data-e2e="feed-video-action"],
      [data-dpf-stage="1"] [data-e2e="video-switch-prev-arrow"],
      [data-dpf-stage="1"] [data-e2e="video-switch-next-arrow"],
      [data-dpf-stage="1"] [data-e2e="video-play-more"],
      [data-dpf-stage="1"] [class*="playswitch"],
      [data-dpf-stage="1"] [class*="video-info-detail"],
      [data-dpf-stage="1"] [class*="side-bar"],
      [data-dpf-stage="1"] [class*="right-action"],
      [data-dpf-stage="1"] [class*="xgplayer-recommend"],
      [data-dpf-stage="1"] [class*="xgplayer-prompt"],
      [data-dpf-stage="1"] [class*="download"],
      [data-dpf-stage="1"] [class*="login-guide"],
      [data-dpf-stage="1"] .xgplayer-playswitch,
      [data-dpf-stage="1"] xg-bar.xg-right-bar,
      [data-dpf-stage="1"] .xg-right-grid {
        display: none !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function findPrimaryVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (videos.length === 0) return null;
    videos.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    return videos[0];
  }

  function findStageContainer(video) {
    let el = video;
    let best = video.parentElement || video;
    for (let i = 0; i < 8 && el && el !== document.body; i++) {
      const cls = String(el.className || "");
      const tag = (el.tagName || "").toLowerCase();
      if (
        cls.includes("xgplayer") ||
        tag === "xg-video-container" ||
        el.getAttribute("data-e2e") === "feed-active-video"
      ) {
        best = el;
        if (cls.includes("xgplayer") && !cls.includes("xgplayer-video")) {
          break;
        }
      }
      el = el.parentElement;
    }
    return best;
  }

  function hideRightEdgeOverlays(stage) {
    try {
      const w = window.innerWidth || 400;
      const children = Array.from(stage.querySelectorAll("div, section"));
      for (const el of children) {
        if (el.contains(currentVideo) || el.closest("xg-controls")) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        // 精准隐藏紧贴右侧边缘且高度窄小的抖音自带浮层（如 分享 / ... / 上下箭头）
        const text = (el.textContent || "").trim();
        if (
          rect.left > w * 0.78 &&
          rect.width < 110 &&
          rect.bottom < window.innerHeight - 48 &&
          (text.includes("分享") || text.includes("收藏") || text === "" || text.length <= 6)
        ) {
          const style = getComputedStyle(el);
          if (style.position === "absolute" || style.position === "fixed") {
            el.style.setProperty("display", "none", "important");
          }
        }
      }
    } catch (_) {}
  }

  function applyVideoOptions(video) {
    if (!video) return;
    try {
      video.loop = Boolean(window.__DPF_LOOP__);
      video.muted = Boolean(window.__DPF_MUTED__);
    } catch (_) {}
  }

  function bindVideo(video) {
    if (!video || video.__dpf_bound) return;
    video.__dpf_bound = true;
    currentVideo = video;

    applyVideoOptions(video);

    video.addEventListener("loadedmetadata", () => {
      applyVideoOptions(video);
      video.play().catch(() => {
        if (!video.muted) {
          video.muted = true;
          video.play().catch(() => {});
        }
      });
      if (readyFiredForHref !== location.href) {
        readyFiredForHref = location.href;
        emit("ready");
      }
    });

    video.addEventListener("play", () => emit("playing"));
    video.addEventListener("pause", () => emit("paused"));

    const triggerEnded = () => {
      if (window.__DPF_LOOP__) return;
      if (endedFiredForHref === location.href) return;
      endedFiredForHref = location.href;
      emit("ended");
    };

    video.addEventListener("ended", triggerEnded);

    let lastTime = 0;
    video.addEventListener("timeupdate", () => {
      if (window.__DPF_LOOP__) {
        if (!video.loop) video.loop = true;
        lastTime = video.currentTime;
        return;
      }
      if (video.loop) video.loop = false;
      const dur = video.duration;
      if (Number.isFinite(dur) && dur > 1.2) {
        if (video.currentTime >= dur - 0.25) {
          triggerEnded();
        } else if (lastTime > dur - 0.8 && video.currentTime < 0.5) {
          triggerEnded();
        }
      }
      lastTime = video.currentTime;
    });

    if (video.readyState >= 1) {
      video.play().catch(() => {});
      if (readyFiredForHref !== location.href) {
        readyFiredForHref = location.href;
        emit("ready");
      }
    }
  }

  function purify() {
    injectBaseCss();
    const video = findPrimaryVideo();
    if (!video) return;

    currentVideo = video;
    bindVideo(video);
    applyVideoOptions(video);

    const stage = findStageContainer(video);
    if (stage) {
      if (stage.getAttribute("data-dpf-stage") !== "1") {
        document.querySelectorAll('[data-dpf-stage="1"]').forEach((n) => {
          if (n !== stage) n.removeAttribute("data-dpf-stage");
        });
        stage.setAttribute("data-dpf-stage", "1");
      }
      hideRightEdgeOverlays(stage);
    }
    document.documentElement.classList.add("dpf-purified");
  }

  window.__DPF_APPLY_OPTIONS__ = function (loopSingle, muted) {
    window.__DPF_LOOP__ = Boolean(loopSingle);
    window.__DPF_MUTED__ = Boolean(muted);
    const v = currentVideo || findPrimaryVideo();
    if (v) {
      applyVideoOptions(v);
      if (!window.__DPF_MUTED__ && !v.paused) {
        v.muted = false;
      }
    }
  };

  window.__DPF_TOGGLE_PLAY__ = function () {
    const v = currentVideo || findPrimaryVideo();
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  window.__DPF_PAUSE__ = function () {
    try {
      document.querySelectorAll("video").forEach((v) => {
        v.pause();
      });
    } catch (_) {}
  };

  window.__DPF_RESUME__ = function () {
    try {
      const v = currentVideo || findPrimaryVideo();
      if (v) {
        applyVideoOptions(v);
        v.play().catch(() => {});
      }
    } catch (_) {}
  };

  window.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastWheelTs < 360) return;
      if (Math.abs(e.deltaY) < 20) return;
      lastWheelTs = now;
      emit(e.deltaY > 0 ? "next" : "prev");
    },
    { passive: false, capture: true }
  );

  window.addEventListener(
    "keydown",
    (e) => {
      const tag = (e.target && e.target.tagName ? e.target.tagName : "").toLowerCase();
      if (tag === "input" || tag === "textarea") return;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        emit("escape");
      } else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") {
        e.preventDefault();
        e.stopPropagation();
        emit("next");
      } else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault();
        e.stopPropagation();
        emit("prev");
      } else if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        window.__DPF_TOGGLE_PLAY__();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        e.stopPropagation();
        window.__DPF_MUTED__ = !window.__DPF_MUTED__;
        const v = currentVideo || findPrimaryVideo();
        if (v) v.muted = window.__DPF_MUTED__;
        emit(window.__DPF_MUTED__ ? "muted" : "unmuted");
      }
    },
    { capture: true }
  );

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", purify);
  } else {
    purify();
  }

  const observer = new MutationObserver(() => purify());
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  setInterval(purify, 450);
})();
"#;
