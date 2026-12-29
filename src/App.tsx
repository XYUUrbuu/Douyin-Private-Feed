import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw, Zap } from "lucide-react";
import { GalleryView } from "./components/GalleryView";
import { FeedView } from "./components/FeedView";
import { ImportModal } from "./components/ImportModal";
import { CategoryModal } from "./components/CategoryModal";
import { DesktopPasscodeGate } from "./components/DesktopPasscodeGate";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { MOCK_VIDEOS } from "./data/mockVideos";
import {
  AccountStatus,
  AppStateData,
  deleteVideosAssets,
  downloadCover,
  downloadCoversBatch,
  exportBackupJson,
  getAccountStatus,
  getDataPaths,
  isAndroidApp,
  isTauriDesktop,
  listenAccountStatusChanged,
  listenAndroidBrowserClosed,
  listenAndroidExtractResult,
  listenAndroidWarmupProgress,
  listenCoverProgress,
  loadAppState,
  loadCategories,
  loadVideos,
  MediaWarmupStatus,
  openDouyinLoginWindow,
  openHeyboxLoginWindow,
  openVideoWindow,
  prefetchVideoBatch,
  saveAppState,
  saveCategories,
  saveVideos,
  setWindowMode,
  startMediaWarmup,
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
  getRawSourceId,
  getVideoPlatform,
  isValidVideoId,
  makeSubUncategorizedId,
  parseSubUncategorizedParentId,
  PlatformFilter,
  PlayerMode,
  SortMode,
  UNCATEGORIZED_ID,
  VideoItem,
  VideoPlatform,
  ViewMode,
} from "./types/video";

export default function App() {
  const [isDesktopUnlocked, setIsDesktopUnlocked] = useState<boolean>(
    () => !isTauriDesktop()
  );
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
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [accountStatus, setAccountStatus] = useState<AccountStatus>({
    douyin_logged_in: false,
    heybox_logged_in: false,
  });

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
  const [warmupStatus, setWarmupStatus] = useState<MediaWarmupStatus | null>(null);
  const [showStartupWarmup, setShowStartupWarmup] = useState(false);
  const startupWarmupStartedRef = useRef(false);
  const startupWarmupTimerRef = useRef<number | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: "info" | "error";
  } | null>(null);
  const [isGalleryBatchMode, setIsGalleryBatchMode] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    description: string;
    detail?: string | null;
    confirmLabel?: string;
    onConfirm: () => void;
  } | null>(null);

  const videosRef = useRef<VideoItem[]>(videos);
  videosRef.current = videos;

  const isDemoModeRef = useRef<boolean>(isDemoMode);
  isDemoModeRef.current = isDemoMode;

  const categoriesRef = useRef<CategoryItem[]>(categories);
  categoriesRef.current = categories;

  const appStateRef = useRef<AppStateData>({ initialized: false, deleted_ids: [] });

  const playbackQueueIdsRef = useRef<string[] | null>(playbackQueueIds);
  playbackQueueIdsRef.current = playbackQueueIds;

  const showToast = (message: string, type: "info" | "error" = "info") => {
    setToast({ message, type });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 启动时读取数据路径、本地 JSON 作品库、应用状态与分类分组（Windows 桌面端需先通过密码校验才读取数据）
  useEffect(() => {
    if (!isDesktopUnlocked) return;
    let cancelled = false;

    getDataPaths()
      .then((paths) => {
        if (!cancelled) setDataPaths(paths);
      })
      .catch(() => {});

    let focusTimer: number | null = null;
    const refreshAccounts = () => {
      if (focusTimer) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        focusTimer = null;
        getAccountStatus()
          .then((st) => {
            if (!cancelled) setAccountStatus(st);
          })
          .catch(() => {});
      }, 250);
    };
    refreshAccounts();
    window.addEventListener("focus", refreshAccounts);

    let unlistenAccount: (() => void) | null = null;
    listenAccountStatusChanged(() => {
      if (!cancelled) refreshAccounts();
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenAccount = fn;
    });

    Promise.all([
      loadVideos().catch(() => [] as VideoItem[]),
      loadAppState().catch(() => ({ initialized: false, deleted_ids: [] }) as AppStateData),
    ]).then(([loadedVideos, loadedState]) => {
      if (cancelled) return;
      appStateRef.current = loadedState;
      if (loadedVideos.length > 0) {
        videosRef.current = loadedVideos;
        isDemoModeRef.current = false;
        setVideos(loadedVideos);
        setIsDemoMode(false);
        if (!loadedState.initialized) {
          const nextState: AppStateData = { ...loadedState, initialized: true };
          appStateRef.current = nextState;
          saveAppState(nextState).catch(() => {});
        }
      } else if (loadedState.initialized) {
        // 已导入过真实库但被用户主动清空，保持空库不回填示例视频
        videosRef.current = [];
        isDemoModeRef.current = false;
        setVideos([]);
        setIsDemoMode(false);
      } else {
        videosRef.current = MOCK_VIDEOS;
        isDemoModeRef.current = true;
        setVideos(MOCK_VIDEOS);
        setIsDemoMode(true);
      }
    });

    loadCategories()
      .then((loaded) => {
        if (cancelled) return;
        categoriesRef.current = loaded;
        setCategories(loaded);
      })
      .catch(() => {
        if (cancelled) return;
        categoriesRef.current = [];
        setCategories([]);
      });

    return () => {
      cancelled = true;
      if (focusTimer) window.clearTimeout(focusTimer);
      window.removeEventListener("focus", refreshAccounts);
      unlistenAccount?.();
    };
  }, [isDesktopUnlocked]);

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

  // 监听 Android 后台视频流与首段内存预热进度
  useEffect(() => {
    if (!isAndroidApp()) return;
    const unlistenProgress = listenAndroidWarmupProgress((status) => {
      setWarmupStatus(status);
      if (
        (status.target > 0 && status.ready >= status.target) ||
        (!status.running && status.phase !== "idle")
      ) {
        if (startupWarmupTimerRef.current) {
          window.clearTimeout(startupWarmupTimerRef.current);
          startupWarmupTimerRef.current = null;
        }
        window.setTimeout(() => {
          setShowStartupWarmup(false);
        }, 280);
      }
    });
    return () => {
      unlistenProgress();
      if (startupWarmupTimerRef.current) {
        window.clearTimeout(startupWarmupTimerRef.current);
        startupWarmupTimerRef.current = null;
      }
    };
  }, []);

  // 统一处理 Android 物理返回键 / 全面屏侧滑返回手势
  useEffect(() => {
    window.__DPF_HANDLE_BACK__ = () => {
      if (confirmDialog) {
        setConfirmDialog(null);
        return "handled";
      }
      if (showStartupWarmup) {
        setShowStartupWarmup(false);
        return "handled";
      }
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
        playbackQueueIdsRef.current = null;
        return "handled";
      }
      return "exit";
    };
    return () => {
      delete window.__DPF_HANDLE_BACK__;
    };
  }, [confirmDialog, showStartupWarmup, isImportOpen, isCategoryModalOpen, viewMode]);

  // 自动在画廊模式、紧凑 9:16 竖屏上下刷模式、大屏横屏影院模式之间切换窗口尺寸（打开弹窗时临时恢复画廊宽屏）
  useEffect(() => {
    if (!isDesktopUnlocked) return;
    if (viewMode === "gallery" || isCategoryModalOpen || isImportOpen) {
      setWindowMode("gallery").catch(() => {});
      return;
    }
    setWindowMode(playerMode === "feed" ? "feed" : "theater").catch(() => {});
  }, [isDesktopUnlocked, viewMode, playerMode, isCategoryModalOpen, isImportOpen]);

  const persistVideos = (next: VideoItem[], demo = false) => {
    // 立刻同步更新 ref，避免同帧或短时间连续写入（如 recordView + toggleFavorite）互相覆盖
    videosRef.current = next;
    isDemoModeRef.current = demo;
    setVideos(next);
    setIsDemoMode(demo);
    if (!demo) {
      if (!appStateRef.current.initialized) {
        const nextState: AppStateData = { ...appStateRef.current, initialized: true };
        appStateRef.current = nextState;
        saveAppState(nextState).catch(() => {});
      }
      saveVideos(next).catch((err) => {
        console.error("Failed to persist videos:", err);
        showToast(`保存作品库失败: ${String(err)}`, "error");
      });
    }
  };

  const persistCategories = (next: CategoryItem[]) => {
    // 立刻同步更新 ref，保证同帧级联分类修改不丢失
    categoriesRef.current = next;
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
    return videos.filter(
      (v) =>
        (v.cover_url && !v.cover_local) ||
        (v.cover_wide_url &&
          v.cover_wide_url !== v.cover_url &&
          !v.cover_wide_local)
    ).length;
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

  const hasHeyboxVideos = useMemo(
    () => videos.some((v) => getVideoPlatform(v) === "heybox"),
    [videos]
  );

  // 删除完最后一个小黑盒视频时自动切回全部来源，防止停留在空筛选视图
  useEffect(() => {
    if (platformFilter === "heybox" && !hasHeyboxVideos) {
      setPlatformFilter("all");
    }
  }, [platformFilter, hasHeyboxVideos]);

  const videosBeforePlatformFilter = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return videos.filter((v) => {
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
        const matchId =
          v.aweme_id.toLowerCase().includes(q) ||
          getRawSourceId(v.aweme_id).toLowerCase().includes(q);
        if (!matchTitle && !matchTag && !matchNote && !matchId) return false;
      }
      return true;
    });
  }, [
    videos,
    searchQuery,
    selectedCategoryId,
    selectedCategoryVideoSet,
    categorizedIdSet,
    selectedTag,
  ]);

  const platformCounts = useMemo(() => {
    let douyin = 0;
    let heybox = 0;
    for (const v of videosBeforePlatformFilter) {
      if (getVideoPlatform(v) === "heybox") heybox += 1;
      else douyin += 1;
    }
    return {
      all: videosBeforePlatformFilter.length,
      douyin,
      heybox,
    };
  }, [videosBeforePlatformFilter]);

  const filteredVideos = useMemo(() => {
    const list =
      platformFilter === "all"
        ? videosBeforePlatformFilter
        : videosBeforePlatformFilter.filter(
            (v) => getVideoPlatform(v) === platformFilter
          );

    const sorted = [...list];
    if (sortMode === "newest") {
      sorted.sort((a, b) => b.created_at.localeCompare(a.created_at));
    } else if (sortMode === "oldest") {
      sorted.sort((a, b) => a.created_at.localeCompare(b.created_at));
    } else if (sortMode === "views") {
      sorted.sort((a, b) => b.view_count - a.view_count);
    } else if (sortMode === "shuffle") {
      // 标准种子 Fisher-Yates 洗牌（Mulberry32），保证随机分布均匀且同种子结果稳定
      let state = (Math.imul(shuffleSeed + 1, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
      const nextRand = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      for (let i = sorted.length - 1; i > 0; i--) {
        const j = Math.floor(nextRand() * (i + 1));
        [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
      }
    }
    return sorted;
  }, [videosBeforePlatformFilter, platformFilter, sortMode, shuffleSeed]);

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

  const filteredIdsRef = useRef<string[]>([]);
  filteredIdsRef.current = useMemo(
    () => filteredVideos.map((v) => v.aweme_id),
    [filteredVideos]
  );

  // Android 冷启动自动预热：批量收割私密页直链 + 并行预缓冲前排首段到内存（未登录自动跳过，最长阻塞 10 秒且随时可跳过）
  useEffect(() => {
    if (!isAndroidApp() || isDemoMode || videos.length === 0) return;
    if (startupWarmupStartedRef.current) return;
    const ids = filteredIdsRef.current;
    if (ids.length === 0) return;
    startupWarmupStartedRef.current = true;
    const targetCount = Math.min(6, ids.length);
    const bgLimit = Math.min(16, ids.length);

    startMediaWarmup(ids, targetCount, bgLimit, false).then((status) => {
      if (!status) return;
      setWarmupStatus(status);
      if (status.started && status.ready < status.target) {
        setShowStartupWarmup(true);
        if (startupWarmupTimerRef.current) {
          window.clearTimeout(startupWarmupTimerRef.current);
        }
        startupWarmupTimerRef.current = window.setTimeout(() => {
          startupWarmupTimerRef.current = null;
          setShowStartupWarmup(false);
        }, 10000);
      }
    });
  }, [videos.length, isDemoMode]);

  // Android 内置浏览器关闭后（例如刚登录完抖音/小黑盒或刚导入完），刷新账号登录态并静默触发一轮后台预热
  useEffect(() => {
    if (!isAndroidApp()) return;
    return listenAndroidBrowserClosed(() => {
      getAccountStatus()
        .then((st) => setAccountStatus(st))
        .catch(() => {});
      if (isDemoMode) return;
      const ids = filteredIdsRef.current;
      if (ids.length === 0) return;
      startMediaWarmup(ids, Math.min(6, ids.length), Math.min(16, ids.length), true).then(
        (status) => {
          if (status) setWarmupStatus(status);
        }
      );
    });
  }, [isDemoMode]);

  // 在 Android 画廊切换分类或排序时，防抖静默预取当前视图前 6 条视频首段到内存
  useEffect(() => {
    if (!isAndroidApp() || isDemoMode || viewMode !== "gallery") return;
    if (!startupWarmupStartedRef.current) return;
    const topIds = filteredIdsRef.current.slice(0, 6);
    if (topIds.length === 0) return;
    const timer = window.setTimeout(() => {
      prefetchVideoBatch(topIds).catch(() => {});
    }, 650);
    return () => window.clearTimeout(timer);
  }, [
    viewMode,
    isDemoMode,
    selectedCategoryId,
    selectedTag,
    sortMode,
    shuffleSeed,
  ]);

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

  // D7：删除分类统一弹暗色二次确认弹窗，明确说明受影响的子分类数量且不删除原视频
  const requestDeleteCategory = (categoryId: string) => {
    const target = categoriesRef.current.find((c) => c.id === categoryId);
    if (!target) return;
    if (!target.parent_id) {
      const childCount = categoriesRef.current.filter(
        (c) => c.parent_id === target.id
      ).length;
      setConfirmDialog({
        title: `删除分类「${target.name}」？`,
        description:
          childCount > 0
            ? `将同时删除其下的 ${childCount} 个二级分类，此操作不可撤销。分类内的原视频不会被删除，仍保留在「全部作品」中。`
            : "删除后不可撤销。分类内的原视频不会被删除，仍保留在「全部作品」中。",
        confirmLabel: "确认删除分类",
        onConfirm: () => {
          setConfirmDialog(null);
          handleDeleteCategory(categoryId);
        },
      });
    } else {
      setConfirmDialog({
        title: `删除二级分类「${target.name}」？`,
        description:
          "删除后不可撤销。该二级分类中的原视频不会被删除，仍保留在上级分类与「全部作品」中。",
        confirmLabel: "确认删除分类",
        onConfirm: () => {
          setConfirmDialog(null);
          handleDeleteCategory(categoryId);
        },
      });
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
    const tasks: CoverTask[] = [];
    for (const v of sourceVideos) {
      if (v.cover_url && !v.cover_local) {
        tasks.push({
          aweme_id: v.aweme_id,
          cover_url: v.cover_url,
          variant: "default",
        });
      }
      if (
        v.cover_wide_url &&
        v.cover_wide_url !== v.cover_url &&
        !v.cover_wide_local
      ) {
        tasks.push({
          aweme_id: v.aweme_id,
          cover_url: v.cover_wide_url,
          variant: "wide",
        });
      }
    }

    if (tasks.length === 0) return;

    setCoverSyncProgress({ completed: 0, total: tasks.length });
    try {
      const result = await downloadCoversBatch(tasks);
      if (result.downloaded.length > 0) {
        const defaultMap = new Map<string, string>();
        const wideMap = new Map<string, string>();
        for (const d of result.downloaded) {
          if (d.variant === "wide" || d.cover_local.endsWith("_wide.jpg")) {
            wideMap.set(d.aweme_id, d.cover_local);
          } else {
            defaultMap.set(d.aweme_id, d.cover_local);
          }
        }
        const updated = videosRef.current.map((v) => {
          const nextLocal = defaultMap.get(v.aweme_id);
          const nextWide = wideMap.get(v.aweme_id);
          if (!nextLocal && !nextWide) return v;
          return {
            ...v,
            ...(nextLocal ? { cover_local: nextLocal } : {}),
            ...(nextWide ? { cover_wide_local: nextWide } : {}),
          };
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

  // 播放时顺带把解析到的高清原比例横屏封面（origin_cover）静默缓存为 covers/{id}_wide.jpg
  const upgradingWideSetRef = useRef<Set<string>>(new Set());
  const handleUpgradeWideCover = (awemeId: string, coverWideUrl: string) => {
    if (isDemoModeRef.current || !coverWideUrl) return;
    const target = videosRef.current.find((v) => v.aweme_id === awemeId);
    if (!target || target.cover_wide_local) return;
    if (upgradingWideSetRef.current.has(awemeId)) return;
    upgradingWideSetRef.current.add(awemeId);

    downloadCover(awemeId, coverWideUrl, "wide")
      .then((relPath) => {
        const next = videosRef.current.map((v) =>
          v.aweme_id === awemeId
            ? { ...v, cover_wide_url: coverWideUrl, cover_wide_local: relPath }
            : v
        );
        persistVideos(next, false);
      })
      .catch(() => {})
      .finally(() => {
        upgradingWideSetRef.current.delete(awemeId);
      });
  };

  const handleSortChange = (mode: SortMode) => {
    setSortMode(mode);
    if (mode === "shuffle") {
      setShuffleSeed((s) => s + 1);
    }
  };

  const handleUpdateVideo = (
    awemeId: string,
    patch: Partial<Pick<VideoItem, "tags" | "note" | "badge" | "rotation">>
  ) => {
    const next = videosRef.current.map((v) =>
      v.aweme_id === awemeId ? { ...v, ...patch } : v
    );
    persistVideos(next, isDemoModeRef.current);
  };

  const handleRecordView = (awemeId: string) => {
    const next = videosRef.current.map((v) =>
      v.aweme_id === awemeId ? { ...v, view_count: v.view_count + 1 } : v
    );
    persistVideos(next, isDemoModeRef.current);
  };

  // 删除本地库视频并同步完成级联清理：videos.json、所有一/二级分类 video_ids、物理封面文件、前端与双端媒体代理/解析缓存
  const executeDeleteVideos = (videoIds: string[]) => {
    const uniqueIds = Array.from(new Set(videoIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;
    const deleteSet = new Set(uniqueIds);
    const currentlyDemo = isDemoModeRef.current;

    const nextVideos = videosRef.current.filter(
      (v) => !deleteSet.has(v.aweme_id)
    );
    persistVideos(nextVideos, currentlyDemo);

    let categoriesChanged = false;
    const nextCategories = categoriesRef.current.map((c) => {
      const filtered = c.video_ids.filter((id) => !deleteSet.has(id));
      if (filtered.length !== c.video_ids.length) {
        categoriesChanged = true;
        return { ...c, video_ids: filtered };
      }
      return c;
    });
    if (categoriesChanged) {
      persistCategories(nextCategories);
    }

    // 同步维护播放队列：删除当前播放项后平滑切到下一条，删空当前队列则自动返回画廊
    const prevQueue = playbackQueueIdsRef.current;
    if (prevQueue) {
      const nextQueue = prevQueue.filter((id) => !deleteSet.has(id));
      if (viewMode === "feed") {
        if (nextQueue.length === 0) {
          playbackQueueIdsRef.current = null;
          setPlaybackQueueIds(null);
          setViewMode("gallery");
          setCurrentIndex(0);
        } else {
          playbackQueueIdsRef.current = nextQueue;
          setPlaybackQueueIds(nextQueue);
          setCurrentIndex((prev) => Math.min(prev, nextQueue.length - 1));
        }
      } else {
        playbackQueueIdsRef.current = nextQueue;
        setPlaybackQueueIds(nextQueue);
      }
    } else if (viewMode === "feed") {
      if (nextVideos.length === 0) {
        setViewMode("gallery");
        setCurrentIndex(0);
      } else {
        setCurrentIndex((prev) => Math.min(prev, nextVideos.length - 1));
      }
    }

    // 物理删除本地 covers/{aweme_id}.jpg 并清理前端 resolvedMediaCache 与原生内存代理/解析器缓存
    deleteVideosAssets(uniqueIds).catch((err) => {
      console.warn("Failed to clean up deleted video assets:", err);
    });

    showToast(
      uniqueIds.length === 1
        ? "已从本地库删除该视频及封面缓存"
        : `已从本地库删除 ${uniqueIds.length} 条视频及封面缓存`
    );
  };

  const requestDeleteVideos = (videoIds: string[]) => {
    const uniqueIds = Array.from(new Set(videoIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    if (uniqueIds.length === 1) {
      const target = videosRef.current.find(
        (v) => v.aweme_id === uniqueIds[0]
      );
      setConfirmDialog({
        title: "从本地库删除该视频？",
        description:
          "将同步从本地作品库、所有所属分类以及本地封面缓存中移除，此操作不可撤销（不会删除原平台账号里的作品）。",
        detail: target ? target.title : `ID: ${getRawSourceId(uniqueIds[0])}`,
        confirmLabel: "确认删除",
        onConfirm: () => {
          setConfirmDialog(null);
          executeDeleteVideos(uniqueIds);
        },
      });
    } else {
      setConfirmDialog({
        title: `删除所选的 ${uniqueIds.length} 条视频？`,
        description:
          "将同步从本地作品库、所有所属分类以及本地封面缓存中移除，此操作不可撤销（不会删除原平台账号里的作品）。",
        confirmLabel: `删除这 ${uniqueIds.length} 条`,
        onConfirm: () => {
          setConfirmDialog(null);
          executeDeleteVideos(uniqueIds);
        },
      });
    }
  };

  const handleImportVideos = (newItems: VideoItem[], autoCacheCovers = false) => {
    const base = isDemoModeRef.current ? [] : videosRef.current;
    const byId = new Map(base.map((v) => [v.aweme_id, v]));
    const added: VideoItem[] = [];
    let updatedCount = 0;

    for (const incoming of newItems) {
      const existing = byId.get(incoming.aweme_id);
      if (existing) {
        const nextCoverUrl = incoming.cover_url || existing.cover_url;
        const nextCoverWideUrl =
          incoming.cover_wide_url || existing.cover_wide_url;
        const nextSourceUrl = incoming.source_url || existing.source_url;
        const nextPlatform = incoming.platform || existing.platform;
        const isGenericTitle =
          existing.title.startsWith("私密作品 ") ||
          existing.title.startsWith("小黑盒视频 ");
        const nextTitle =
          isGenericTitle && incoming.title ? incoming.title : existing.title;
        if (
          nextCoverUrl !== existing.cover_url ||
          nextCoverWideUrl !== existing.cover_wide_url ||
          nextTitle !== existing.title ||
          nextSourceUrl !== existing.source_url ||
          nextPlatform !== existing.platform
        ) {
          byId.set(incoming.aweme_id, {
            ...existing,
            title: nextTitle,
            cover_url: nextCoverUrl,
            ...(nextCoverWideUrl ? { cover_wide_url: nextCoverWideUrl } : {}),
            ...(nextPlatform ? { platform: nextPlatform } : {}),
            ...(nextSourceUrl ? { source_url: nextSourceUrl } : {}),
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
    const cleanVideos = (isDemoModeRef.current ? [] : videosRef.current).map((v) => {
      const { cover_local: _ignored, cover_wide_local: _ignoredWide, ...rest } = v;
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
      const base = isDemoModeRef.current ? [] : videosRef.current;
      const byId = new Map(base.map((v) => [v.aweme_id, v]));
      const added: VideoItem[] = [];

      for (const raw of incomingVideos) {
        const id = String(raw.aweme_id || "").trim();
        if (!isValidVideoId(id)) continue;
        const existing = byId.get(id);
        const plat: VideoPlatform =
          raw.platform === "heybox" || id.startsWith("heybox_")
            ? "heybox"
            : existing?.platform || "douyin";
        const normalized: VideoItem = {
          aweme_id: id,
          ...(plat === "heybox" ? { platform: "heybox" } : {}),
          ...(raw.source_url || existing?.source_url
            ? { source_url: raw.source_url || existing?.source_url }
            : {}),
          title: String(
            raw.title ||
              (plat === "heybox"
                ? `小黑盒视频 ${getRawSourceId(id).slice(-6)}`
                : `私密作品 ${id.slice(-6)}`)
          ),
          cover_url: raw.cover_url || existing?.cover_url,
          cover_local: existing?.cover_local,
          ...(raw.cover_wide_url || existing?.cover_wide_url
            ? { cover_wide_url: raw.cover_wide_url || existing?.cover_wide_url }
            : {}),
          ...(existing?.cover_wide_local
            ? { cover_wide_local: existing.cover_wide_local }
            : {}),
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

      // D12：覆盖分类后若当前选中的分类已不存在，自动重置回“全部作品”
      if (
        replaceCategories &&
        selectedCategoryId &&
        selectedCategoryId !== UNCATEGORIZED_ID
      ) {
        const subParentId = parseSubUncategorizedParentId(selectedCategoryId);
        const stillExists = subParentId
          ? sanitized.some((c) => c.id === subParentId && !c.parent_id)
          : sanitized.some((c) => c.id === selectedCategoryId);
        if (!stillExists) {
          setSelectedCategoryId(null);
        }
      }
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
    const queue = filteredVideos.map((v) => v.aweme_id);
    playbackQueueIdsRef.current = queue;
    setPlaybackQueueIds(queue);
    setPlayerMode(isAndroidApp() ? "feed" : "theater");
    setCurrentIndex(index);
    setViewMode("feed");
  };

  const handleStartFeed = () => {
    const queue = filteredVideos.map((v) => v.aweme_id);
    playbackQueueIdsRef.current = queue;
    setPlaybackQueueIds(queue);
    setPlayerMode("feed");
    setCurrentIndex(0);
    setViewMode("feed");
  };

  const handleBackToGallery = () => {
    setViewMode("gallery");
    playbackQueueIdsRef.current = null;
    setPlaybackQueueIds(null);
  };

  const handleOpenLoginWindow = (platform: VideoPlatform = "douyin") => {
    const task =
      platform === "heybox" ? openHeyboxLoginWindow() : openDouyinLoginWindow();
    const label = platform === "heybox" ? "小黑盒" : "抖音";
    task
      .then(() => {
        showToast(
          platform === "heybox"
            ? "已打开小黑盒登录窗口（支持验证码/密码或扫码登录，登录完直接关闭窗口即可）"
            : "已打开内置抖音登录窗口，登录态将持久化保存"
        );
      })
      .catch((err) => {
        console.error("Failed to open login window:", err);
        showToast(`打开${label}登录窗口失败: ${String(err)}`, "error");
      });
  };

  const handleOpenPlayerWindow = (video: VideoItem) => {
    const next = videosRef.current.map((v) =>
      v.aweme_id === video.aweme_id
        ? { ...v, view_count: v.view_count + 1 }
        : v
    );
    persistVideos(next, isDemoModeRef.current);
    openVideoWindow(video.aweme_id, video.title, video.source_url).catch((err) => {
      console.error("Failed to open video window:", err);
      showToast(`打开播放窗口失败: ${String(err)}`, "error");
    });
  };

  if (!isDesktopUnlocked) {
    return (
      <DesktopPasscodeGate
        onUnlocked={async () => {
          await setWindowMode("gallery").catch(() => {});
          setIsDesktopUnlocked(true);
        }}
      />
    );
  }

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
          platformFilter={platformFilter}
          platformCounts={platformCounts}
          hasHeyboxVideos={hasHeyboxVideos}
          accountStatus={accountStatus}
          sortMode={sortMode}
          isDemoMode={isDemoMode}
          missingCoverCount={missingCoverCount}
          coverSyncProgress={coverSyncProgress}
          onSearchChange={setSearchQuery}
          onSelectCategory={setSelectedCategoryId}
          onSelectTag={setSelectedTag}
          onPlatformFilterChange={setPlatformFilter}
          onSortChange={handleSortChange}
          onSelectVideo={handleSelectVideo}
          onToggleVideoInCategory={handleToggleVideoInCategory}
          onCreateCategory={handleCreateCategory}
          onRenameCategory={handleRenameCategory}
          onDeleteCategory={requestDeleteCategory}
          onAddVideosToCategory={handleAddVideosToCategory}
          onRemoveVideosFromCategory={handleRemoveVideosFromCategory}
          onRequestDeleteVideos={requestDeleteVideos}
          onBatchModeChange={setIsGalleryBatchMode}
          onOpenCategoryManager={handleOpenCategoryManager}
          onOpenImport={() => setIsImportOpen(true)}
          onOpenLogin={handleOpenLoginWindow}
          onStartFeed={handleStartFeed}
          onCacheMissingCovers={() => void runCoverCache(videosRef.current)}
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
          isObstructed={
            isImportOpen || isCategoryModalOpen || Boolean(confirmDialog)
          }
          onChangeIndex={setCurrentIndex}
          onChangePlayerMode={setPlayerMode}
          onBackToGallery={handleBackToGallery}
          onToggleVideoInCategory={handleToggleVideoInCategory}
          onOpenCategoryManager={handleOpenCategoryManager}
          onOpenLogin={handleOpenLoginWindow}
          onUpdateVideo={handleUpdateVideo}
          onUpgradeWideCover={handleUpgradeWideCover}
          onRecordView={handleRecordView}
          onOpenPlayerWindow={handleOpenPlayerWindow}
          onRequestDeleteVideo={(id) => requestDeleteVideos([id])}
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
        onDeleteCategory={requestDeleteCategory}
        onSetCategoryVideos={handleSetCategoryVideos}
      />

      {/* Android 启动预热遮罩（短暂预加载首屏直链与首段内存缓冲，未登录自动跳过，随时可点跳过后台继续） */}
      {showStartupWarmup && warmupStatus && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#10121C]/92 px-8 text-center backdrop-blur-xl">
          <div className="flex w-full max-w-[300px] flex-col items-center rounded-3xl border border-white/10 bg-[#1A1D2B]/95 px-6 py-7 shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-dy-accent/15 text-dy-accent ring-1 ring-dy-accent/35">
              <Zap className="h-6 w-6 fill-current" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-tight text-white">
              正在预热视频流
            </h2>
            <p className="mt-1.5 text-xs text-dy-muted">
              {warmupStatus.phase === "harvest"
                ? "正在批量获取私密作品地址…"
                : warmupStatus.phase === "resolving"
                ? "正在解析首屏视频流…"
                : warmupStatus.phase === "buffering"
                ? "正在预缓冲首段画面到内存…"
                : "准备就绪，即将进入…"}
            </p>

            {(() => {
              const target = Math.max(1, warmupStatus.target || 6);
              const readyRatio = Math.min(1, warmupStatus.ready / target);
              const resolveBonus =
                warmupStatus.ready === 0
                  ? Math.min(0.28, (warmupStatus.resolvedCount / target) * 0.22 + 0.1)
                  : 0;
              const pct = Math.round(Math.max(readyRatio, resolveBonus) * 100);
              return (
                <>
                  <div className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      style={{ width: `${pct}%` }}
                      className="h-full rounded-full bg-gradient-to-r from-[#FE2C55] to-[#FF6B8A] transition-all duration-300"
                    />
                  </div>
                  <div className="mt-2.5 flex items-center justify-center gap-2 font-mono text-[11px] tabular-nums text-white/75">
                    <span>
                      已就绪 {warmupStatus.ready}/{target}
                    </span>
                    {warmupStatus.resolvedCount > 0 && (
                      <>
                        <span className="text-white/25">·</span>
                        <span>直链 {warmupStatus.resolvedCount}</span>
                      </>
                    )}
                    {warmupStatus.cacheMb > 0 && (
                      <>
                        <span className="text-white/25">·</span>
                        <span>{warmupStatus.cacheMb.toFixed(1)}MB</span>
                      </>
                    )}
                  </div>
                </>
              );
            })()}

            <p className="mt-3 text-[10px] text-white/40">
              仅暂存运行内存，不下载视频到本地存储
            </p>

            <button
              type="button"
              onClick={() => {
                if (startupWarmupTimerRef.current) {
                  window.clearTimeout(startupWarmupTimerRef.current);
                  startupWarmupTimerRef.current = null;
                }
                setShowStartupWarmup(false);
              }}
              className="mt-5 w-full rounded-full border border-white/12 bg-white/[0.06] py-2 text-xs font-medium text-white/85 transition active:scale-[0.97] hover:bg-white/[0.12]"
            >
              直接进入（后台继续）
            </button>
          </div>
        </div>
      )}

      {/* Android 画廊右下角轻量后台预热状态胶囊（可点击手动刷新预热） */}
      {isAndroidApp() &&
        viewMode === "gallery" &&
        !isDemoMode &&
        !showStartupWarmup &&
        !isImportOpen &&
        !isCategoryModalOpen &&
        !isGalleryBatchMode &&
        warmupStatus &&
        warmupStatus.phase !== "skipped" &&
        warmupStatus.phase !== "idle" &&
        (warmupStatus.running || warmupStatus.bufferedCount > 0 || warmupStatus.resolvedCount > 0) && (
          <button
            type="button"
            onClick={() => {
              if (warmupStatus.running) return;
              const ids = filteredIdsRef.current;
              if (ids.length === 0) return;
              startMediaWarmup(
                ids,
                Math.min(6, ids.length),
                Math.min(16, ids.length),
                true
              ).then((st) => {
                if (st) setWarmupStatus(st);
              });
            }}
            style={{ bottom: "calc(16px + var(--dpf-sab, 0px))" }}
            className="fixed right-3.5 z-30 inline-flex h-7 items-center gap-1.5 rounded-full border border-white/10 bg-[#1B1E2C]/85 px-2.5 text-[11px] font-medium text-white/80 shadow-lg backdrop-blur-md transition active:scale-95"
            title={warmupStatus.running ? "后台正在预缓冲视频首段" : "点击重新预热当前列表"}
          >
            {warmupStatus.running ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin text-dy-accent" />
                <span className="font-mono tabular-nums">
                  预热中（已就绪 {warmupStatus.bufferedCount} 条）
                </span>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="font-mono tabular-nums">
                  已预热 {warmupStatus.bufferedCount > 0 ? warmupStatus.bufferedCount : warmupStatus.resolvedCount}
                </span>
                <RefreshCw className="h-2.5 w-2.5 text-white/45" />
              </>
            )}
          </button>
        )}

      <ConfirmDialog
        isOpen={Boolean(confirmDialog)}
        title={confirmDialog?.title || ""}
        description={confirmDialog?.description || ""}
        detail={confirmDialog?.detail}
        confirmLabel={confirmDialog?.confirmLabel}
        onCancel={() => setConfirmDialog(null)}
        onConfirm={() => confirmDialog?.onConfirm()}
      />

      {toast && (
        <div
          style={{
            bottom:
              viewMode === "gallery" && isGalleryBatchMode
                ? "calc(88px + var(--dpf-sab, 0px))"
                : "calc(20px + var(--dpf-sab, 0px))",
          }}
          className="pointer-events-none fixed left-1/2 z-50 -translate-x-1/2 transition-all duration-200"
        >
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
