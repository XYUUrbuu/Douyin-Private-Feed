import React, { useEffect, useMemo, useRef, useState } from "react";
import { GalleryView } from "./components/GalleryView";
import { FeedView } from "./components/FeedView";
import { ImportModal } from "./components/ImportModal";
import { MOCK_VIDEOS } from "./data/mockVideos";
import {
  downloadCoversBatch,
  getDataPaths,
  listenCoverProgress,
  loadVideos,
  openDouyinLoginWindow,
  openVideoWindow,
  saveVideos,
} from "./lib/tauriBridge";
import { CoverTask, DataPaths, SortMode, VideoItem, ViewMode } from "./types/video";

export default function App() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [isDemoMode, setIsDemoMode] = useState(true);
  const [dataPaths, setDataPaths] = useState<DataPaths | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("gallery");
  const [currentIndex, setCurrentIndex] = useState(0);

  // 筛选与排序状态
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [shuffleSeed, setShuffleSeed] = useState(0);

  // 弹窗、封面缓存进度与提示状态
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [coverSyncProgress, setCoverSyncProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: "info" | "error";
  } | null>(null);

  const videosRef = useRef<VideoItem[]>(videos);
  videosRef.current = videos;

  const showToast = (message: string, type: "info" | "error" = "info") => {
    setToast({ message, type });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 启动时读取数据路径与本地 JSON 作品库
  useEffect(() => {
    getDataPaths()
      .then((paths) => setDataPaths(paths))
      .catch(() => {});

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

  // 监听封面批量缓存进度
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listenCoverProgress((evt) => {
      setCoverSyncProgress({ completed: evt.completed, total: evt.total });
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const persistVideos = (next: VideoItem[], demo = false) => {
    setVideos(next);
    setIsDemoMode(demo);
    if (!demo) {
      saveVideos(next).catch((err) => {
        console.error("Failed to persist videos:", err);
        showToast(`保存作品库失败: ${String(err)}`, "error");
      });
    }
  };

  const existingIdSet = useMemo(
    () => new Set(isDemoMode ? [] : videos.map((v) => v.aweme_id)),
    [videos, isDemoMode]
  );

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    videos.forEach((v) => v.tags.forEach((t) => tagSet.add(t)));
    return Array.from(tagSet);
  }, [videos]);

  const missingCoverCount = useMemo(() => {
    if (isDemoMode) return 0;
    return videos.filter((v) => v.cover_url && !v.cover_local).length;
  }, [videos, isDemoMode]);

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
      for (let i = sorted.length - 1; i > 0; i--) {
        const j = Math.abs((i * 31 + shuffleSeed * 17) % (i + 1));
        [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
      }
    }
    return sorted;
  }, [videos, searchQuery, selectedTag, onlyFavorites, sortMode, shuffleSeed]);

  const runCoverCache = async (sourceVideos: VideoItem[]) => {
    const tasks: CoverTask[] = sourceVideos
      .filter((v) => v.cover_url && !v.cover_local)
      .map((v) => ({ aweme_id: v.aweme_id, cover_url: v.cover_url! }));

    if (tasks.length === 0) return;

    setCoverSyncProgress({ completed: 0, total: tasks.length });
    try {
      const result = await downloadCoversBatch(tasks);
      if (result.downloaded.length > 0) {
        const map = new Map(
          result.downloaded.map((d) => [d.aweme_id, d.cover_local])
        );
        const updated = videosRef.current.map((v) => {
          const local = map.get(v.aweme_id);
          return local ? { ...v, cover_local: local } : v;
        });
        persistVideos(updated, false);
      }
      const newlySaved = result.downloaded.length - result.skipped;
      if (result.failed.length > 0) {
        showToast(
          `封面缓存完成：成功 ${result.downloaded.length} 条（新下载 ${newlySaved}），失败 ${result.failed.length} 条`
        );
      } else {
        showToast(`本地封面缓存完成：共就绪 ${result.downloaded.length} 条`);
      }
    } catch (err) {
      showToast(`批量缓存封面失败: ${String(err)}`, "error");
    } finally {
      setCoverSyncProgress(null);
    }
  };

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

  const handleUpdateVideo = (
    awemeId: string,
    patch: Partial<Pick<VideoItem, "tags" | "note" | "badge">>
  ) => {
    const next = videosRef.current.map((v) =>
      v.aweme_id === awemeId ? { ...v, ...patch } : v
    );
    persistVideos(next, isDemoMode);
  };

  const handleRecordView = (awemeId: string) => {
    const next = videosRef.current.map((v) =>
      v.aweme_id === awemeId ? { ...v, view_count: v.view_count + 1 } : v
    );
    persistVideos(next, isDemoMode);
  };

  const handleImportVideos = (newItems: VideoItem[], autoCacheCovers = false) => {
    const base = isDemoMode ? [] : videos;
    const byId = new Map(base.map((v) => [v.aweme_id, v]));
    const added: VideoItem[] = [];
    let updatedCount = 0;

    for (const incoming of newItems) {
      const existing = byId.get(incoming.aweme_id);
      if (existing) {
        // 已存在的作品保留用户的收藏/标签/观看次数/备注，但补全最新封面与更完整标题
        const nextCoverUrl = incoming.cover_url || existing.cover_url;
        const nextTitle =
          existing.title.startsWith("私密作品 ") && incoming.title
            ? incoming.title
            : existing.title;
        if (nextCoverUrl !== existing.cover_url || nextTitle !== existing.title) {
          byId.set(incoming.aweme_id, {
            ...existing,
            title: nextTitle,
            cover_url: nextCoverUrl,
          });
          updatedCount += 1;
        }
      } else {
        added.push(incoming);
      }
    }

    const merged = [...added, ...Array.from(byId.values())];
    persistVideos(merged, false);

    if (added.length > 0 || updatedCount > 0) {
      showToast(
        `同步完成：新增 ${added.length} 条${
          updatedCount > 0 ? `，更新 ${updatedCount} 条元数据` : ""
        }`
      );
    } else {
      showToast("所选作品均已在作品库中");
    }

    if (autoCacheCovers) {
      void runCoverCache(merged);
    }
  };

  const handleSelectVideo = (index: number) => {
    setCurrentIndex(index);
    setViewMode("feed");
  };

  const handleOpenLoginWindow = () => {
    openDouyinLoginWindow()
      .then(() => showToast("已打开内置抖音登录窗口，登录态将持久化保存"))
      .catch((err) => {
        console.error("Failed to open login window:", err);
        showToast(`打开登录窗口失败: ${String(err)}`, "error");
      });
  };

  const handleOpenPlayerWindow = (video: VideoItem) => {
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
          dataDir={dataPaths?.data_dir}
          searchQuery={searchQuery}
          selectedTag={selectedTag}
          onlyFavorites={onlyFavorites}
          sortMode={sortMode}
          isDemoMode={isDemoMode}
          missingCoverCount={missingCoverCount}
          coverSyncProgress={coverSyncProgress}
          onSearchChange={setSearchQuery}
          onSelectTag={setSelectedTag}
          onToggleOnlyFavorites={() => setOnlyFavorites((v) => !v)}
          onSortChange={handleSortChange}
          onSelectVideo={handleSelectVideo}
          onToggleFavorite={handleToggleFavorite}
          onOpenImport={() => setIsImportOpen(true)}
          onOpenLogin={handleOpenLoginWindow}
          onStartFeed={() => handleSelectVideo(0)}
          onCacheMissingCovers={() => void runCoverCache(videos)}
        />
      ) : (
        <FeedView
          videos={filteredVideos}
          allTags={allTags}
          currentIndex={Math.min(
            currentIndex,
            Math.max(0, filteredVideos.length - 1)
          )}
          isObstructed={isImportOpen}
          onChangeIndex={setCurrentIndex}
          onBackToGallery={() => setViewMode("gallery")}
          onToggleFavorite={(id) => handleToggleFavorite(id)}
          onUpdateVideo={handleUpdateVideo}
          onRecordView={handleRecordView}
          onOpenPlayerWindow={handleOpenPlayerWindow}
          onNotify={showToast}
        />
      )}

      <ImportModal
        isOpen={isImportOpen}
        existingIds={existingIdSet}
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
