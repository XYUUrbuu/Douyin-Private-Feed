import React, { useEffect, useMemo, useRef, useState } from "react";
import { GalleryView } from "./components/GalleryView";
import { FeedView } from "./components/FeedView";
import { ImportModal } from "./components/ImportModal";
import { CategoryModal } from "./components/CategoryModal";
import { MOCK_VIDEOS } from "./data/mockVideos";
import {
  downloadCoversBatch,
  exportBackupJson,
  getDataPaths,
  isAndroidApp,
  listenAndroidExtractResult,
  listenCoverProgress,
  loadCategories,
  loadVideos,
  openDouyinLoginWindow,
  openVideoWindow,
  saveCategories,
  saveVideos,
  setWindowMode,
} from "./lib/tauriBridge";
import {
  CategoryColorKey,
  CategoryItem,
  CoverTask,
  DataPaths,
  ExtractResult,
  getCategoryDisplayName,
  getDirectOnlyCategoryVideoSet,
  getEffectiveCategoryVideoSet,
  makeSubUncategorizedId,
  parseSubUncategorizedParentId,
  PlayerMode,
  SortMode,
  UNCATEGORIZED_ID,
  VideoItem,
  ViewMode,
} from "./types/video";

export default function App() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [isDemoMode, setIsDemoMode] = useState(true);
  const [dataPaths, setDataPaths] = useState<DataPaths | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("gallery");
  const [playerMode, setPlayerMode] = useState<PlayerMode>("theater");
  const [currentIndex, setCurrentIndex] = useState(0);
  // 进入播放时锁定当前队列顺序，避免在「常看」排序下 view_count+1 实时重排导致画面抽搐跳集
  const [playbackQueueIds, setPlaybackQueueIds] = useState<string[] | null>(
    null
  );

  // 筛选与排序状态
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    null
  );
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [shuffleSeed, setShuffleSeed] = useState(0);

  // 弹窗、封面缓存进度与提示状态
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [androidExtractPayload, setAndroidExtractPayload] =
    useState<ExtractResult | null>(null);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const childBackHandlerRef = useRef<(() => boolean) | null>(null);
  const [categoryModalInitialId, setCategoryModalInitialId] = useState<
    string | null
  >(null);
  const [categoryModalCreateParentId, setCategoryModalCreateParentId] =
    useState<string | null>(null);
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

  const categoriesRef = useRef<CategoryItem[]>(categories);
  categoriesRef.current = categories;

  const showToast = (message: string, type: "info" | "error" = "info") => {
    setToast({ message, type });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 启动时读取数据路径、本地 JSON 作品库与分类分组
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

    loadCategories()
      .then((loaded) => setCategories(loaded))
      .catch(() => setCategories([]));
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

  // 监听 Android 内置抖音浏览器底部「一键提取并导入」推送结果
  useEffect(() => {
    const unlisten = listenAndroidExtractResult((res) => {
      setAndroidExtractPayload(res);
      setIsImportOpen(true);
    });
    return unlisten;
  }, []);

  // 统一处理 Android 物理返回键 / 全面屏侧滑返回手势
  useEffect(() => {
    window.__DPF_HANDLE_BACK__ = () => {
      if (isImportOpen) {
        setIsImportOpen(false);
        return "handled";
      }
      if (isCategoryModalOpen) {
        setIsCategoryModalOpen(false);
        setCategoryModalCreateParentId(null);
        return "handled";
      }
      if (childBackHandlerRef.current && childBackHandlerRef.current()) {
        return "handled";
      }
      if (viewMode === "feed") {
        setViewMode("gallery");
        setPlaybackQueueIds(null);
        return "handled";
      }
      return "exit";
    };
    return () => {
      delete window.__DPF_HANDLE_BACK__;
    };
  }, [isImportOpen, isCategoryModalOpen, viewMode]);

  // 自动在画廊模式、紧凑 9:16 竖屏上下刷模式、大屏横屏影院模式之间切换窗口尺寸（打开弹窗时临时恢复画廊宽屏）
  useEffect(() => {
    if (viewMode === "gallery" || isCategoryModalOpen || isImportOpen) {
      setWindowMode("gallery").catch(() => {});
      return;
    }
    setWindowMode(playerMode === "feed" ? "feed" : "theater").catch(() => {});
  }, [viewMode, playerMode, isCategoryModalOpen, isImportOpen]);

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

  const persistCategories = (next: CategoryItem[]) => {
    setCategories(next);
    saveCategories(next).catch((err) => {
      console.error("Failed to persist categories:", err);
      showToast(`保存分类分组失败: ${String(err)}`, "error");
    });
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

  const categorizedIdSet = useMemo(() => {
    const set = new Set<string>();
    categories.forEach((c) => c.video_ids.forEach((id) => set.add(id)));
    return set;
  }, [categories]);

  const uncategorizedCount = useMemo(
    () => videos.filter((v) => !categorizedIdSet.has(v.aweme_id)).length,
    [videos, categorizedIdSet]
  );

  const selectedCategoryVideoSet = useMemo(() => {
    if (!selectedCategoryId || selectedCategoryId === UNCATEGORIZED_ID) {
      return null;
    }
    const subUncatParentId = parseSubUncategorizedParentId(selectedCategoryId);
    if (subUncatParentId) {
      return getDirectOnlyCategoryVideoSet(categories, subUncatParentId);
    }
    if (!categories.some((c) => c.id === selectedCategoryId)) {
      return null;
    }
    return getEffectiveCategoryVideoSet(categories, selectedCategoryId);
  }, [categories, selectedCategoryId]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = videos.filter((v) => {
      if (selectedCategoryId === UNCATEGORIZED_ID) {
        if (categorizedIdSet.has(v.aweme_id)) return false;
      } else if (selectedCategoryVideoSet) {
        if (!selectedCategoryVideoSet.has(v.aweme_id)) return false;
      }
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
  }, [
    videos,
    searchQuery,
    selectedCategoryId,
    selectedCategoryVideoSet,
    categorizedIdSet,
    selectedTag,
    sortMode,
    shuffleSeed,
  ]);

  // 播放视图使用的稳定队列：保持进入播放瞬间的顺序不变，同时实时反映最新标题/标签/分类/计数
  const playbackVideos = useMemo(() => {
    if (!playbackQueueIds) return filteredVideos;
    const byId = new Map(videos.map((v) => [v.aweme_id, v]));
    const resolved: VideoItem[] = [];
    for (const id of playbackQueueIds) {
      const item = byId.get(id);
      if (item) resolved.push(item);
    }
    return resolved;
  }, [playbackQueueIds, videos, filteredVideos]);

  // 分类 CRUD（最多支持两级：一级分类 -> 二级子分类）
  const handleCreateCategory = (
    name: string,
    color: CategoryColorKey,
    parentId: string | null = null
  ): CategoryItem | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;

    let normalizedParentId: string | null = null;
    let parentCat: CategoryItem | null = null;
    if (parentId) {
      parentCat =
        categoriesRef.current.find((c) => c.id === parentId) || null;
      if (!parentCat) {
        showToast("上级分类不存在", "error");
        return null;
      }
      if (parentCat.parent_id) {
        showToast("最多支持两级分类，不能在二级分类下继续新建子分类", "error");
        return null;
      }
      normalizedParentId = parentCat.id;
    }

    const siblingExists = categoriesRef.current.some(
      (c) =>
        (c.parent_id || null) === normalizedParentId && c.name === trimmed
    );
    if (siblingExists) {
      showToast(
        parentCat
          ? `「${parentCat.name}」下已存在二级分类「${trimmed}」`
          : `一级分类「${trimmed}」已存在`,
        "error"
      );
      return null;
    }

    const created: CategoryItem = {
      id: `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      color,
      video_ids: [],
      created_at: new Date().toISOString(),
      ...(normalizedParentId ? { parent_id: normalizedParentId } : {}),
    };
    persistCategories([...categoriesRef.current, created]);
    showToast(
      parentCat
        ? `已在「${parentCat.name}」下新建二级分类「${trimmed}」`
        : `已创建分类「${trimmed}」`
    );
    return created;
  };

  const handleRenameCategory = (
    categoryId: string,
    name: string,
    color: CategoryColorKey
  ) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const target = categoriesRef.current.find((c) => c.id === categoryId);
    if (!target) return;
    const siblingConflict = categoriesRef.current.some(
      (c) =>
        c.id !== categoryId &&
        (c.parent_id || null) === (target.parent_id || null) &&
        c.name === trimmed
    );
    if (siblingConflict) {
      showToast(`同级分类下已存在「${trimmed}」`, "error");
      return;
    }
    const next = categoriesRef.current.map((c) =>
      c.id === categoryId ? { ...c, name: trimmed, color } : c
    );
    persistCategories(next);
  };

  const handleDeleteCategory = (categoryId: string) => {
    const target = categoriesRef.current.find((c) => c.id === categoryId);
    if (!target) return;

    if (!target.parent_id) {
      const childIds = new Set(
        categoriesRef.current
          .filter((c) => c.parent_id === target.id)
          .map((c) => c.id)
      );
      const next = categoriesRef.current.filter(
        (c) => c.id !== target.id && !childIds.has(c.id)
      );
      persistCategories(next);
      if (
        selectedCategoryId === target.id ||
        (selectedCategoryId && childIds.has(selectedCategoryId)) ||
        selectedCategoryId === makeSubUncategorizedId(target.id)
      ) {
        setSelectedCategoryId(null);
      }
      showToast(
        childIds.size > 0
          ? `已删除分类「${target.name}」及其 ${childIds.size} 个二级分类（原视频不受影响）`
          : `已删除分类「${target.name}」（原视频不受影响）`
      );
    } else {
      const next = categoriesRef.current.filter((c) => c.id !== target.id);
      persistCategories(next);
      if (selectedCategoryId === target.id) {
        setSelectedCategoryId(target.parent_id);
      }
      showToast(`已删除二级分类「${target.name}」（视频仍保留在上级分类中）`);
    }
  };

  const handleSetCategoryVideos = (categoryId: string, videoIds: string[]) => {
    const target = categoriesRef.current.find((c) => c.id === categoryId);
    if (!target) return;
    const unique = Array.from(new Set(videoIds));
    const uniqueSet = new Set(unique);

    let next: CategoryItem[];
    if (target.parent_id) {
      // 修改二级子分类：新增到子分类的视频同步确保属于上级一级分类
      const parentId = target.parent_id;
      next = categoriesRef.current.map((c) => {
        if (c.id === categoryId) {
          return { ...c, video_ids: unique };
        }
        if (c.id === parentId) {
          const merged = new Set(c.video_ids);
          unique.forEach((id) => merged.add(id));
          return { ...c, video_ids: Array.from(merged) };
        }
        return c;
      });
    } else {
      // 修改一级分类：从一级分类移出的视频同步从其所有二级子分类移出
      next = categoriesRef.current.map((c) => {
        if (c.id === categoryId) {
          return { ...c, video_ids: unique };
        }
        if (c.parent_id === categoryId) {
          return {
            ...c,
            video_ids: c.video_ids.filter((id) => uniqueSet.has(id)),
          };
        }
        return c;
      });
    }
    persistCategories(next);
  };

  const handleToggleVideoInCategory = (awemeId: string, categoryId: string) => {
    const target = categoriesRef.current.find((c) => c.id === categoryId);
    if (!target) return;

    let next: CategoryItem[];
    if (target.parent_id) {
      const parentId = target.parent_id;
      const exists = target.video_ids.includes(awemeId);
      next = categoriesRef.current.map((c) => {
        if (c.id === categoryId) {
          return {
            ...c,
            video_ids: exists
              ? c.video_ids.filter((id) => id !== awemeId)
              : [...c.video_ids, awemeId],
          };
        }
        if (!exists && c.id === parentId && !c.video_ids.includes(awemeId)) {
          return { ...c, video_ids: [...c.video_ids, awemeId] };
        }
        return c;
      });
    } else {
      const exists = getEffectiveCategoryVideoSet(
        categoriesRef.current,
        categoryId
      ).has(awemeId);
      next = categoriesRef.current.map((c) => {
        if (c.id === categoryId) {
          return {
            ...c,
            video_ids: exists
              ? c.video_ids.filter((id) => id !== awemeId)
              : Array.from(new Set([...c.video_ids, awemeId])),
          };
        }
        if (exists && c.parent_id === categoryId) {
          return {
            ...c,
            video_ids: c.video_ids.filter((id) => id !== awemeId),
          };
        }
        return c;
      });
    }
    persistCategories(next);
  };

  const handleAddVideosToCategory = (
    videoIds: string[],
    categoryId: string
  ) => {
    const target = categoriesRef.current.find((c) => c.id === categoryId);
    if (!target || videoIds.length === 0) return;
    const addSet = new Set(videoIds);
    const parentId = target.parent_id || null;
    const next = categoriesRef.current.map((c) => {
      if (c.id === categoryId || (parentId && c.id === parentId)) {
        const merged = new Set(c.video_ids);
        addSet.forEach((id) => merged.add(id));
        return { ...c, video_ids: Array.from(merged) };
      }
      return c;
    });
    persistCategories(next);
    showToast(
      `已将 ${videoIds.length} 个视频归入「${getCategoryDisplayName(
        categoriesRef.current,
        categoryId
      )}」`
    );
  };

  const handleRemoveVideosFromCategory = (
    videoIds: string[],
    categoryId: string
  ) => {
    const target = categoriesRef.current.find((c) => c.id === categoryId);
    if (!target || videoIds.length === 0) return;
    const removeSet = new Set(videoIds);
    const isRoot = !target.parent_id;
    const next = categoriesRef.current.map((c) => {
      if (c.id === categoryId || (isRoot && c.parent_id === categoryId)) {
        return {
          ...c,
          video_ids: c.video_ids.filter((id) => !removeSet.has(id)),
        };
      }
      return c;
    });
    persistCategories(next);
    showToast(
      `已从「${getCategoryDisplayName(
        categoriesRef.current,
        categoryId
      )}」移出 ${videoIds.length} 个视频`
    );
  };

  const handleOpenCategoryManager = (
    categoryId: string | null = null,
    createSubUnderParentId: string | null = null
  ) => {
    setCategoryModalInitialId(categoryId);
    setCategoryModalCreateParentId(createSubUnderParentId);
    setIsCategoryModalOpen(true);
  };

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
    patch: Partial<Pick<VideoItem, "tags" | "note" | "badge" | "rotation">>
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

  // 导出跨设备（电脑 ↔ 安卓）完整 JSON 备份（视频索引 + 两级分类 + 标签 + 备注 + 旋转角度）
  const handleExportBackup = async () => {
    const cleanVideos = (isDemoMode ? [] : videosRef.current).map((v) => {
      const { cover_local: _ignored, ...rest } = v;
      return rest;
    });
    const payload = {
      version: 1,
      app: "douyin-private-feed",
      exported_at: new Date().toISOString(),
      videos: cleanVideos,
      categories: categoriesRef.current,
    };
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(
      2,
      "0"
    )}${String(now.getDate()).padStart(2, "0")}-${String(
      now.getHours()
    ).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
    const filename = `douyin-private-backup-${stamp}.json`;
    try {
      const savedLocation = await exportBackupJson(
        filename,
        JSON.stringify(payload, null, 2)
      );
      showToast(
        `已导出备份（${cleanVideos.length} 条视频，${categoriesRef.current.length} 个分类）：${savedLocation}`
      );
    } catch (err) {
      showToast(`导出备份失败: ${String(err)}`, "error");
    }
  };

  // 导入跨设备 JSON 备份（兼容完整备份文件、原始 videos.json 或 categories.json）
  const handleImportBackup = (
    incomingVideos: VideoItem[] | null,
    incomingCategories: CategoryItem[] | null,
    replaceCategories = false
  ) => {
    let importedVideoCount = 0;
    let importedCatCount = 0;
    let mergedVideosForCache: VideoItem[] | null = null;

    if (incomingVideos && incomingVideos.length > 0) {
      const base = isDemoMode ? [] : videosRef.current;
      const byId = new Map(base.map((v) => [v.aweme_id, v]));
      const added: VideoItem[] = [];

      for (const raw of incomingVideos) {
        const id = String(raw.aweme_id || "").trim();
        if (!/^\d{15,22}$/.test(id)) continue;
        const existing = byId.get(id);
        const normalized: VideoItem = {
          aweme_id: id,
          title: String(raw.title || `私密作品 ${id.slice(-6)}`),
          cover_url: raw.cover_url || existing?.cover_url,
          cover_local: existing?.cover_local,
          badge: raw.badge ?? existing?.badge,
          tags: Array.isArray(raw.tags)
            ? Array.from(new Set([...(existing?.tags || []), ...raw.tags]))
            : existing?.tags || [],
          is_favorite: Boolean(raw.is_favorite ?? existing?.is_favorite ?? false),
          view_count: Math.max(Number(raw.view_count || 0), existing?.view_count || 0),
          created_at: raw.created_at || existing?.created_at || new Date().toISOString(),
          note: raw.note ?? existing?.note,
          rotation: raw.rotation ?? existing?.rotation,
        };
        if (existing) {
          byId.set(id, normalized);
        } else {
          added.push(normalized);
        }
        importedVideoCount += 1;
      }

      const merged = [...added, ...Array.from(byId.values())];
      persistVideos(merged, false);
      mergedVideosForCache = merged;
    }

    if (incomingCategories && incomingCategories.length > 0) {
      // 清洗并校验两级分类约束
      const validIncoming = incomingCategories
        .filter((c) => c && typeof c.id === "string" && typeof c.name === "string")
        .map((c) => ({
          id: c.id.trim(),
          name: c.name.trim(),
          color: c.color || "rose",
          video_ids: Array.isArray(c.video_ids)
            ? Array.from(new Set(c.video_ids.map((x) => String(x))))
            : [],
          created_at: c.created_at || new Date().toISOString(),
          ...(c.parent_id && c.parent_id.trim() && c.parent_id !== c.id
            ? { parent_id: c.parent_id.trim() }
            : {}),
        }))
        .filter((c) => c.id && c.name);

      const mergedCats: CategoryItem[] = replaceCategories
        ? []
        : [...categoriesRef.current];
      const catById = new Map(mergedCats.map((c) => [c.id, c]));

      for (const c of validIncoming) {
        const prev = catById.get(c.id);
        if (prev) {
          catById.set(c.id, {
            ...prev,
            name: c.name,
            color: c.color,
            parent_id: c.parent_id,
            video_ids: Array.from(new Set([...prev.video_ids, ...c.video_ids])),
          });
        } else {
          catById.set(c.id, c);
        }
        importedCatCount += 1;
      }

      const allMerged = Array.from(catById.values());
      const rootSet = new Set(allMerged.filter((c) => !c.parent_id).map((c) => c.id));
      const sanitized = allMerged.map((c) =>
        c.parent_id && !rootSet.has(c.parent_id)
          ? { ...c, parent_id: undefined }
          : c
      );
      persistCategories(sanitized);
    }

    const parts: string[] = [];
    if (importedVideoCount > 0) parts.push(`${importedVideoCount} 条视频`);
    if (importedCatCount > 0) parts.push(`${importedCatCount} 个分类`);
    showToast(parts.length > 0 ? `备份恢复成功：已导入 ${parts.join("、")}` : "未在文件中找到有效数据");

    if (mergedVideosForCache) {
      void runCoverCache(mergedVideosForCache);
    }
  };

  const handleSelectVideo = (index: number) => {
    setPlaybackQueueIds(filteredVideos.map((v) => v.aweme_id));
    setPlayerMode(isAndroidApp() ? "feed" : "theater");
    setCurrentIndex(index);
    setViewMode("feed");
  };

  const handleStartFeed = () => {
    setPlaybackQueueIds(filteredVideos.map((v) => v.aweme_id));
    setPlayerMode("feed");
    setCurrentIndex(0);
    setViewMode("feed");
  };

  const handleBackToGallery = () => {
    setViewMode("gallery");
    setPlaybackQueueIds(null);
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
          allVideos={videos}
          totalVideoCount={videos.length}
          uncategorizedCount={uncategorizedCount}
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          allTags={allTags}
          dataDir={dataPaths?.data_dir}
          searchQuery={searchQuery}
          selectedTag={selectedTag}
          sortMode={sortMode}
          isDemoMode={isDemoMode}
          missingCoverCount={missingCoverCount}
          coverSyncProgress={coverSyncProgress}
          onSearchChange={setSearchQuery}
          onSelectCategory={setSelectedCategoryId}
          onSelectTag={setSelectedTag}
          onSortChange={handleSortChange}
          onSelectVideo={handleSelectVideo}
          onToggleFavorite={handleToggleFavorite}
          onToggleVideoInCategory={handleToggleVideoInCategory}
          onCreateCategory={handleCreateCategory}
          onRenameCategory={handleRenameCategory}
          onDeleteCategory={handleDeleteCategory}
          onAddVideosToCategory={handleAddVideosToCategory}
          onRemoveVideosFromCategory={handleRemoveVideosFromCategory}
          onOpenCategoryManager={handleOpenCategoryManager}
          onOpenImport={() => setIsImportOpen(true)}
          onOpenLogin={handleOpenLoginWindow}
          onStartFeed={handleStartFeed}
          onCacheMissingCovers={() => void runCoverCache(videos)}
          backHandlerRef={childBackHandlerRef}
        />
      ) : (
        <FeedView
          videos={playbackVideos}
          categories={categories}
          playerMode={playerMode}
          activeCategoryName={
            selectedCategoryId
              ? getCategoryDisplayName(categories, selectedCategoryId) || null
              : null
          }
          allTags={allTags}
          dataDir={dataPaths?.data_dir}
          currentIndex={Math.min(
            currentIndex,
            Math.max(0, playbackVideos.length - 1)
          )}
          isObstructed={isImportOpen || isCategoryModalOpen}
          onChangeIndex={setCurrentIndex}
          onChangePlayerMode={setPlayerMode}
          onBackToGallery={handleBackToGallery}
          onToggleFavorite={(id) => handleToggleFavorite(id)}
          onToggleVideoInCategory={handleToggleVideoInCategory}
          onOpenCategoryManager={handleOpenCategoryManager}
          onOpenLogin={handleOpenLoginWindow}
          onUpdateVideo={handleUpdateVideo}
          onRecordView={handleRecordView}
          onOpenPlayerWindow={handleOpenPlayerWindow}
          onNotify={showToast}
          backHandlerRef={childBackHandlerRef}
        />
      )}

      <ImportModal
        isOpen={isImportOpen}
        existingIds={existingIdSet}
        totalVideosCount={isDemoMode ? 0 : videos.length}
        totalCategoriesCount={categories.length}
        externalExtractResult={androidExtractPayload}
        onConsumeExternalExtract={() => setAndroidExtractPayload(null)}
        onClose={() => setIsImportOpen(false)}
        onImport={handleImportVideos}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
      />

      <CategoryModal
        isOpen={isCategoryModalOpen}
        initialCategoryId={categoryModalInitialId}
        initialCreateParentId={categoryModalCreateParentId}
        categories={categories}
        videos={videos}
        dataDir={dataPaths?.data_dir}
        onClose={() => {
          setIsCategoryModalOpen(false);
          setCategoryModalCreateParentId(null);
        }}
        onCreateCategory={handleCreateCategory}
        onRenameCategory={handleRenameCategory}
        onDeleteCategory={handleDeleteCategory}
        onSetCategoryVideos={handleSetCategoryVideos}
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
