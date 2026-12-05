import React, { useEffect, useMemo, useState } from "react";
import { GalleryView } from "./components/GalleryView";
import { FeedView } from "./components/FeedView";
import { ImportModal } from "./components/ImportModal";
import { MOCK_VIDEOS } from "./data/mockVideos";
import {
  loadVideos,
  openDouyinLoginWindow,
  openVideoWindow,
  saveVideos,
} from "./lib/tauriBridge";
import { SortMode, VideoItem, ViewMode } from "./types/video";

export default function App() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [isDemoMode, setIsDemoMode] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>("gallery");
  const [currentIndex, setCurrentIndex] = useState(0);

  // 筛选与排序状态
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [shuffleSeed, setShuffleSeed] = useState(0);

  // 弹窗与提示状态
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    type: "info" | "error";
  } | null>(null);

  const showToast = (message: string, type: "info" | "error" = "info") => {
    setToast({ message, type });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 启动时从本地 JSON 加载作品库；为空时先展示示例数据方便预览
  useEffect(() => {
    loadVideos()
      .then((loaded) => {
        if (loaded.length > 0) {
          setVideos(loaded);
          setIsDemoMode(false);
        } else {
          setVideos(MOCK_VIDEOS);
          setIsDemoMode(true);
        }
      })
      .catch(() => {
        setVideos(MOCK_VIDEOS);
        setIsDemoMode(true);
      });
  }, []);

  const persistVideos = (next: VideoItem[], demo = false) => {
    setVideos(next);
    setIsDemoMode(demo);
    if (!demo) {
      saveVideos(next).catch((err) =>
        console.error("Failed to persist videos:", err)
      );
    }
  };

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    videos.forEach((v) => v.tags.forEach((t) => tagSet.add(t)));
    return Array.from(tagSet);
  }, [videos]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = videos.filter((v) => {
      if (onlyFavorites && !v.is_favorite) return false;
      if (selectedTag && !v.tags.includes(selectedTag)) return false;
      if (q) {
        const matchTitle = v.title.toLowerCase().includes(q);
        const matchTag = v.tags.some((t) => t.toLowerCase().includes(q));
        const matchNote = (v.note || "").toLowerCase().includes(q);
        const matchId = v.aweme_id.includes(q);
        if (!matchTitle && !matchTag && !matchNote && !matchId) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortMode === "newest") {
      sorted.sort((a, b) => b.created_at.localeCompare(a.created_at));
    } else if (sortMode === "oldest") {
      sorted.sort((a, b) => a.created_at.localeCompare(b.created_at));
    } else if (sortMode === "views") {
      sorted.sort((a, b) => b.view_count - a.view_count);
    } else if (sortMode === "shuffle") {
      // 确定性洗牌，点击「随机」时通过 shuffleSeed 刷新顺序
      for (let i = sorted.length - 1; i > 0; i--) {
        const j = Math.abs((i * 31 + shuffleSeed * 17) % (i + 1));
        [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
      }
    }
    return sorted;
  }, [videos, searchQuery, selectedTag, onlyFavorites, sortMode, shuffleSeed]);

  const handleSortChange = (mode: SortMode) => {
    setSortMode(mode);
    if (mode === "shuffle") {
      setShuffleSeed((s) => s + 1);
    }
  };

  const handleToggleFavorite = (awemeId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const next = videos.map((v) =>
      v.aweme_id === awemeId ? { ...v, is_favorite: !v.is_favorite } : v
    );
    persistVideos(next, isDemoMode);
  };

  const handleImportVideos = (newItems: VideoItem[]) => {
    const base = isDemoMode ? [] : videos;
    const existingIds = new Set(base.map((v) => v.aweme_id));
    const uniqueNew = newItems.filter((item) => !existingIds.has(item.aweme_id));
    const merged = [...uniqueNew, ...base];
    persistVideos(merged, false);
    showToast(
      uniqueNew.length > 0
        ? `已导入 ${uniqueNew.length} 条作品并保存到本地`
        : "所选作品已存在于作品库中"
    );
  };

  const handleSelectVideo = (index: number) => {
    setCurrentIndex(index);
    setViewMode("feed");
  };

  const handleOpenLoginWindow = () => {
    openDouyinLoginWindow()
      .then(() =>
        showToast("已打开内置抖音登录窗口，登录态将持久化保存")
      )
      .catch((err) => {
        console.error("Failed to open login window:", err);
        showToast(`打开登录窗口失败: ${String(err)}`, "error");
      });
  };

  const handleOpenPlayerWindow = (video: VideoItem) => {
    // 累加本地观看次数
    const next = videos.map((v) =>
      v.aweme_id === video.aweme_id
        ? { ...v, view_count: v.view_count + 1 }
        : v
    );
    persistVideos(next, isDemoMode);
    openVideoWindow(video.aweme_id, video.title).catch((err) => {
      console.error("Failed to open video window:", err);
      showToast(`打开播放窗口失败: ${String(err)}`, "error");
    });
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-dy-bg text-dy-text">
      {viewMode === "gallery" ? (
        <GalleryView
          videos={filteredVideos}
          allTags={allTags}
          searchQuery={searchQuery}
          selectedTag={selectedTag}
          onlyFavorites={onlyFavorites}
          sortMode={sortMode}
          isDemoMode={isDemoMode}
          onSearchChange={setSearchQuery}
          onSelectTag={setSelectedTag}
          onToggleOnlyFavorites={() => setOnlyFavorites((v) => !v)}
          onSortChange={handleSortChange}
          onSelectVideo={handleSelectVideo}
          onToggleFavorite={handleToggleFavorite}
          onOpenImport={() => setIsImportOpen(true)}
          onOpenLogin={handleOpenLoginWindow}
          onStartFeed={() => handleSelectVideo(0)}
        />
      ) : (
        <FeedView
          videos={filteredVideos}
          currentIndex={Math.min(currentIndex, Math.max(0, filteredVideos.length - 1))}
          onChangeIndex={setCurrentIndex}
          onBackToGallery={() => setViewMode("gallery")}
          onToggleFavorite={(id) => handleToggleFavorite(id)}
          onOpenPlayerWindow={handleOpenPlayerWindow}
        />
      )}

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImport={handleImportVideos}
      />

      {toast && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2">
          <div
            className={`rounded-full px-4 py-2 text-xs font-medium shadow-xl backdrop-blur-md ${
              toast.type === "error"
                ? "border border-rose-500/40 bg-rose-950/90 text-rose-100"
                : "border border-white/15 bg-dy-card/95 text-dy-text"
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}
