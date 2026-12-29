(function () {
  if (window.__DPF_HEYBOX_SYNC_INSTALLED__) return;
  window.__DPF_HEYBOX_SYNC_INSTALLED__ = true;

  const store = (window.__DPF_HEYBOX_CAPTURED__ = window.__DPF_HEYBOX_CAPTURED__ || new Map());
  let lastReportedSize = 0;

  function reportCapturedSize() {
    try {
      if (store.size !== lastReportedSize) {
        lastReportedSize = store.size;
        if (window.__DPF_BROWSER_NATIVE__ && typeof window.__DPF_BROWSER_NATIVE__.onCapturedCount === "function") {
          window.__DPF_BROWSER_NATIVE__.onCapturedCount(store.size);
        }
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
    if (rawJsonText && (rawJsonText.includes("仅自己可见") || rawJsonText.includes('"only_self":true'))) {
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

    if (item.comment_id && !item.title && !item.video && !item.imgs && !item.text) return;

    const { cover, hasVideo } = pickHeyboxCoverAndVideo(item);
    const titleRaw = stripHtml(item.title || item.description || item.summary || "");
    const title = titleRaw || ("小黑盒视频 " + rawId.slice(-6));

    let createdAt = null;
    const ts = Number(item.create_at || item.create_time || item.created_at || item.modify_at || 0);
    if (ts > 1000000000000) {
      createdAt = new Date(ts).toISOString();
    } else if (ts > 1000000000) {
      createdAt = new Date(ts * 1000).toISOString();
    }

    const isPrivate =
      detectHeyboxPrivate(item, "") ||
      String(urlHint || "").toLowerCase().includes("private") ||
      String(urlHint || "").toLowerCase().includes("self");

    const sourceUrl =
      normalizeHttpUrl(item.share_url || item.web_url) ||
      ("https://www.xiaoheihe.cn/app/bbs/link/" + rawId);

    const fullId = "heybox_" + rawId;
    const prev = store.get(fullId);
    store.set(fullId, {
      aweme_id: fullId,
      platform: "heybox",
      title: title.length >= (prev && prev.title ? prev.title.length : 0) && !title.startsWith("小黑盒视频 ")
        ? title
        : ((prev && prev.title) || title),
      cover_url: cover || (prev && prev.cover_url) || null,
      created_at: createdAt || (prev && prev.created_at) || null,
      is_private: Boolean(isPrivate || (prev && prev.is_private)),
      has_video: Boolean(hasVideo || (prev && prev.has_video)),
      source_url: sourceUrl || (prev && prev.source_url) || null,
      source: "heybox_network",
    });
    reportCapturedSize();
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
        const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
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
