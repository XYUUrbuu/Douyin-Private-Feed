/// 注入到抖音登录/私密页窗口的轻量被动监听脚本。
/// 合规边界：绝不主动发起任何额外请求或高频爬虫接口，仅在用户自己滚动浏览「我的 -> 私密」时，
/// 被动记录抖音网页自身正常拉取并渲染过的 aweme_list 信息（解决 200+ 作品虚拟滚动卸载旧 DOM 的问题）。
pub const DOUYIN_SYNC_INIT_SCRIPT: &str = r#"
(function () {
  if (window.__DPF_SYNC_INSTALLED__) return;
  window.__DPF_SYNC_INSTALLED__ = true;

  const store = (window.__DPF_CAPTURED__ = window.__DPF_CAPTURED__ || new Map());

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

  function recordAweme(item, sourceHint) {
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
      sourceHint === "private";

    const prev = store.get(id);
    store.set(id, {
      aweme_id: id,
      title: title || prev?.title || "",
      cover_url: coverUrl || prev?.cover_url || null,
      created_at: createdAt || prev?.created_at || null,
      is_private: Boolean(isPrivate || prev?.is_private),
      source: sourceHint || prev?.source || "network",
    });
  }

  function shouldObserveUrl(urlStr) {
    if (!urlStr || !urlStr.includes("/aweme/v1/web/")) return false;
    // 排除推荐流、搜索流、相关推荐等非个人作品列表接口，避免混入他人公开视频
    const ignored = [
      "/tab/feed",
      "/aweme/feed",
      "/aweme/related",
      "/general/search",
      "/search/item",
      "/module/feed",
      "/channel/feed",
    ];
    if (ignored.some((p) => urlStr.includes(p))) return false;
    return (
      urlStr.includes("/aweme/post") ||
      urlStr.includes("/aweme/private") ||
      urlStr.includes("/aweme/favorite") ||
      urlStr.includes("/aweme/list") ||
      urlStr.includes("/aweme/v1/web/aweme/")
    );
  }

  function inspectPayload(data, url) {
    if (!data || typeof data !== "object") return;
    const urlStr = String(url || "");
    const onPrivateUrl =
      urlStr.includes("private") ||
      location.href.includes("showTab=private") ||
      location.href.includes("tab=private");
    const hint = onPrivateUrl ? "private" : "profile";

    const list = data.aweme_list || data.awemeList || data.data?.aweme_list;
    if (Array.isArray(list)) {
      for (const item of list) {
        recordAweme(item, hint);
      }
    }
  }

  // 被动监听 fetch 响应（仅限个人作品/私密列表 JSON）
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
})();
"#;

/// 在用户点击「提取当前页面已加载作品」时执行的页面提取脚本。
/// 同时结合：1) 当前 DOM 链接/卡片 + React Fiber 属性提取；2) 滚动期间被动缓存的 aweme_list（防虚拟滚动丢失）。
pub const DOUYIN_EXTRACT_SCRIPT: &str = r#"
(function () {
  try {
    const url = location.href || "";
    const pageTitle = document.title || "";
    const isPrivatePage =
      url.includes("showTab=private") ||
      url.includes("tab=private") ||
      Boolean(
        Array.from(document.querySelectorAll('[role="tab"], [data-e2e*="tab"], div, span')).find(
          (el) => {
            const t = (el.textContent || "").trim();
            if (!t.startsWith("私密")) return false;
            const cls = String(el.className || "");
            return (
              el.getAttribute("aria-selected") === "true" ||
              cls.includes("active") ||
              cls.includes("selected")
            );
          }
        )
      );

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
      if (imgAlt && imgAlt.length >= 2) return imgAlt;
      const texts = Array.from(container.querySelectorAll("p, span, div"))
        .map((n) => (n.childNodes.length === 1 && n.firstChild?.nodeType === 3 ? n.textContent.trim() : ""))
        .filter((t) => {
          if (!t || t.length < 2) return false;
          if (/^\d+(\.\d+)?[万wW]?$/.test(t)) return false;
          if (/^\d{1,2}:\d{2}$/.test(t)) return false;
          if (["私密", "置顶", "图文", "合集", "共创", "朋友可见"].includes(t)) return false;
          return true;
        });
      texts.sort((a, b) => b.length - a.length);
      return texts[0] || "";
    }

    const domMap = new Map();

    // 1. 优先扫描当前可见的列表卡片（含 <a> 链接和 React 列表项）
    const cardNodes = new Set([
      ...document.querySelectorAll('a[href*="/video/"], a[href*="/note/"], a[href*="modal_id="]'),
      ...document.querySelectorAll('[data-e2e="user-post-list"] li, [data-e2e="scroll-list"] li'),
    ]);

    for (const el of cardNodes) {
      // 跳过不可见元素（如隐藏 Tab 面板中的旧列表）
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      const href = el.getAttribute("href") || el.querySelector("a")?.getAttribute("href") || "";
      let awemeId = extractIdFromStr(href);
      const fiberInfo = inspectReactFiber(el);
      if (!awemeId && fiberInfo?.aweme_id) {
        awemeId = fiberInfo.aweme_id;
      }
      if (!awemeId) continue;

      const imgInfo = pickCardImg(el);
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

    // 2. 合并滚动过程中被动缓存的 aweme_list
    const capturedStore = window.__DPF_CAPTURED__ instanceof Map ? window.__DPF_CAPTURED__ : new Map();
    const capturedList = Array.from(capturedStore.values());
    const privateCaptured = capturedList.filter((x) => x.is_private);
    const chosenCaptured =
      isPrivatePage && privateCaptured.length > 0 ? privateCaptured : capturedList;

    const merged = new Map();
    // 先放入 DOM 顺序（保持页面可见顺序）
    for (const [id, item] of domMap.entries()) {
      merged.set(id, item);
    }
    // 再用被动缓存补全元数据与被虚拟滚动卸载的早期条目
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
      } else if (isPrivatePage || domMap.size === 0) {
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
