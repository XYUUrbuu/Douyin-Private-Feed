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
        const parentCls = String(el.parentElement && el.parentElement.className ? el.parentElement.className : "");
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
        obj.video && obj.video.cover && obj.video.cover.urlList,
        obj.video && obj.video.cover && obj.video.cover.url_list,
        obj.video && obj.video.originCover && obj.video.originCover.urlList,
        obj.video && obj.video.origin_cover && obj.video.origin_cover.url_list,
        obj.images && obj.images[0] && obj.images[0].urlList,
        obj.images && obj.images[0] && obj.images[0].url_list,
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
        obj.video && obj.video.originCover && obj.video.originCover.urlList,
        obj.video && obj.video.origin_cover && obj.video.origin_cover.url_list,
        obj.video && obj.video.coverOriginalScale && obj.video.coverOriginalScale.urlList,
        obj.video && obj.video.cover_original_scale && obj.video.cover_original_scale.url_list,
        obj.video && obj.video.cover && obj.video.cover.urlList,
        obj.video && obj.video.cover && obj.video.cover.url_list,
        obj.images && obj.images[0] && obj.images[0].urlList,
        obj.images && obj.images[0] && obj.images[0].url_list,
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
            props && props.awemeInfo,
            props && props.aweme,
            props && props.item,
            props && props.data,
            props && props.post,
            props && props.videoInfo,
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
                  ct > 1000000000 ? new Date(ct * 1000).toISOString() : null,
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
          n.childNodes.length === 1 && n.firstChild && n.firstChild.nodeType === 3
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
        return imgAlt.replace(/^[^：:]{1,20}[：:]\s*/, "").trim() || imgAlt;
      }
      return "";
    }

    const domMap = new Map();
    const postRoot =
      document.querySelector('[data-e2e="user-post-list"]') ||
      document.querySelector('[data-e2e="scroll-list"]') ||
      document;

    const cardNodes = new Set([
      ...postRoot.querySelectorAll("li"),
      ...postRoot.querySelectorAll('a[href*="/video/"], a[href*="/note/"], a[href*="modal_id="]'),
    ]);

    for (const el of cardNodes) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 50 || rect.height < 50) continue;

      const anchor = el.querySelector("a");
      const href = el.getAttribute("href") || (anchor && anchor.getAttribute("href")) || "";
      let awemeId = extractIdFromStr(href);
      const fiberInfo = inspectReactFiber(el);
      if (!awemeId && fiberInfo && fiberInfo.aweme_id) {
        awemeId = fiberInfo.aweme_id;
      }
      if (!awemeId) continue;

      const imgInfo = pickCardImg(el);
      if (!imgInfo.src && !(fiberInfo && fiberInfo.cover_url)) continue;

      const title =
        (fiberInfo && fiberInfo.title) ||
        cleanCardTitle(el, imgInfo.alt) ||
        "私密作品 " + awemeId.slice(-6);
      const coverUrl = (fiberInfo && fiberInfo.cover_url) || imgInfo.src || null;

      const prev = domMap.get(awemeId);
      domMap.set(awemeId, {
        aweme_id: awemeId,
        title: title.length >= ((prev && prev.title && prev.title.length) || 0) ? title : prev.title,
        cover_url: coverUrl || (prev && prev.cover_url) || null,
        cover_wide_url: (fiberInfo && fiberInfo.cover_wide_url) || (prev && prev.cover_wide_url) || null,
        created_at: (fiberInfo && fiberInfo.created_at) || (prev && prev.created_at) || null,
        source: "dom",
      });
    }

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
          title: item.title || "私密作品 " + item.aweme_id.slice(-6),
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
