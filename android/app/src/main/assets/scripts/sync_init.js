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
        const parentCls = String(el.parentElement && el.parentElement.className ? el.parentElement.className : "");
        const style = getComputedStyle(el);
        const color = style.color || "";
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
          if (rect.width > 20 && rect.height > 14 && rect.top > 80 && rect.top < 800) {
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
      item && item.video && item.video.cover && item.video.cover.url_list,
      item && item.video && item.video.cover && item.video.cover.urlList,
      item && item.video && item.video.origin_cover && item.video.origin_cover.url_list,
      item && item.video && item.video.originCover && item.video.originCover.urlList,
      item && item.video && item.video.dynamic_cover && item.video.dynamic_cover.url_list,
      item && item.images && item.images[0] && item.images[0].url_list,
      item && item.images && item.images[0] && item.images[0].urlList,
    ]);
  }

  function pickWideCoverUrl(item) {
    return pickFromUrlLists([
      item && item.video && item.video.origin_cover && item.video.origin_cover.url_list,
      item && item.video && item.video.originCover && item.video.originCover.urlList,
      item && item.video && item.video.cover_original_scale && item.video.cover_original_scale.url_list,
      item && item.video && item.video.coverOriginalScale && item.video.coverOriginalScale.urlList,
      item && item.video && item.video.cover && item.video.cover.url_list,
      item && item.video && item.video.cover && item.video.cover.urlList,
      item && item.images && item.images[0] && item.images[0].url_list,
      item && item.images && item.images[0] && item.images[0].urlList,
    ]);
  }

  function notifyCapturedCount() {
    try {
      if (window.__DPF_BROWSER_NATIVE__ && typeof window.__DPF_BROWSER_NATIVE__.onCapturedCount === "function") {
        let count = 0;
        for (const v of store.values()) {
          if (v && v.is_private) count += 1;
        }
        window.__DPF_BROWSER_NATIVE__.onCapturedCount(count);
      }
    } catch (_) {}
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
      createTime > 1000000000
        ? new Date(createTime * 1000).toISOString()
        : null;

    const status = item.status || {};
    const privateStatus = status.private_status !== undefined ? status.private_status : status.privateStatus;
    const isPrivate =
      privateStatus === 2 ||
      status.is_private === true ||
      item.is_private === true ||
      String(reqUrl || "").includes("private") ||
      isPrivatePillActive();

    const prev = store.get(id);
    store.set(id, {
      aweme_id: id,
      title: title || (prev && prev.title) || "",
      cover_url: coverUrl || (prev && prev.cover_url) || null,
      cover_wide_url: coverWideUrl || (prev && prev.cover_wide_url) || null,
      created_at: createdAt || (prev && prev.created_at) || null,
      is_private: Boolean(isPrivate || (prev && prev.is_private)),
      source: isPrivate ? "private_network" : "post_network",
    });
    notifyCapturedCount();
  }

  function shouldObserveUrl(urlStr) {
    if (!urlStr || !urlStr.includes("/aweme/v1/web/")) return false;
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
    const list = data.aweme_list || data.awemeList || (data.data && data.data.aweme_list);
    if (Array.isArray(list)) {
      for (const item of list) {
        recordAweme(item, url);
      }
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
        if (shouldObserveUrl(reqUrl)) {
          resp
            .clone()
            .json()
            .then((json) => inspectPayload(json, reqUrl))
            .catch(() => {});
        }
      } catch (_) {}
      return resp;
    };
  }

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
              inspectPayload(JSON.parse(this.responseText), this.__dpf_url);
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
        if (rect.width > 20 && rect.height > 14 && rect.top > 80 && rect.top < 800) {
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
