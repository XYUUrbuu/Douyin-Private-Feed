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
      if (!rawId && compInfo && compInfo.raw_id) rawId = compInfo.raw_id;
      if (!rawId || !/^\d{5,18}$/.test(rawId)) continue;

      const fullId = "heybox_" + rawId;
      const textContent = (el.innerText || "").trim();
      const lines = textContent
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length >= 2 && !/^\d+$/.test(l) && !/^\d{1,2}:\d{2}$/.test(l) && l !== "仅自己可见" && l !== "编辑" && l !== "删除");
      const title = (compInfo && compInfo.title) || lines[0] || ("小黑盒视频 " + rawId.slice(-6));
      const coverUrl = (compInfo && typeof compInfo.cover_url === "string" ? compInfo.cover_url : null) || pickImg(el);
      const isPrivate = Boolean((compInfo && compInfo.is_private) || textContent.includes("仅自己可见") || textContent.includes("私密"));
      const hasVideo = Boolean(
        (compInfo && compInfo.has_video) ||
        el.querySelector("video") ||
        el.querySelector('[class*="play"], [class*="video"], [class*="duration"]') ||
        /\d{1,2}:\d{2}/.test(textContent)
      );

      const prev = domMap.get(fullId);
      domMap.set(fullId, {
        aweme_id: fullId,
        platform: "heybox",
        title: title.length >= (prev && prev.title ? prev.title.length : 0) ? title : prev.title,
        cover_url: coverUrl || (prev && prev.cover_url) || null,
        created_at: (prev && prev.created_at) || null,
        is_private: Boolean(isPrivate || (prev && prev.is_private)),
        has_video: Boolean(hasVideo || (prev && prev.has_video)),
        source_url: "https://www.xiaoheihe.cn/app/bbs/link/" + rawId,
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
