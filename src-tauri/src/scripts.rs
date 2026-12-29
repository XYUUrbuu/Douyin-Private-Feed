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

  function pickFromUrlLists(candidates) {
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

  function pickCoverUrl(item) {
    return pickFromUrlLists([
      item?.video?.cover?.url_list,
      item?.video?.cover?.urlList,
      item?.video?.origin_cover?.url_list,
      item?.video?.originCover?.urlList,
      item?.video?.dynamic_cover?.url_list,
      item?.images?.[0]?.url_list,
      item?.images?.[0]?.urlList,
    ]);
  }

  function pickWideCoverUrl(item) {
    return pickFromUrlLists([
      item?.video?.origin_cover?.url_list,
      item?.video?.originCover?.urlList,
      item?.video?.cover_original_scale?.url_list,
      item?.video?.coverOriginalScale?.urlList,
      item?.video?.cover?.url_list,
      item?.video?.cover?.urlList,
      item?.images?.[0]?.url_list,
      item?.images?.[0]?.urlList,
    ]);
  }

  function recordAweme(item, reqUrl) {
    if (!item || typeof item !== "object") return;
    const rawId = item.aweme_id || item.awemeId;
    if (!rawId) return;
    const id = String(rawId).trim();
    if (!/^\d{15,22}$/.test(id)) return;

    const title = String(item.desc || item.title || "").trim();
    const coverUrl = pickCoverUrl(item);
    const coverWideUrl = pickWideCoverUrl(item);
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
      cover_wide_url: coverWideUrl || prev?.cover_wide_url || null,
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

    function pickBestWideCoverFromObj(obj) {
      if (!obj || typeof obj !== "object") return null;
      const lists = [
        obj?.video?.originCover?.urlList,
        obj?.video?.origin_cover?.url_list,
        obj?.video?.coverOriginalScale?.urlList,
        obj?.video?.cover_original_scale?.url_list,
        obj?.video?.cover?.urlList,
        obj?.video?.cover?.url_list,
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
                cover_wide_url: pickBestWideCoverFromObj(c),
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
        cover_wide_url: fiberInfo?.cover_wide_url || prev?.cover_wide_url || null,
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
          cover_wide_url: item.cover_wide_url || prev.cover_wide_url || null,
          created_at: item.created_at || prev.created_at || null,
          source: "merged",
        });
      } else {
        merged.set(item.aweme_id, {
          aweme_id: item.aweme_id,
          title: item.title || `私密作品 ${item.aweme_id.slice(-6)}`,
          cover_url: item.cover_url || null,
          cover_wide_url: item.cover_wide_url || null,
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

/// 注入到不可见后台解析器 WebView（douyin-resolver）的脚本。
/// 作用：在保持完全静音且不打扰用户的前提下，拦截抖音详情页自身返回的 aweme_detail（或 SSR 数据），
/// 提取可直接流式播放的 MP4 直链（或图文作品的多图 + BGM），供自研手机风格播放器渲染。
pub const DOUYIN_RESOLVER_INIT_SCRIPT: &str = r#"
(function () {
  if (window.__DPF_RESOLVER_INSTALLED__) return;
  window.__DPF_RESOLVER_INSTALLED__ = true;

  const cache = (window.__DPF_RESOLVED_MAP__ = window.__DPF_RESOLVED_MAP__ || {});
  let sigSeq = 0;
  let trackedTargetId = null;
  let trackedSince = 0;

  // 彻底静音并阻止后台解析窗口播放任何声音
  try {
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      try {
        this.muted = true;
        this.volume = 0;
        this.pause();
      } catch (_) {}
      return Promise.resolve();
    };
    void origPlay;
  } catch (_) {}

  function notifyResolved(awemeId) {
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

  function extractFromAwemeDetail(item, expectedId) {
    if (!item || typeof item !== "object") return null;
    const rawId = item.aweme_id || item.awemeId;
    if (!rawId) return null;
    const awemeId = String(rawId).trim();
    if (!/^\d{15,22}$/.test(awemeId)) return null;
    if (expectedId && awemeId !== expectedId) return null;

    const title = String(item.desc || item.title || "").trim();
    const durationMs = Number(item.duration || item.video?.duration || 0);

    const rawImages = Array.isArray(item.images) ? item.images : [];
    const imageUrls = [];
    for (const img of rawImages) {
      const candidates = cleanUrls(img?.url_list || img?.urlList || []);
      const best =
        candidates.find((u) => !u.includes(".heic") && !u.includes("tplv-dy-water")) ||
        candidates.find((u) => !u.includes(".heic")) ||
        candidates[0];
      if (best) imageUrls.push(best);
    }

    const audioUrls = cleanUrls(
      item?.music?.play_url?.url_list ||
        item?.music?.playUrl?.urlList ||
        item?.music?.play_url?.urlList ||
        []
    );

    const video = item.video || {};
    const h264Urls = [];
    const otherUrls = [];

    const bitRates = Array.isArray(video.bit_rate || video.bitRate)
      ? [...(video.bit_rate || video.bitRate)]
      : [];
    bitRates.sort((a, b) => Number(b?.bit_rate || b?.bitRate || 0) - Number(a?.bit_rate || a?.bitRate || 0));

    for (const br of bitRates) {
      const addr = br?.play_addr || br?.playAddr;
      const dataSize = Number(addr?.data_size || addr?.dataSize || 0);
      if (dataSize > 0 && dataSize < 8192) continue;
      const urls = cleanUrls(addr?.url_list || addr?.urlList || []);
      const isHevc =
        Number(br?.is_bytevc1 ?? br?.isBytevc1 ?? 0) === 1 ||
        Number(br?.is_h265 ?? 0) === 1 ||
        String(br?.gear_name || "").toLowerCase().includes("bytevc1");
      if (isHevc) {
        otherUrls.push(...urls);
      } else {
        h264Urls.push(...urls);
      }
    }

    const playAddrH264 = cleanUrls(
      video?.play_addr_h264?.url_list || video?.playAddrH264?.urlList || []
    );
    const playAddr = cleanUrls(
      video?.play_addr?.url_list || video?.playAddr?.urlList || []
    );
    const playApi = typeof video?.playApi === "string" && !isJunkMediaUrl(video.playApi)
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

    const isImagePost =
      imageUrls.length > 0 &&
      (Number(item.aweme_type ?? item.awemeType) === 68 || mergedVideoUrls.length === 0);

    if (!isImagePost && mergedVideoUrls.length === 0 && imageUrls.length === 0) {
      return null;
    }

    const coverList = cleanUrls(
      video?.cover?.url_list ||
        video?.cover?.urlList ||
        video?.origin_cover?.url_list ||
        []
    );
    const wideCoverList = cleanUrls(
      video?.origin_cover?.url_list ||
        video?.originCover?.urlList ||
        video?.cover_original_scale?.url_list ||
        video?.coverOriginalScale?.urlList ||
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
      cover_wide_url: wideCoverList.find((u) => !u.includes(".heic")) || wideCoverList[0] || null,
    };

    cache[awemeId] = payload;
    notifyResolved(awemeId);
    return payload;
  }

  function walkAndExtract(obj, targetId, depth) {
    if (!obj || typeof obj !== "object" || depth > 7 || !targetId) return;
    if (Array.isArray(obj)) {
      for (const el of obj) {
        if (el && typeof el === "object") {
          const id = String(el.aweme_id || el.awemeId || "");
          if (id === targetId && (el.video || el.images)) {
            extractFromAwemeDetail(el, targetId);
            return;
          } else {
            walkAndExtract(el, targetId, depth + 1);
          }
        }
      }
      return;
    }

    const id = String(obj.aweme_id || obj.awemeId || "");
    if (id === targetId && (obj.video || obj.images)) {
      extractFromAwemeDetail(obj, targetId);
      return;
    }

    if (obj.aweme_detail) {
      extractFromAwemeDetail(obj.aweme_detail, targetId);
      return;
    }
    if (obj.awemeDetail) {
      extractFromAwemeDetail(obj.awemeDetail, targetId);
      return;
    }

    for (const key of Object.keys(obj)) {
      if (key === "aweme_list" || key === "awemeList" || key === "loaderData" || key === "data" || key === "aweme" || key === "detail") {
        walkAndExtract(obj[key], targetId, depth + 1);
      }
    }
  }

  function isDetailApiUrl(reqUrl) {
    if (!reqUrl) return false;
    const s = String(reqUrl);
    if (!s.includes("/aweme/v1/web/")) return false;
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
      if (json?.aweme_detail) {
        extractFromAwemeDetail(json.aweme_detail, targetId);
        return;
      }
      if (Array.isArray(json?.aweme_list)) {
        for (const item of json.aweme_list) {
          if (String(item?.aweme_id || item?.awemeId) === targetId) {
            extractFromAwemeDetail(item, targetId);
            return;
          }
        }
        return;
      }
      if (String(reqUrl || "").includes("detail")) {
        walkAndExtract(json, targetId, 0);
      }
    } catch (_) {}
  }

  // 拦截 fetch
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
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

  // 拦截 XHR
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
            props?.awemeInfo,
            props?.awemeDetail,
            props?.aweme_detail,
            props?.aweme,
            props?.item,
            props?.videoInfo,
            props?.data,
          ];
          for (const c of candidates) {
            if (!c || typeof c !== "object") continue;
            const id = String(c.awemeId || c.aweme_id || "");
            if (id === targetId && (c.video || c.images)) {
              const res = extractFromAwemeDetail(c, targetId);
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

    // 持续保持静音暂停
    try {
      document.querySelectorAll("video, audio").forEach((m) => {
        m.muted = true;
        m.volume = 0;
        if (!m.paused) m.pause();
      });
    } catch (_) {}

    if (!targetId || cache[targetId]) return;

    // 1. SSR _ROUTER_DATA / RENDER_DATA（严格匹配 targetId）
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

    // 2. 主播放器 React Fiber（严格匹配 targetId）
    if (inspectPlayerFiber(targetId)) return;

    // 3. 兜底 DOM <video>：等待 >= 5000ms 让官方 detail 接口优先返回，并严格过滤推荐/宣传 2 秒视频
    if (Date.now() - trackedSince < 5000) return;

    try {
      const stageRoot =
        document.querySelector('[data-e2e="feed-active-video"]') ||
        document.querySelector(".xgplayer");
      if (!stageRoot) return;

      const urls = [];
      stageRoot.querySelectorAll("video, video source").forEach((el) => {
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
        cache[targetId] = {
          aweme_id: targetId,
          media_type: "video",
          video_urls: sortVideoUrls(urls),
          image_urls: [],
          audio_urls: [],
          width: v?.videoWidth || 0,
          height: v?.videoHeight || 0,
          duration_ms: v?.duration && Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : 0,
          title: "",
          cover_url: null,
        };
        notifyResolved(targetId);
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
"#;

/// 注入到小黑盒登录/个人主页/创作者中心窗口的轻量被动监听脚本。
/// 合规边界：绝不主动发起任何额外请求，仅在用户自己登录并滚动浏览个人主页或创作者中心时，
/// 被动记录网页自身拉取的帖子/视频列表 JSON（含「仅自己可见」状态标记与封面地址）。
pub const HEYBOX_SYNC_INIT_SCRIPT: &str = r#"
(function () {
  if (window.__DPF_HEYBOX_SYNC_INSTALLED__) return;
  window.__DPF_HEYBOX_SYNC_INSTALLED__ = true;

  const store = (window.__DPF_HEYBOX_CAPTURED__ = window.__DPF_HEYBOX_CAPTURED__ || new Map());

  function normalizeHttpUrl(u) {
    if (typeof u !== "string") return null;
    const s = u.trim();
    if (s.startsWith("//")) return "https:" + s;
    if (s.startsWith("http://") || s.startsWith("https://")) return s;
    return null;
  }

  function stripHtml(str) {
    if (typeof str !== "string") return "";
    return str.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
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

  function detectHeyboxPrivate(item, rawJsonText) {
    if (!item || typeof item !== "object") return false;
    if (
      item.is_private === true ||
      item.is_private === 1 ||
      item.only_self === true ||
      item.only_self === 1 ||
      item.only_me === true ||
      item.only_me === 1 ||
      item.self_visible === true ||
      item.self_visible === 1 ||
      item.private === true ||
      item.private === 1
    ) {
      return true;
    }
    const vis = item.visible_type ?? item.visibility ?? item.privacy ?? item.show_range ?? item.permission ?? item.view_permission;
    if (typeof vis === "string") {
      const low = vis.toLowerCase();
      if (low.includes("self") || low.includes("private") || low.includes("me") || vis.includes("仅自己")) {
        return true;
      }
    }
    // 小黑盒常见数值权限：2 或 3 常代表仅自己可见（结合文案再次校验）
    if (item.privacy === 1 || item.privacy === 2 || item.visible_type === 2 || item.show_range === 2) {
      return true;
    }
    const textFields = [
      item.status_text,
      item.permission_text,
      item.visibility_text,
      item.visible_text,
      item.privacy_text,
      item.tag_text,
      item.audit_desc,
      item.state_desc,
    ];
    for (const tf of textFields) {
      if (typeof tf === "string" && (tf.includes("仅自己") || tf.includes("私密"))) {
        return true;
      }
    }
    if (rawJsonText && (rawJsonText.includes("仅自己可见") || rawJsonText.includes("\"only_self\":true"))) {
      return true;
    }
    return false;
  }

  function pickHeyboxCoverAndVideo(item) {
    let cover = null;
    let hasVideo = Boolean(
      item.has_video ||
      item.is_video ||
      item.video_url ||
      item.videoUrl ||
      item.video_m3u8 ||
      item.m3u8_url ||
      item.play_url ||
      item.video ||
      item.link_type === "video" ||
      item.content_type === "video" ||
      Number(item.link_type) === 2 ||
      Number(item.content_type) === 2
    );

    const coverCandidates = [
      item.video_thumb,
      item.video_cover,
      item.video && item.video.thumb,
      item.video && item.video.cover,
      item.video && item.video.poster,
      item.cover,
      item.thumb,
      item.thumbnail,
      item.img,
      item.image,
      Array.isArray(item.imgs) && item.imgs[0],
      Array.isArray(item.images) && item.images[0],
      Array.isArray(item.thumbs) && item.thumbs[0],
    ];
    for (const c of coverCandidates) {
      if (typeof c === "string") {
        const u = normalizeHttpUrl(c);
        if (u) { cover = u; break; }
      } else if (c && typeof c === "object") {
        const u = normalizeHttpUrl(c.url || c.thumb || c.src || c.cover || c.original);
        if (u) { cover = u; break; }
      }
    }

    const blocks = parseRichBlocks(item.text || item.content || item.body);
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      const t = String(b.type || "").toLowerCase();
      if (t === "video" || b.video_url || b.m3u8 || (typeof b.url === "string" && (b.url.includes(".m3u8") || b.url.includes(".mp4")))) {
        hasVideo = true;
        if (!cover) {
          cover = normalizeHttpUrl(b.thumb || b.cover || b.poster || b.img || b.snapshot);
        }
      } else if (!cover && (t === "img" || t === "image")) {
        cover = normalizeHttpUrl(b.url || b.thumb || b.src);
      }
    }

    return { cover, hasVideo };
  }

  function recordHeyboxItem(item, urlHint) {
    if (!item || typeof item !== "object") return;
    const rawIdVal = item.link_id || item.linkid || item.linkId || item.article_id;
    if (!rawIdVal) return;
    const rawId = String(rawIdVal).trim();
    if (!/^\d{5,18}$/.test(rawId)) return;

    // 过滤明显不是帖子/稿件的嵌套对象（如纯用户资料或评论）
    if (item.comment_id && !item.title && !item.video && !item.imgs && !item.text) return;

    const { cover, hasVideo } = pickHeyboxCoverAndVideo(item);
    const titleRaw = stripHtml(item.title || item.description || item.summary || "");
    const title = titleRaw || `小黑盒视频 ${rawId.slice(-6)}`;

    let createdAt = null;
    const ts = Number(item.create_at || item.create_time || item.created_at || item.modify_at || 0);
    if (ts > 1_000_000_000_000) {
      createdAt = new Date(ts).toISOString();
    } else if (ts > 1_000_000_000) {
      createdAt = new Date(ts * 1000).toISOString();
    }

    const isPrivate =
      detectHeyboxPrivate(item, "") ||
      String(urlHint || "").toLowerCase().includes("private") ||
      String(urlHint || "").toLowerCase().includes("self");

    const sourceUrl =
      normalizeHttpUrl(item.share_url || item.web_url) ||
      `https://www.xiaoheihe.cn/app/bbs/link/${rawId}`;

    const fullId = "heybox_" + rawId;
    const prev = store.get(fullId);
    store.set(fullId, {
      aweme_id: fullId,
      platform: "heybox",
      title: title.length >= (prev?.title?.length || 0) && !title.startsWith("小黑盒视频 ")
        ? title
        : (prev?.title || title),
      cover_url: cover || prev?.cover_url || null,
      created_at: createdAt || prev?.created_at || null,
      is_private: Boolean(isPrivate || prev?.is_private),
      has_video: Boolean(hasVideo || prev?.has_video),
      source_url: sourceUrl || prev?.source_url || null,
      source: "heybox_network",
    });
  }

  function walkPayload(obj, urlHint, depth) {
    if (!obj || typeof obj !== "object" || depth > 7) return;
    if (Array.isArray(obj)) {
      for (const el of obj) {
        if (el && typeof el === "object") {
          if (el.link_id || el.linkid || el.linkId) {
            recordHeyboxItem(el, urlHint);
          }
          if (el.link && typeof el.link === "object") {
            recordHeyboxItem(el.link, urlHint);
          }
          walkPayload(el, urlHint, depth + 1);
        }
      }
      return;
    }

    if (obj.link_id || obj.linkid || obj.linkId) {
      recordHeyboxItem(obj, urlHint);
    }

    for (const key of Object.keys(obj)) {
      if (
        key === "result" ||
        key === "data" ||
        key === "links" ||
        key === "list" ||
        key === "items" ||
        key === "posts" ||
        key === "articles" ||
        key === "videos" ||
        key === "link" ||
        key === "moments"
      ) {
        walkPayload(obj[key], urlHint, depth + 1);
      }
    }
  }

  function shouldObserveUrl(urlStr) {
    if (!urlStr) return false;
    const s = String(urlStr).toLowerCase();
    if (!s.includes("xiaoheihe.cn")) return false;
    // 严格排除所有登录、扫码轮询、认证、验证码、风控上报以及社区公共推荐/评论/商城接口，绝不干扰登录流程
    const excluded = [
      "/account/",
      "/login",
      "/logout",
      "/auth",
      "/oauth",
      "/passport",
      "/qr",
      "/qrcode",
      "/captcha",
      "/verify",
      "/sms",
      "/send_code",
      "/token",
      "/data_report",
      "/deviceprofile",
      "/comment/",
      "/hot/",
      "/recommend",
      "/feed/recommend",
      "/game/",
      "/mall/",
      "/search/",
    ];
    if (excluded.some((p) => s.includes(p))) return false;
    return (
      s.includes("/bbs/") ||
      s.includes("/creator/") ||
      s.includes("/link/") ||
      s.includes("/article/") ||
      s.includes("/video/") ||
      s.includes("/profile")
    );
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        const ct = (resp && resp.headers && resp.headers.get("content-type")) || "";
        if (shouldObserveUrl(reqUrl) && ct.toLowerCase().includes("json")) {
          resp
            .clone()
            .json()
            .then((json) => walkPayload(json, reqUrl, 0))
            .catch(() => {});
        }
      } catch (_) {}
      return resp;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__dpf_hb_url = typeof url === "string" ? url : String(url || "");
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (shouldObserveUrl(this.__dpf_hb_url)) {
        this.addEventListener("load", function () {
          try {
            const ct = (this.getResponseHeader && this.getResponseHeader("content-type")) || "";
            if (!ct.toLowerCase().includes("json") && this.responseType !== "json") return;
            if (this.responseType === "" || this.responseType === "text") {
              walkPayload(JSON.parse(this.responseText), this.__dpf_hb_url, 0);
            } else if (this.responseType === "json" && this.response) {
              walkPayload(this.response, this.__dpf_hb_url, 0);
            }
          } catch (_) {}
        });
      }
    } catch (_) {}
    return origSend.apply(this, args);
  };
})();
"#;

/// 在用户点击「提取当前页面已加载作品（小黑盒）」时执行的提取脚本。
/// 同时结合：1) 滚动期间被动捕获的 API 作品列表；2) 当前页面可见 DOM 卡片（含仅自己可见标记）。
pub const HEYBOX_EXTRACT_SCRIPT: &str = r#"
(function () {
  try {
    const url = location.href || "";
    const pageTitle = document.title || "";
    const isSelfContext =
      url.includes("creator") ||
      url.includes("profile") ||
      url.includes("user") ||
      url.includes("manage") ||
      (document.body && (document.body.innerText || "").includes("仅自己可见"));

    function extractLinkId(str) {
      if (!str) return null;
      const s = String(str);
      const m =
        s.match(/\/bbs\/(?:web\/)?link\/(\d{5,18})/) ||
        s.match(/\/app\/bbs\/link\/(\d{5,18})/) ||
        s.match(/[?&]link_id=(\d{5,18})/) ||
        s.match(/\/link\/(\d{5,18})/);
      return m ? m[1] : null;
    }

    function pickImg(container) {
      const imgs = Array.from(container.querySelectorAll("img"));
      for (const img of imgs) {
        const src = img.currentSrc || img.src || img.getAttribute("data-src") || "";
        if (!src || !src.startsWith("http")) continue;
        const low = src.toLowerCase();
        if (low.includes("avatar") || low.includes("icon") || low.includes("logo") || low.includes("badge")) continue;
        const rect = img.getBoundingClientRect();
        if (rect.width > 0 && rect.width < 40 && rect.height > 0 && rect.height < 40) continue;
        return src;
      }
      return null;
    }

    function inspectComponentProps(el) {
      try {
        // Vue 3 / Vue 2 / React 内部数据辅助读取
        const vueComp = el.__vueParentComponent || el.__vue__;
        const candidates = [];
        if (vueComp) {
          candidates.push(vueComp.props, vueComp.ctx, vueComp.data, vueComp.$props, vueComp.$data);
        }
        const rk = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactProps$"));
        if (rk) {
          let node = el[rk];
          for (let d = 0; d < 6 && node; d++) {
            candidates.push(node.memoizedProps || node.pendingProps || node);
            node = node.return;
          }
        }
        for (const c of candidates) {
          if (!c || typeof c !== "object") continue;
          const items = [c, c.item, c.link, c.data, c.post, c.article, c.row];
          for (const it of items) {
            if (!it || typeof it !== "object") continue;
            const rid = it.link_id || it.linkid || it.linkId;
            if (rid && /^\d{5,18}$/.test(String(rid))) {
              return {
                raw_id: String(rid),
                title: String(it.title || it.description || "").trim(),
                cover_url: it.video_thumb || it.cover || it.thumb || (Array.isArray(it.imgs) && it.imgs[0]) || null,
                is_private: Boolean(it.is_private || it.only_self || it.privacy === 2 || it.visible_type === 2),
                has_video: Boolean(it.has_video || it.is_video || it.video || it.video_url),
              };
            }
          }
        }
      } catch (_) {}
      return null;
    }

    const domMap = new Map();
    const candidates = new Set([
      ...document.querySelectorAll('a[href*="/link/"], a[href*="link_id="]'),
      ...document.querySelectorAll('[data-link-id], [class*="post"], [class*="article"], [class*="video"], [class*="card"], tr, li'),
    ]);

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 48) continue;

      const anchor = el.tagName === "A" ? el : el.querySelector('a[href*="/link/"], a[href*="link_id="]');
      const href = (anchor && anchor.getAttribute("href")) || el.getAttribute("data-href") || "";
      let rawId = el.getAttribute("data-link-id") || extractLinkId(href);
      const compInfo = inspectComponentProps(el);
      if (!rawId && compInfo?.raw_id) rawId = compInfo.raw_id;
      if (!rawId || !/^\d{5,18}$/.test(rawId)) continue;

      const fullId = "heybox_" + rawId;
      const textContent = (el.innerText || "").trim();
      const lines = textContent
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length >= 2 && !/^\d+$/.test(l) && !/^\d{1,2}:\d{2}$/.test(l) && l !== "仅自己可见" && l !== "编辑" && l !== "删除");
      const title = compInfo?.title || lines[0] || `小黑盒视频 ${rawId.slice(-6)}`;
      const coverUrl = (typeof compInfo?.cover_url === "string" ? compInfo.cover_url : null) || pickImg(el);
      const isPrivate = Boolean(compInfo?.is_private || textContent.includes("仅自己可见") || textContent.includes("私密"));
      const hasVideo = Boolean(
        compInfo?.has_video ||
        el.querySelector("video") ||
        el.querySelector('[class*="play"], [class*="video"], [class*="duration"]') ||
        /\d{1,2}:\d{2}/.test(textContent)
      );

      const prev = domMap.get(fullId);
      domMap.set(fullId, {
        aweme_id: fullId,
        platform: "heybox",
        title: title.length >= (prev?.title?.length || 0) ? title : prev.title,
        cover_url: coverUrl || prev?.cover_url || null,
        created_at: prev?.created_at || null,
        is_private: Boolean(isPrivate || prev?.is_private),
        has_video: Boolean(hasVideo || prev?.has_video),
        source_url: `https://www.xiaoheihe.cn/app/bbs/link/${rawId}`,
        source: "heybox_dom",
      });
    }

    const capturedStore =
      window.__DPF_HEYBOX_CAPTURED__ instanceof Map ? window.__DPF_HEYBOX_CAPTURED__ : new Map();
    const capturedList = Array.from(capturedStore.values());

    const merged = new Map();
    for (const [id, item] of domMap.entries()) {
      merged.set(id, item);
    }
    for (const item of capturedList) {
      const prev = merged.get(item.aweme_id);
      if (prev) {
        merged.set(item.aweme_id, {
          ...prev,
          title: item.title && !item.title.startsWith("小黑盒视频 ") && item.title.length >= prev.title.length
            ? item.title
            : prev.title,
          cover_url: item.cover_url || prev.cover_url || null,
          created_at: item.created_at || prev.created_at || null,
          is_private: Boolean(item.is_private || prev.is_private),
          has_video: Boolean(item.has_video || prev.has_video),
          source_url: item.source_url || prev.source_url || null,
          source: "heybox_merged",
        });
      } else {
        merged.set(item.aweme_id, item);
      }
    }

    // 优先把「仅自己可见」且含视频的作品排在前面
    const items = Array.from(merged.values()).sort((a, b) => {
      const score = (x) => (x.is_private ? 4 : 0) + (x.has_video ? 2 : 0);
      return score(b) - score(a);
    });

    return JSON.stringify({
      ok: true,
      url,
      page_title: pageTitle,
      is_private_page: isSelfContext || items.some((x) => x.is_private),
      dom_count: domMap.size,
      captured_count: capturedList.length,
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

/// 注入到不可见后台小黑盒解析器 WebView（heybox-resolver）的脚本。
/// 同时从 4 个通道提取真实视频流（MP4 / HLS .m3u8）或图文图片列表：
/// 1) 拦截播放器实际请求的 .m3u8 / .mp4 网络流地址；
/// 2) 拦截 api.xiaoheihe.cn 帖子详情 JSON（含富文本 text 块数组与 video 字段）；
/// 3) 检查页面 SSR / Vue / React 状态对象；
/// 4) 兜底扫描页面 <video> / <source> 元素（保持全程静音暂停）。
pub const HEYBOX_RESOLVER_INIT_SCRIPT: &str = r#"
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

  function notifyResolved(fullId) {
    try {
      sigSeq += 1;
      document.title = "__DPF_RES__:" + fullId + ":" + Date.now() + ":" + sigSeq;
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
      // 优先高清 mp4，其次高质量/主 m3u8（避开低清 preview/sd）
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
    notifyResolved(fullId);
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
    // 优先等 JSON detail 提供宽高与标题；若已超过 1.2s 或已有直接流地址则立刻提交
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

    // 1. SSR 状态对象
    try {
      if (window.__NUXT__) walkDetailJson(window.__NUXT__, targetRawId, 0);
      if (!cache[fullId] && window.__INITIAL_STATE__) walkDetailJson(window.__INITIAL_STATE__, targetRawId, 0);
      if (cache[fullId]) return;
    } catch (_) {}

    // 2. 拦截到的直接流地址
    const hinted = interceptedMediaByTarget.get(targetRawId);
    if (hinted && hinted.length > 0) {
      commitResolved(targetRawId, hinted, [], { title: document.title || "" });
      return;
    }

    // 3. 兜底扫描 DOM <video> / <source>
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
"#;


