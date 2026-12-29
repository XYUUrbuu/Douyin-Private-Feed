import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CornerDownRight,
  Download,
  FileText,
  Film,
  Folder,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  Inbox,
  LayoutGrid,
  Loader2,
  LogIn,
  MoreHorizontal,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Play,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RefreshCw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  AccountStatus,
  isTauriDesktop,
  isTauriRuntime,
  resolveCoverSrc,
} from "../lib/tauriBridge";
import {
  CATEGORY_COLOR_PRESETS,
  CategoryColorKey,
  CategoryItem,
  getCategoryColorStyle,
  getCategoryDisplayName,
  getChildCategories,
  getDirectOnlyCategoryVideoSet,
  getEffectiveCategoryVideoSet,
  getRawSourceId,
  getRootCategories,
  getVideoCategoryBadges,
  getVideoPlatform,
  makeSubUncategorizedId,
  parseSubUncategorizedParentId,
  PlatformFilter,
  SortMode,
  UNCATEGORIZED_ID,
  VideoItem,
  VideoPlatform,
} from "../types/video";

interface GalleryViewProps {
  videos: VideoItem[];
  allVideos: VideoItem[];
  totalVideoCount: number;
  uncategorizedCount: number;
  categories: CategoryItem[];
  selectedCategoryId: string | null;
  allTags: string[];
  dataDir?: string | null;
  searchQuery: string;
  selectedTag: string | null;
  platformFilter: PlatformFilter;
  platformCounts: { all: number; douyin: number; heybox: number };
  hasHeyboxVideos: boolean;
  accountStatus?: AccountStatus;
  sortMode: SortMode;
  isDemoMode: boolean;
  missingCoverCount: number;
  coverSyncProgress: { completed: number; total: number } | null;
  onSearchChange: (q: string) => void;
  onSelectCategory: (categoryId: string | null) => void;
  onSelectTag: (tag: string | null) => void;
  onPlatformFilterChange: (filter: PlatformFilter) => void;
  onSortChange: (mode: SortMode) => void;
  onSelectVideo: (index: number) => void;
  onToggleVideoInCategory: (awemeId: string, categoryId: string) => void;
  onCreateCategory: (
    name: string,
    color: CategoryColorKey,
    parentId?: string | null
  ) => CategoryItem | null;
  onRenameCategory: (
    categoryId: string,
    name: string,
    color: CategoryColorKey
  ) => void;
  onDeleteCategory: (categoryId: string) => void;
  onAddVideosToCategory: (videoIds: string[], categoryId: string) => void;
  onRemoveVideosFromCategory: (videoIds: string[], categoryId: string) => void;
  onRequestDeleteVideos: (videoIds: string[]) => void;
  onBatchModeChange?: (active: boolean) => void;
  onOpenCategoryManager: (
    categoryId?: string | null,
    createSubUnderParentId?: string | null
  ) => void;
  onOpenImport: () => void;
  onOpenLogin: (platform?: VideoPlatform) => void;
  onStartFeed: () => void;
  onCacheMissingCovers: () => void;
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
}

const PLACEHOLDER_GRADIENTS = [
  "from-rose-950/80 via-slate-900 to-indigo-950/90",
  "from-indigo-950/80 via-slate-900 to-purple-950/90",
  "from-emerald-950/80 via-slate-900 to-teal-950/90",
  "from-amber-950/80 via-slate-900 to-rose-950/90",
  "from-sky-950/80 via-slate-900 to-blue-950/90",
  "from-fuchsia-950/80 via-slate-900 to-slate-950/90",
];

type GalleryDensity = "compact" | "spacious";
const GALLERY_DENSITY_STORAGE_KEY = "dpf_gallery_density_v1";

const CoverImage: React.FC<{
  video: VideoItem;
  dataDir?: string | null;
  gradient: string;
  density: GalleryDensity;
}> = ({ video, dataDir, gradient, density }) => {
  const variant = density === "compact" ? "wide" : "vertical";
  const primarySrc = resolveCoverSrc(video, dataDir, variant);
  const fallbackSrc = resolveCoverSrc(
    video,
    dataDir,
    variant === "wide" ? "vertical" : "wide"
  );
  const [src, setSrc] = useState<string | undefined>(primarySrc);
  const [failed, setFailed] = useState(false);
  const [imgIsPortrait, setImgIsPortrait] = useState(false);

  useEffect(() => {
    setSrc(primarySrc);
    setFailed(false);
    setImgIsPortrait(false);
  }, [primarySrc]);

  if (!src || failed) {
    return (
      <div
        className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br ${gradient} p-3 text-center`}
      >
        <Film className="mb-1.5 h-7 w-7 text-white/25 transition group-hover:scale-110 group-hover:text-white/50" />
        <span className="font-mono text-[10px] text-white/35">
          ID: {getRawSourceId(video.aweme_id).slice(-6)}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={video.title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onLoad={(e) => {
        const img = e.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          setImgIsPortrait(img.naturalHeight > img.naturalWidth * 1.12);
        }
      }}
      onError={() => {
        if (fallbackSrc && src !== fallbackSrc) {
          setSrc(fallbackSrc);
        } else if (video.cover_wide_url && src !== video.cover_wide_url && variant === "wide") {
          setSrc(video.cover_wide_url);
        } else if (video.cover_url && src !== video.cover_url) {
          setSrc(video.cover_url);
        } else {
          setFailed(true);
        }
      }}
      className={`h-full w-full object-cover ${
        density === "compact" && imgIsPortrait
          ? "object-[50%_26%]"
          : "object-center"
      }`}
    />
  );
};

export const GalleryView: React.FC<GalleryViewProps> = ({
  videos,
  allVideos,
  totalVideoCount,
  uncategorizedCount,
  categories,
  selectedCategoryId,
  allTags,
  dataDir,
  searchQuery,
  selectedTag,
  platformFilter,
  platformCounts,
  hasHeyboxVideos,
  accountStatus,
  sortMode,
  isDemoMode,
  missingCoverCount,
  coverSyncProgress,
  onSearchChange,
  onSelectCategory,
  onSelectTag,
  onPlatformFilterChange,
  onSortChange,
  onSelectVideo,
  onToggleVideoInCategory,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onAddVideosToCategory,
  onRemoveVideosFromCategory,
  onRequestDeleteVideos,
  onBatchModeChange,
  onOpenCategoryManager,
  onOpenImport,
  onOpenLogin,
  onStartFeed,
  onCacheMissingCovers,
  backHandlerRef,
}) => {
  // 左侧分类树侧边栏开关（宽屏桌面默认常驻展开，手机端默认收起为抽屉）
  const [sidebarOpen, setSidebarOpen] = useState(
    () => (typeof window !== "undefined" ? window.innerWidth >= 768 : true)
  );

  // 布局密度与封面比例模式：紧凑（横屏/横截 16:9 封面） vs 宽松（竖截 3:4 封面），桌面端默认紧凑横屏
  const [layoutDensity, setLayoutDensity] = useState<GalleryDensity>(() => {
    try {
      const saved = localStorage.getItem(GALLERY_DENSITY_STORAGE_KEY);
      if (saved === "compact" || saved === "spacious") return saved;
    } catch {
      // 忽略存储读取异常
    }
    return isTauriDesktop() ? "compact" : "spacious";
  });

  const changeLayoutDensity = (next: GalleryDensity) => {
    setLayoutDensity(next);
    try {
      localStorage.setItem(GALLERY_DENSITY_STORAGE_KEY, next);
    } catch {
      // 忽略
    }
  };
  const [collapsedRootIds, setCollapsedRootIds] = useState<Set<string>>(
    () => new Set()
  );

  // 选中分类时：在窄屏手机上自动收起抽屉，立即呈现筛选结果
  const selectCategoryAndCloseMobileDrawer = (categoryId: string | null) => {
    onSelectCategory(categoryId);
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setSidebarOpen(false);
    }
  };

  // 侧栏内联新建一级分类
  const [creatingRoot, setCreatingRoot] = useState(false);
  const [newRootName, setNewRootName] = useState("");
  const [newRootColor, setNewRootColor] = useState<CategoryColorKey>("rose");

  // 侧栏内联新建二级分类（仅允许挂在一级分类下，最多两级）
  const [creatingSubParentId, setCreatingSubParentId] = useState<string | null>(
    null
  );
  const [newSubName, setNewSubName] = useState("");
  const [newSubColor, setNewSubColor] = useState<CategoryColorKey>("sky");

  // 侧栏内联重命名 / 换色
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [editingColor, setEditingColor] = useState<CategoryColorKey>("rose");

  // 画廊内批量归类模式
  const [batchMode, setBatchMode] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<string>>(
    () => new Set()
  );
  const [batchTargetMenuOpen, setBatchTargetMenuOpen] = useState(false);

  // 同步批量模式给外层（用于自动抬高 Toast 避免遮挡底部批量操作条）
  useEffect(() => {
    onBatchModeChange?.(batchMode);
  }, [batchMode, onBatchModeChange]);

  useEffect(() => {
    return () => {
      onBatchModeChange?.(false);
    };
  }, [onBatchModeChange]);

  // D3：切换分类/标签/搜索或删除视频后，自动裁剪不在当前视野中的已选 ID，保证“所见即所选”
  useEffect(() => {
    setBatchSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visibleIds = new Set(videos.map((v) => v.aweme_id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visibleIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [videos]);

  // 侧栏分类项「···」操作菜单（自动判断向上/向下弹出，防止底部裁切）
  const [sidebarActionMenu, setSidebarActionMenu] = useState<{
    catId: string;
    openUp: boolean;
  } | null>(null);

  // 卡片右上角快捷归组菜单
  const [quickAssignMenu, setQuickAssignMenu] = useState<{
    videoId: string;
    align: "left" | "right";
    openUp: boolean;
  } | null>(null);

  // 顶部「账号」下拉菜单（切换登录抖音 / 小黑盒）
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  // 手机端侧栏抽屉左滑关闭手势位移
  const [drawerDragX, setDrawerDragX] = useState(0);
  const drawerSwipeRef = useRef<{ x: number; y: number; locked: "none" | "horiz" | "vert" } | null>(null);

  const subCreateRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (!creatingSubParentId) return;
    window.requestAnimationFrame(() => {
      subCreateRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    });
  }, [creatingSubParentId]);

  useEffect(() => {
    if (!quickAssignMenu && !batchTargetMenuOpen && !sidebarActionMenu && !accountMenuOpen) return;
    const close = () => {
      setQuickAssignMenu(null);
      setBatchTargetMenuOpen(false);
      setSidebarActionMenu(null);
      setAccountMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [quickAssignMenu, batchTargetMenuOpen, sidebarActionMenu, accountMenuOpen]);

  // Android 返回键在画廊内的逐层收起逻辑（菜单 -> 手机抽屉 -> 批量模式）
  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (quickAssignMenu || batchTargetMenuOpen || sidebarActionMenu || accountMenuOpen) {
        setQuickAssignMenu(null);
        setBatchTargetMenuOpen(false);
        setSidebarActionMenu(null);
        setAccountMenuOpen(false);
        return true;
      }
      if (
        sidebarOpen &&
        typeof window !== "undefined" &&
        window.innerWidth < 768
      ) {
        setSidebarOpen(false);
        return true;
      }
      if (batchMode) {
        setBatchMode(false);
        setBatchSelectedIds(new Set());
        setBatchTargetMenuOpen(false);
        return true;
      }
      return false;
    };
    return () => {
      backHandlerRef.current = null;
    };
  }, [
    backHandlerRef,
    quickAssignMenu,
    batchTargetMenuOpen,
    sidebarActionMenu,
    accountMenuOpen,
    sidebarOpen,
    batchMode,
  ]);

  // 退出批量模式时清空已选集合
  const toggleBatchMode = () => {
    setBatchMode((prev) => {
      if (prev) {
        setBatchSelectedIds(new Set());
        setBatchTargetMenuOpen(false);
      }
      return !prev;
    });
    setQuickAssignMenu(null);
  };

  const toggleBatchSelectVideo = (awemeId: string) => {
    setBatchSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(awemeId)) next.delete(awemeId);
      else next.add(awemeId);
      return next;
    });
  };

  const validVideoIdSet = useMemo(
    () => new Set(allVideos.map((v) => v.aweme_id)),
    [allVideos]
  );

  const rootCategories = useMemo(
    () => getRootCategories(categories),
    [categories]
  );

  const effectiveVideoSetMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const cat of categories) {
      map.set(
        cat.id,
        getEffectiveCategoryVideoSet(categories, cat.id, validVideoIdSet)
      );
    }
    return map;
  }, [categories, validVideoIdSet]);

  const videoBadgesMap = useMemo(() => {
    const map = new Map<
      string,
      Array<{ id: string; label: string; color: string }>
    >();
    for (const v of videos) {
      const badges = getVideoCategoryBadges(categories, v.aweme_id);
      if (badges.length > 0) {
        map.set(v.aweme_id, badges);
      }
    }
    return map;
  }, [categories, videos]);

  const activeRootCategory = useMemo(() => {
    if (!selectedCategoryId || selectedCategoryId === UNCATEGORIZED_ID) {
      return null;
    }
    const subUncatParentId = parseSubUncategorizedParentId(selectedCategoryId);
    if (subUncatParentId) {
      return (
        categories.find((c) => c.id === subUncatParentId && !c.parent_id) ||
        null
      );
    }
    const direct = categories.find((c) => c.id === selectedCategoryId);
    if (!direct) return null;
    if (direct.parent_id) {
      return (
        categories.find((c) => c.id === direct.parent_id && !c.parent_id) ||
        null
      );
    }
    return direct;
  }, [categories, selectedCategoryId]);

  const activeSubCategory = useMemo(() => {
    if (!selectedCategoryId || selectedCategoryId === UNCATEGORIZED_ID) {
      return null;
    }
    const found = categories.find((c) => c.id === selectedCategoryId);
    return found && found.parent_id ? found : null;
  }, [categories, selectedCategoryId]);

  const isViewingSubUncat =
    parseSubUncategorizedParentId(selectedCategoryId) !== null;

  const activeEditTarget = activeSubCategory || activeRootCategory;

  const activeCategoryLabel = useMemo(() => {
    if (!selectedCategoryId) return null;
    return getCategoryDisplayName(categories, selectedCategoryId) || null;
  }, [categories, selectedCategoryId]);

  const toggleRootExpand = (rootId: string) => {
    setCollapsedRootIds((prev) => {
      const next = new Set(prev);
      if (next.has(rootId)) next.delete(rootId);
      else next.add(rootId);
      return next;
    });
  };

  const openSidebarCreateRoot = () => {
    setSidebarOpen(true);
    setEditingId(null);
    setCreatingSubParentId(null);
    setCreatingRoot(true);
    setNewRootName("");
  };

  const openSidebarCreateSub = (root: CategoryItem) => {
    setSidebarOpen(true);
    setEditingId(null);
    setCreatingRoot(false);
    setCollapsedRootIds((prev) => {
      const next = new Set(prev);
      next.delete(root.id);
      return next;
    });
    setCreatingSubParentId(root.id);
    setNewSubName("");
    const idx = CATEGORY_COLOR_PRESETS.findIndex((c) => c.key === root.color);
    setNewSubColor(
      CATEGORY_COLOR_PRESETS[
        ((idx >= 0 ? idx : 0) + 1) % CATEGORY_COLOR_PRESETS.length
      ].key
    );
  };

  const handleSubmitNewRoot = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRootName.trim();
    if (!trimmed) return;
    const created = onCreateCategory(trimmed, newRootColor, null);
    if (created) {
      onSelectCategory(created.id);
      setCreatingRoot(false);
      setNewRootName("");
      const idx = CATEGORY_COLOR_PRESETS.findIndex(
        (c) => c.key === newRootColor
      );
      setNewRootColor(
        CATEGORY_COLOR_PRESETS[(idx + 1) % CATEGORY_COLOR_PRESETS.length].key
      );
    }
  };

  const handleSubmitNewSub = (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingSubParentId) return;
    const trimmed = newSubName.trim();
    if (!trimmed) return;
    const created = onCreateCategory(trimmed, newSubColor, creatingSubParentId);
    if (created) {
      onSelectCategory(created.id);
      setCreatingSubParentId(null);
      setNewSubName("");
    }
  };

  const startSidebarEdit = (cat: CategoryItem) => {
    setCreatingRoot(false);
    setCreatingSubParentId(null);
    setEditingId(cat.id);
    setEditingName(cat.name);
    setEditingColor(
      (CATEGORY_COLOR_PRESETS.find((c) => c.key === cat.color)?.key ||
        "rose") as CategoryColorKey
    );
  };

  const saveSidebarEdit = () => {
    if (!editingId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameCategory(editingId, trimmed, editingColor);
    }
    setEditingId(null);
  };

  const renderSidebarEditForm = (cat: CategoryItem) => (
    <div
      key={`edit-${cat.id}`}
      className="my-1 rounded-xl border border-dy-accent/45 bg-[#191C2A] p-2.5 shadow-lg"
    >
      <input
        type="text"
        autoFocus
        value={editingName}
        onChange={(e) => setEditingName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") saveSidebarEdit();
          if (e.key === "Escape") setEditingId(null);
        }}
        className="w-full rounded-lg border border-white/15 bg-black/35 px-2.5 py-1 text-xs text-white focus:border-dy-accent focus:outline-none"
      />
      <div className="mt-2 flex items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_COLOR_PRESETS.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setEditingColor(c.key)}
              title={c.label}
              className={`h-3 w-3 shrink-0 rounded-full transition ${c.dot} ${
                editingColor === c.key
                  ? "scale-110 ring-2 ring-white"
                  : "opacity-50 hover:opacity-100"
              }`}
            />
          ))}
        </div>
        <span className="shrink-0 text-[10px] text-dy-muted">
          {getCategoryColorStyle(editingColor).label}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] text-dy-muted hover:bg-white/[0.06] hover:text-white"
        >
          取消
        </button>
        <button
          type="button"
          onClick={saveSidebarEdit}
          disabled={!editingName.trim()}
          className="whitespace-nowrap rounded-md bg-dy-accent px-2.5 py-0.5 text-[11px] font-medium text-white disabled:opacity-35"
        >
          保存
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-full flex-col bg-dy-bg text-dy-text">
      {/* 精简顶部栏（桌面端单行清爽布局；手机端自动适配两行零溢出） */}
      <header className="dpf-safe-top-padded flex shrink-0 flex-col gap-2 border-b border-white/[0.06] bg-[#141621] px-3 pb-2.5 md:h-14 md:flex-row md:items-center md:justify-between md:gap-3 md:px-4 md:py-0">
        <div className="flex min-w-0 items-center justify-between gap-2 md:justify-start md:gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? "收起左侧分类栏" : "展开左侧分类栏"}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.04] text-dy-muted transition hover:bg-white/[0.07] hover:text-white md:h-8 md:w-8 md:bg-transparent"
              title={sidebarOpen ? "收起左侧分类栏" : "展开左侧分类栏"}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeft className="h-4 w-4" />
              )}
            </button>

            <div className="hidden items-center gap-2 sm:flex">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#4A78D6] text-white">
                <FileText className="h-3.5 w-3.5" />
              </div>
              <h1 className="text-sm font-semibold tracking-wide text-white">
                简记
              </h1>
            </div>

            <button
              type="button"
              onClick={onStartFeed}
              disabled={videos.length === 0}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-dy-accent px-3 py-1.5 text-xs font-medium text-white transition hover:bg-dy-accent/90 active:scale-[0.98] disabled:opacity-40 md:ml-1 md:px-3.5"
              title="以紧凑 9:16 手机竖屏窗口连续上下刷"
            >
              <Play className="h-3 w-3 fill-current" />
              <span className="max-w-[118px] truncate sm:max-w-[140px]">
                {activeCategoryLabel
                  ? `刷「${activeCategoryLabel}」`
                  : "进入上下刷"}
              </span>
            </button>

            {/* 桌面端「简记」顶部「紧凑（横屏封面）/ 宽松（竖截封面）」模式切换 */}
            <div
              role="radiogroup"
              aria-label="封面与布局密度"
              className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.04] p-0.5 text-[11px] text-dy-muted md:inline-flex"
            >
              <button
                type="button"
                role="radio"
                aria-checked={layoutDensity === "compact"}
                onClick={() => changeLayoutDensity("compact")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition active:scale-[0.97] ${
                  layoutDensity === "compact"
                    ? "bg-white/[0.15] font-medium text-white shadow-sm"
                    : "hover:text-white"
                }`}
                title="紧凑布局：16:9 横屏/横截封面，同屏浏览更多作品"
              >
                <RectangleHorizontal className="h-3.5 w-3.5" />
                <span>紧凑</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={layoutDensity === "spacious"}
                onClick={() => changeLayoutDensity("spacious")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition active:scale-[0.97] ${
                  layoutDensity === "spacious"
                    ? "bg-white/[0.15] font-medium text-white shadow-sm"
                    : "hover:text-white"
                }`}
                title="宽松布局：3:4 竖截封面，舒展大卡浏览"
              >
                <RectangleVertical className="h-3.5 w-3.5" />
                <span>宽松</span>
              </button>
            </div>

            {coverSyncProgress ? (
              <div className="hidden items-center gap-1.5 rounded-full border border-dy-accent/30 bg-dy-accent/10 px-2.5 py-1 text-[11px] text-dy-text md:inline-flex">
                <Loader2 className="h-3 w-3 animate-spin text-dy-accent" />
                缓存封面 {coverSyncProgress.completed}/{coverSyncProgress.total}
              </div>
            ) : (
              missingCoverCount > 0 && (
                <button
                  type="button"
                  onClick={onCacheMissingCovers}
                  className="hidden items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-dy-muted transition hover:border-dy-accent/50 hover:text-white md:inline-flex"
                  title="补全尚未缓存到本地的封面图"
                >
                  <Download className="h-3 w-3 text-dy-accent" />
                  补封面 ({missingCoverCount})
                </button>
              )
            )}
          </div>

          {/* 手机端第一行右侧快捷工具按钮（含双平台账号下拉菜单） */}
          <div className="flex shrink-0 items-center gap-1.5 md:hidden">
            <button
              type="button"
              onClick={toggleBatchMode}
              aria-label={batchMode ? "退出批量归类" : "批量归类"}
              className={`inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-[11.5px] font-medium transition active:scale-[0.96] ${
                batchMode
                  ? "bg-dy-accent text-white shadow-sm shadow-dy-accent/30"
                  : "border border-white/[0.08] bg-white/[0.04] text-dy-text"
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>{batchMode ? "完成" : "批量"}</span>
            </button>

            {isTauriRuntime() ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAccountMenuOpen((v) => !v);
                  }}
                  aria-label="切换登录抖音或小黑盒账号"
                  className={`inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-[11.5px] text-dy-text transition active:scale-[0.96] ${
                    accountMenuOpen
                      ? "border-white/20 bg-white/[0.1] text-white"
                      : "border-white/[0.08] bg-white/[0.04]"
                  }`}
                >
                  <span className="relative flex items-center">
                    <LogIn className="h-3.5 w-3.5 text-dy-accent" />
                    {(accountStatus?.douyin_logged_in ||
                      accountStatus?.heybox_logged_in) && (
                      <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    )}
                  </span>
                  <span>账号</span>
                  <ChevronDown className="h-3 w-3 opacity-60" />
                </button>

                {accountMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="dpf-pop-in absolute right-0 top-11 z-50 w-52 rounded-2xl border border-white/[0.12] bg-[#181B2A]/95 p-1.5 text-xs shadow-2xl backdrop-blur-xl"
                  >
                    <div className="px-2.5 py-1.5 text-[10px] font-medium text-dy-muted">
                      内置浏览器登录态（互不干扰）
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onOpenLogin("douyin");
                      }}
                      className="flex min-h-[42px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-white/90 transition active:scale-[0.98] hover:bg-white/[0.08]"
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            accountStatus?.douyin_logged_in
                              ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"
                              : "bg-white/25"
                          }`}
                        />
                        <span>抖音账号</span>
                      </span>
                      <span className="text-[11px] text-dy-muted">
                        {accountStatus?.douyin_logged_in ? "已登录" : "去登录"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onOpenLogin("heybox");
                      }}
                      className="flex min-h-[42px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-white/90 transition active:scale-[0.98] hover:bg-white/[0.08]"
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            accountStatus?.heybox_logged_in
                              ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"
                              : "bg-white/25"
                          }`}
                        />
                        <span>小黑盒账号</span>
                      </span>
                      <span className="text-[11px] text-dy-muted">
                        {accountStatus?.heybox_logged_in ? "已登录" : "去登录"}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onOpenLogin("douyin")}
                aria-label="账号登录"
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11.5px] text-dy-text transition active:scale-[0.96]"
              >
                <LogIn className="h-3.5 w-3.5 text-dy-accent" />
                <span>登录</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenImport}
              aria-label="同步与导入"
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11.5px] text-dy-text transition active:scale-[0.96]"
            >
              <RefreshCw className="h-3.5 w-3.5 text-dy-accent" />
              <span>同步</span>
            </button>
          </div>
        </div>

        {/* 右侧搜索与桌面工具按钮 */}
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1 md:w-56 md:flex-none lg:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dy-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索标题、标签或备注..."
              className="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] py-2 pl-8 pr-7 text-xs text-white placeholder:text-dy-muted/70 transition focus:border-dy-accent/60 focus:bg-white/[0.06] focus:outline-none md:rounded-lg md:py-1.5"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-dy-muted hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* 手机端第二行右侧封面缓存入口 */}
          {coverSyncProgress ? (
            <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-dy-accent/30 bg-dy-accent/10 px-2 py-1 text-[10px] text-dy-text md:hidden">
              <Loader2 className="h-3 w-3 animate-spin text-dy-accent" />
              {coverSyncProgress.completed}/{coverSyncProgress.total}
            </div>
          ) : (
            missingCoverCount > 0 && (
              <button
                type="button"
                onClick={onCacheMissingCovers}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-dy-muted md:hidden"
              >
                <Download className="h-3 w-3 text-dy-accent" />
                补封面
              </button>
            )
          )}

          <button
            type="button"
            onClick={toggleBatchMode}
            className={`hidden shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition md:inline-flex ${
              batchMode
                ? "bg-dy-accent text-white"
                : "border border-white/[0.08] bg-white/[0.04] text-dy-text hover:bg-white/[0.08]"
            }`}
            title="在当前画廊直接多选视频并一键归入分类"
          >
            <CheckSquare className="h-3.5 w-3.5" />
            {batchMode ? "退出批量" : "批量归类"}
          </button>

          {isTauriRuntime() ? (
            <div className="relative hidden shrink-0 md:block">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAccountMenuOpen((v) => !v);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs text-dy-text transition ${
                  accountMenuOpen
                    ? "border-white/20 bg-white/[0.1] text-white"
                    : "border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08]"
                }`}
                title="登录抖音或小黑盒账号以同步与播放仅自己可见视频"
              >
                <LogIn className="h-3.5 w-3.5 text-dy-accent" />
                <span>账号</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </button>

              {accountMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="dpf-pop-in absolute right-0 top-10 z-50 w-48 rounded-xl border border-white/[0.12] bg-[#181B2A]/95 p-1.5 text-xs shadow-2xl backdrop-blur-xl"
                >
                  <div className="px-2.5 py-1 text-[10px] font-medium text-dy-muted">
                    内置浏览器登录态（互不干扰）
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenLogin("douyin");
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-white/90 transition hover:bg-white/[0.08]"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          accountStatus?.douyin_logged_in
                            ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"
                            : "bg-white/25"
                        }`}
                      />
                      <span>抖音账号</span>
                    </span>
                    <span className="text-[10px] text-dy-muted">
                      {accountStatus?.douyin_logged_in ? "已登录" : "去登录"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenLogin("heybox");
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-white/90 transition hover:bg-white/[0.08]"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          accountStatus?.heybox_logged_in
                            ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"
                            : "bg-white/25"
                        }`}
                      />
                      <span>小黑盒账号</span>
                    </span>
                    <span className="text-[10px] text-dy-muted">
                      {accountStatus?.heybox_logged_in ? "已登录" : "去登录"}
                    </span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onOpenLogin("douyin")}
              className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs text-dy-text transition hover:bg-white/[0.08] md:inline-flex"
              title="登录抖音以获取私密作品播放权限"
            >
              <LogIn className="h-3.5 w-3.5 text-dy-accent" />
              登录抖音
            </button>
          )}

          <button
            type="button"
            onClick={onOpenImport}
            className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs text-dy-text transition hover:bg-white/[0.08] md:inline-flex"
          >
            <RefreshCw className="h-3.5 w-3.5 text-dy-accent" />
            同步 / 导入
          </button>
        </div>
      </header>

      {/* 主体双栏：左侧极简两级分类树侧边栏（手机端为平滑遮罩抽屉） + 右侧视频画廊 */}
      <div className="relative flex flex-1 overflow-hidden">
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 z-30 bg-black/60 backdrop-blur-[2px] md:hidden"
          />
        )}
        {sidebarOpen && (
          <aside
            onPointerDown={(e) => {
              if (typeof window !== "undefined" && window.innerWidth >= 768) return;
              drawerSwipeRef.current = { x: e.clientX, y: e.clientY, locked: "none" };
            }}
            onPointerMove={(e) => {
              const s = drawerSwipeRef.current;
              if (!s) return;
              const dx = e.clientX - s.x;
              const dy = e.clientY - s.y;
              if (s.locked === "none") {
                if (Math.hypot(dx, dy) < 12) return;
                s.locked = Math.abs(dx) > Math.abs(dy) * 1.2 && dx < 0 ? "horiz" : "vert";
              }
              if (s.locked === "horiz") {
                setDrawerDragX(Math.min(0, dx));
              }
            }}
            onPointerUp={() => {
              const s = drawerSwipeRef.current;
              drawerSwipeRef.current = null;
              if (s?.locked === "horiz" && drawerDragX <= -54) {
                setSidebarOpen(false);
              }
              setDrawerDragX(0);
            }}
            onPointerCancel={() => {
              drawerSwipeRef.current = null;
              setDrawerDragX(0);
            }}
            style={
              drawerDragX < 0
                ? { transform: `translate3d(${drawerDragX}px, 0, 0)` }
                : undefined
            }
            className={`dpf-safe-top dpf-safe-bottom fixed inset-y-0 left-0 z-40 flex w-[284px] max-w-[84vw] shrink-0 flex-col border-r border-white/[0.07] bg-gradient-to-b from-[#141724] via-[#10121D] to-[#0D0F18] shadow-2xl md:static md:inset-auto md:z-auto md:w-[276px] md:max-w-none md:pt-0 md:pb-0 md:shadow-none ${
              drawerDragX === 0 ? "transition-transform duration-150" : ""
            }`}
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2.5 md:hidden">
              <div className="flex items-center gap-2">
                <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#4A78D6] text-white shadow-sm shadow-[#4A78D6]/30">
                  <FileText className="h-3.5 w-3.5" />
                </div>
                <span className="text-xs font-semibold text-white">分类目录</span>
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="收起分类抽屉"
                className="rounded-lg p-1.5 text-dy-muted hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav
              aria-label="分类导航"
              className="flex flex-1 flex-col overflow-hidden"
            >
              {/* 顶部双格触感 Bento 概览卡（大点击热区、严格单选、无收藏项） */}
              <div
                role="radiogroup"
                aria-label="全部与未分类筛选"
                className="grid grid-cols-2 gap-2.5 px-3.5 pt-3.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedCategoryId === null}
                  onClick={() => {
                    selectCategoryAndCloseMobileDrawer(null);
                    onSelectTag(null);
                  }}
                  className={`group relative flex h-[70px] flex-col justify-between rounded-2xl p-3 text-left transition-all duration-150 active:scale-[0.97] ${
                    rootCategories.length === 0 ? "col-span-2" : ""
                  } ${
                    selectedCategoryId === null
                      ? "bg-gradient-to-br from-white/[0.17] via-white/[0.11] to-white/[0.06] text-white ring-1 ring-white/30 shadow-[0_10px_24px_-12px_rgba(255,255,255,0.28),inset_0_1px_0_rgba(255,255,255,0.22)]"
                      : "bg-white/[0.035] text-white/75 ring-1 ring-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:bg-white/[0.07] hover:text-white hover:ring-white/[0.15]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-lg transition ${
                        selectedCategoryId === null
                          ? "bg-white text-[#11131D] shadow-sm"
                          : "bg-white/[0.08] text-white/75 group-hover:bg-white/[0.14] group-hover:text-white"
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                    </span>
                    {selectedCategoryId === null && (
                      <span className="h-1.5 w-1.5 rounded-full bg-dy-accent shadow-[0_0_8px_rgba(254,44,85,0.9)]" />
                    )}
                  </div>
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-xs font-medium">全部作品</span>
                    <span className="font-mono text-sm font-semibold tabular-nums">
                      {totalVideoCount}
                    </span>
                  </div>
                </button>

                {rootCategories.length > 0 && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selectedCategoryId === UNCATEGORIZED_ID}
                    onClick={() =>
                      selectCategoryAndCloseMobileDrawer(UNCATEGORIZED_ID)
                    }
                    className={`group relative flex h-[70px] flex-col justify-between rounded-2xl p-3 text-left transition-all duration-150 active:scale-[0.97] ${
                      selectedCategoryId === UNCATEGORIZED_ID
                        ? "bg-gradient-to-br from-amber-500/[0.22] via-amber-500/[0.12] to-white/[0.04] text-amber-50 ring-1 ring-amber-400/50 shadow-[0_10px_24px_-12px_rgba(251,191,36,0.38),inset_0_1px_0_rgba(255,255,255,0.16)]"
                        : "bg-white/[0.035] text-white/75 ring-1 ring-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:bg-white/[0.07] hover:text-white hover:ring-white/[0.15]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-lg transition ${
                          selectedCategoryId === UNCATEGORIZED_ID
                            ? "bg-amber-400 text-[#11131D] shadow-sm"
                            : "bg-amber-500/[0.12] text-amber-300/85 group-hover:bg-amber-500/[0.2]"
                        }`}
                      >
                        <Inbox className="h-3.5 w-3.5" />
                      </span>
                      {selectedCategoryId === UNCATEGORIZED_ID && (
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]" />
                      )}
                    </div>
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-xs font-medium">未分类</span>
                      <span className="font-mono text-sm font-semibold tabular-nums">
                        {uncategorizedCount}
                      </span>
                    </div>
                  </button>
                )}
              </div>

              {/* 分类区块标题 + 顺手的新建胶囊按钮 */}
              <div className="flex items-center justify-between px-4 pb-2 pt-4">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold tracking-wider text-white/45">
                    我的分类
                  </span>
                  {rootCategories.length > 0 && (
                    <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/45">
                      {rootCategories.length}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={openSidebarCreateRoot}
                  className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white/80 ring-1 ring-white/[0.08] transition hover:bg-dy-accent hover:text-white hover:ring-dy-accent/60 active:scale-95"
                  title="新建一级分类"
                >
                  <Plus className="h-3 w-3" />
                  <span>新建分类</span>
                </button>
              </div>

              {/* 暗曜玻璃集合卡片列表（一级大卡片 + 圆润二级子胶囊 + 底部未细分/新建子分类双芯片） */}
              <div
                role="radiogroup"
                aria-label="一级分类筛选"
                className="dpf-thin-scrollbar flex-1 space-y-2.5 overflow-y-auto px-3 pb-4"
              >
                {/* 内联新建一级分类表单 */}
                {creatingRoot && (
                  <form
                    onSubmit={handleSubmitNewRoot}
                    className="dpf-pop-in rounded-2xl border border-dy-accent/50 bg-[#191C2B] p-3 shadow-xl"
                  >
                    <div className="mb-2 text-[11px] font-medium text-dy-accent">
                      新建一级分类
                    </div>
                    <input
                      type="text"
                      autoFocus
                      value={newRootName}
                      onChange={(e) => setNewRootName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setCreatingRoot(false);
                      }}
                      placeholder="输入分类名称（如 漫画 / 3D）"
                      className="w-full rounded-xl border border-white/15 bg-black/35 px-3 py-1.5 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                    />
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {CATEGORY_COLOR_PRESETS.map((c) => (
                          <button
                            key={c.key}
                            type="button"
                            onClick={() => setNewRootColor(c.key)}
                            title={c.label}
                            className={`h-3.5 w-3.5 shrink-0 rounded-full transition ${c.dot} ${
                              newRootColor === c.key
                                ? `scale-110 ring-2 ring-white ${c.dotGlow}`
                                : "opacity-50 hover:opacity-100"
                            }`}
                          />
                        ))}
                      </div>
                      <span className="shrink-0 text-[10px] text-dy-muted">
                        {getCategoryColorStyle(newRootColor).label}
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
                      <button
                        type="button"
                        onClick={() => setCreatingRoot(false)}
                        className="whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] text-dy-muted hover:bg-white/[0.06] hover:text-white"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={!newRootName.trim()}
                        className="whitespace-nowrap rounded-lg bg-dy-accent px-3 py-1 text-[11px] font-medium text-white disabled:opacity-35"
                      >
                        创建
                      </button>
                    </div>
                  </form>
                )}

                {rootCategories.length === 0 && !creatingRoot ? (
                  <button
                    type="button"
                    onClick={openSidebarCreateRoot}
                    className="flex w-full flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.02] px-4 py-8 text-center text-dy-muted transition hover:border-dy-accent/60 hover:bg-dy-accent/[0.06] hover:text-white"
                  >
                    <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-dy-accent/15 text-dy-accent">
                      <Plus className="h-4 w-4" />
                    </span>
                    <span className="text-xs font-medium text-white/90">
                      创建第一个分类
                    </span>
                    <span className="mt-1 text-[11px] text-white/45">
                      支持最多两级父 / 子分类
                    </span>
                  </button>
                ) : (
                  rootCategories.map((root) => {
                    const isRootDirectlySelected =
                      selectedCategoryId === root.id;
                    const style = getCategoryColorStyle(root.color);
                    const count = effectiveVideoSetMap.get(root.id)?.size ?? 0;
                    const children = getChildCategories(categories, root.id);
                    const isCollapsed = collapsedRootIds.has(root.id);
                    const directOnlyCount =
                      children.length > 0
                        ? getDirectOnlyCategoryVideoSet(
                            categories,
                            root.id,
                            validVideoIdSet
                          ).size
                        : 0;
                    const subUncatId = makeSubUncategorizedId(root.id);
                    const showDirectOnly =
                      children.length > 0 &&
                      (directOnlyCount > 0 ||
                        selectedCategoryId === subUncatId);
                    const isCardActiveBranch =
                      activeRootCategory?.id === root.id;
                    const hasOpenMenuInCard =
                      sidebarActionMenu?.catId === root.id ||
                      children.some((c) => sidebarActionMenu?.catId === c.id);
                    const showSubTray =
                      (!isCollapsed && children.length > 0) ||
                      creatingSubParentId === root.id ||
                      isRootDirectlySelected;

                    return (
                      <div
                        key={root.id}
                        style={
                          isCardActiveBranch
                            ? {
                                backgroundImage: `linear-gradient(145deg, ${style.hex}18 0%, rgba(255, 255, 255, 0.035) 58%, rgba(16, 18, 29, 0.6) 100%)`,
                                borderColor: `${style.hex}44`,
                                boxShadow: `0 12px 26px -18px ${style.hex}85, inset 0 1px 0 rgba(255, 255, 255, 0.1)`,
                              }
                            : undefined
                        }
                        className={`group/card relative select-none rounded-2xl border transition-all duration-200 ${
                          hasOpenMenuInCard ? "z-30" : ""
                        } ${
                          isCardActiveBranch
                            ? ""
                            : "border-white/[0.06] bg-white/[0.028] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:border-white/[0.12] hover:bg-white/[0.045]"
                        }`}
                      >
                        {editingId === root.id ? (
                          <div className="p-2">
                            {renderSidebarEditForm(root)}
                          </div>
                        ) : (
                          <div className="flex min-h-[48px] items-center gap-1.5 px-2.5 py-2">
                            {/* 一级分类主点击区（30px 彩色玻璃图标块 + 标题） */}
                            <button
                              type="button"
                              role="radio"
                              aria-checked={isRootDirectlySelected}
                              onClick={() =>
                                selectCategoryAndCloseMobileDrawer(root.id)
                              }
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                            >
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl transition-all duration-150 ${
                                  isRootDirectlySelected
                                    ? style.iconTileActive
                                    : style.iconTile
                                }`}
                              >
                                {children.length > 0 && !isCollapsed ? (
                                  <FolderOpen className="h-3.5 w-3.5" />
                                ) : (
                                  <Folder className="h-3.5 w-3.5" />
                                )}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div
                                  className={`truncate text-[13.5px] font-semibold tracking-[0.01em] transition ${
                                    isCardActiveBranch
                                      ? "text-white"
                                      : "text-white/85 group-hover/card:text-white"
                                  }`}
                                >
                                  {root.name}
                                </div>
                                {children.length > 0 && isCollapsed && (
                                  <div className="text-[10px] text-white/40">
                                    {children.length} 个二级分类
                                  </div>
                                )}
                              </div>
                            </button>

                            {/* 右侧计数胶囊（常驻不跳动） + 折叠按钮 + 「···」菜单 */}
                            <div className="relative flex shrink-0 items-center gap-1">
                              <span
                                className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition ${
                                  isRootDirectlySelected
                                    ? "bg-white/20 text-white"
                                    : "bg-white/[0.06] text-white/55"
                                }`}
                              >
                                {count}
                              </span>

                              {children.length > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleRootExpand(root.id);
                                  }}
                                  className="flex h-6 w-6 items-center justify-center rounded-lg text-white/45 transition hover:bg-white/[0.1] hover:text-white"
                                  title={
                                    isCollapsed ? "展开二级分类" : "收起二级分类"
                                  }
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (sidebarActionMenu?.catId === root.id) {
                                    setSidebarActionMenu(null);
                                    return;
                                  }
                                  const rect =
                                    e.currentTarget.getBoundingClientRect();
                                  setSidebarActionMenu({
                                    catId: root.id,
                                    openUp:
                                      window.innerHeight - rect.bottom < 190,
                                  });
                                }}
                                className={`flex h-6 w-6 items-center justify-center rounded-lg text-white/50 transition hover:bg-white/[0.12] hover:text-white ${
                                  sidebarActionMenu?.catId === root.id ||
                                  isRootDirectlySelected
                                    ? "opacity-100"
                                    : "opacity-75 md:opacity-0 md:group-hover/card:opacity-100 focus-visible:opacity-100"
                                }`}
                                title={`管理「${root.name}」`}
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </button>

                              {/* 一级分类「···」悬浮菜单（避免误触删除） */}
                              {sidebarActionMenu?.catId === root.id && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className={`dpf-pop-in absolute right-0 z-40 w-40 rounded-xl border border-white/[0.12] bg-[#181B2A]/95 p-1.5 text-xs shadow-2xl backdrop-blur-xl ${
                                    sidebarActionMenu.openUp
                                      ? "bottom-8"
                                      : "top-8"
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSidebarActionMenu(null);
                                      openSidebarCreateSub(root);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/90 transition hover:bg-white/[0.08] hover:text-white"
                                  >
                                    <Plus className="h-3.5 w-3.5 text-dy-accent" />
                                    <span>新建二级分类</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSidebarActionMenu(null);
                                      onOpenCategoryManager(root.id, null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/[0.08] hover:text-white"
                                  >
                                    <CheckSquare className="h-3.5 w-3.5 text-white/60" />
                                    <span>勾选分类视频</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSidebarActionMenu(null);
                                      startSidebarEdit(root);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/[0.08] hover:text-white"
                                  >
                                    <Pencil className="h-3.5 w-3.5 text-white/60" />
                                    <span>重命名 / 换色</span>
                                  </button>
                                  <div className="my-1 border-t border-white/[0.07]" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSidebarActionMenu(null);
                                      onDeleteCategory(root.id);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-200"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>删除分类</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* 卡片内凹二级子分类区（圆润 36px 触感胶囊 + 底部「未细分 / + 子分类」双芯片） */}
                        {showSubTray && (
                          <div className="px-2 pb-2">
                            <div className="mb-2 border-t border-white/[0.06]" />

                            {!isCollapsed && children.length > 0 && (
                              <div className="space-y-1">
                                {children.map((sub) => {
                                  const isSubSelected =
                                    selectedCategoryId === sub.id;
                                  const subStyle = getCategoryColorStyle(
                                    sub.color
                                  );
                                  const subCount =
                                    effectiveVideoSetMap.get(sub.id)?.size ?? 0;

                                  if (editingId === sub.id) {
                                    return renderSidebarEditForm(sub);
                                  }

                                  return (
                                    <div
                                      key={sub.id}
                                      className={`group/sub relative flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 py-1.5 transition-all duration-150 ${
                                        sidebarActionMenu?.catId === sub.id
                                          ? "z-30"
                                          : ""
                                      } ${
                                        isSubSelected
                                          ? subStyle.subPillSoft
                                          : "bg-white/[0.025] text-white/75 hover:bg-white/[0.075] hover:text-white"
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        role="radio"
                                        aria-checked={isSubSelected}
                                        onClick={() =>
                                          selectCategoryAndCloseMobileDrawer(
                                            sub.id
                                          )
                                        }
                                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                      >
                                        <span
                                          className={`h-2 w-2 shrink-0 rounded-full transition-transform ${subStyle.dot} ${
                                            isSubSelected
                                              ? `scale-110 ${subStyle.dotGlow}`
                                              : "opacity-85"
                                          }`}
                                        />
                                        <span className="truncate text-[12.5px] font-medium">
                                          {sub.name}
                                        </span>
                                      </button>

                                      <div className="relative flex shrink-0 items-center gap-1">
                                        <span
                                          className={`rounded-full px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums ${
                                            isSubSelected
                                              ? "bg-white/20 text-white"
                                              : "bg-white/[0.05] text-white/50"
                                          }`}
                                        >
                                          {subCount}
                                        </span>

                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (
                                              sidebarActionMenu?.catId ===
                                              sub.id
                                            ) {
                                              setSidebarActionMenu(null);
                                              return;
                                            }
                                            const rect =
                                              e.currentTarget.getBoundingClientRect();
                                            setSidebarActionMenu({
                                              catId: sub.id,
                                              openUp:
                                                window.innerHeight -
                                                  rect.bottom <
                                                160,
                                            });
                                          }}
                                          className={`flex h-6 w-6 items-center justify-center rounded-lg text-white/50 transition hover:bg-white/[0.12] hover:text-white ${
                                            sidebarActionMenu?.catId ===
                                              sub.id || isSubSelected
                                              ? "opacity-100"
                                              : "opacity-75 md:opacity-0 md:group-hover/sub:opacity-100 focus-visible:opacity-100"
                                          }`}
                                          title={`管理「${sub.name}」`}
                                        >
                                          <MoreHorizontal className="h-3.5 w-3.5" />
                                        </button>

                                        {/* 二级分类「···」菜单（最多两级，不提供继续新建下级） */}
                                        {sidebarActionMenu?.catId ===
                                          sub.id && (
                                          <div
                                            onClick={(e) => e.stopPropagation()}
                                            className={`dpf-pop-in absolute right-0 z-40 w-36 rounded-xl border border-white/[0.12] bg-[#181B2A]/95 p-1.5 text-xs shadow-2xl backdrop-blur-xl ${
                                              sidebarActionMenu.openUp
                                                ? "bottom-7"
                                                : "top-7"
                                            }`}
                                          >
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setSidebarActionMenu(null);
                                                onOpenCategoryManager(
                                                  sub.id,
                                                  null
                                                );
                                              }}
                                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/[0.08] hover:text-white"
                                            >
                                              <CheckSquare className="h-3.5 w-3.5 text-white/60" />
                                              <span>勾选视频</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setSidebarActionMenu(null);
                                                startSidebarEdit(sub);
                                              }}
                                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/[0.08] hover:text-white"
                                            >
                                              <Pencil className="h-3.5 w-3.5 text-white/60" />
                                              <span>重命名 / 换色</span>
                                            </button>
                                            <div className="my-1 border-t border-white/[0.07]" />
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setSidebarActionMenu(null);
                                                onDeleteCategory(sub.id);
                                              }}
                                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-200"
                                            >
                                              <Trash2 className="h-3.5 w-3.5" />
                                              <span>删除二级分类</span>
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* 内联新建二级分类表单 */}
                            {creatingSubParentId === root.id && (
                              <form
                                ref={subCreateRef}
                                onSubmit={handleSubmitNewSub}
                                className="dpf-pop-in mt-1.5 rounded-xl border border-dy-accent/50 bg-[#191C2B] p-2.5 shadow-lg"
                              >
                                <div className="mb-1.5 flex items-center gap-1 text-[10px] font-medium text-dy-accent">
                                  <CornerDownRight className="h-3 w-3 shrink-0" />
                                  <span className="truncate">
                                    在「{root.name}」下新建二级分类
                                  </span>
                                </div>
                                <input
                                  type="text"
                                  autoFocus
                                  value={newSubName}
                                  onChange={(e) =>
                                    setNewSubName(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      setCreatingSubParentId(null);
                                    }
                                  }}
                                  placeholder="输入二级分类名..."
                                  className="w-full rounded-lg border border-white/15 bg-black/35 px-2.5 py-1.5 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                                />
                                <div className="mt-2 flex items-center justify-between gap-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {CATEGORY_COLOR_PRESETS.map((c) => (
                                      <button
                                        key={c.key}
                                        type="button"
                                        onClick={() => setNewSubColor(c.key)}
                                        title={c.label}
                                        className={`h-3.5 w-3.5 shrink-0 rounded-full transition ${c.dot} ${
                                          newSubColor === c.key
                                            ? `scale-110 ring-2 ring-white ${c.dotGlow}`
                                            : "opacity-50 hover:opacity-100"
                                        }`}
                                      />
                                    ))}
                                  </div>
                                  <span className="shrink-0 text-[10px] text-dy-muted">
                                    {getCategoryColorStyle(newSubColor).label}
                                  </span>
                                </div>
                                <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
                                  <button
                                    type="button"
                                    onClick={() => setCreatingSubParentId(null)}
                                    className="whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] text-dy-muted hover:bg-white/[0.06] hover:text-white"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="submit"
                                    disabled={!newSubName.trim()}
                                    className="whitespace-nowrap rounded-lg bg-dy-accent px-3 py-1 text-[11px] font-medium text-white disabled:opacity-35"
                                  >
                                    创建
                                  </button>
                                </div>
                              </form>
                            )}

                            {/* 底部轻量双芯片：「未细分」 + 「+ 子分类」（美观省空间且顺手好点） */}
                            {creatingSubParentId !== root.id && (
                              <div className="mt-1.5 flex items-center gap-1.5">
                                {showDirectOnly && (
                                  <button
                                    type="button"
                                    role="radio"
                                    aria-checked={
                                      selectedCategoryId === subUncatId
                                    }
                                    onClick={() =>
                                      selectCategoryAndCloseMobileDrawer(
                                        subUncatId
                                      )
                                    }
                                    className={`inline-flex h-7 flex-1 items-center justify-between gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition active:scale-[0.98] ${
                                      selectedCategoryId === subUncatId
                                        ? "bg-white/[0.16] text-white ring-1 ring-white/35"
                                        : "bg-black/25 text-white/55 ring-1 ring-white/[0.06] hover:bg-white/[0.08] hover:text-white"
                                    }`}
                                  >
                                    <span className="inline-flex items-center gap-1.5 truncate">
                                      <CircleDashed className="h-3 w-3 shrink-0 opacity-75" />
                                      <span className="truncate">未细分</span>
                                    </span>
                                    <span className="font-mono text-[10px] tabular-nums opacity-80">
                                      {directOnlyCount}
                                    </span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => openSidebarCreateSub(root)}
                                  className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-dashed border-white/[0.13] bg-white/[0.02] px-2.5 text-[11px] font-medium text-white/55 transition hover:border-dy-accent/65 hover:bg-dy-accent/15 hover:text-white active:scale-[0.98] ${
                                    showDirectOnly ? "shrink-0" : "flex-1"
                                  }`}
                                  title={`在「${root.name}」下新建二级分类（最多两级）`}
                                >
                                  <Plus className="h-3 w-3 text-dy-accent" />
                                  <span>子分类</span>
                                </button>

                                {!showDirectOnly &&
                                  children.length === 0 &&
                                  isRootDirectlySelected && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenCategoryManager(root.id, null)
                                      }
                                      className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-lg bg-white/[0.06] px-2.5 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.14] hover:text-white active:scale-[0.98]"
                                    >
                                      <CheckSquare className="h-3 w-3 text-dy-accent" />
                                      <span>勾选视频</span>
                                    </button>
                                  )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </nav>

            {/* 侧边栏底部：精致毛玻璃入口 */}
            <div className="border-t border-white/[0.07] bg-[#0C0E17]/90 p-3">
              <button
                type="button"
                onClick={() =>
                  onOpenCategoryManager(activeEditTarget?.id || null, null)
                }
                className="flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-white/[0.05] px-3 text-xs font-medium text-white/85 ring-1 ring-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:bg-dy-accent hover:text-white hover:ring-dy-accent/60 active:scale-[0.98]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>管理分类与视频</span>
              </button>
            </div>
          </aside>
        )}

        {/* 右侧主画廊区域 */}
        <div className="relative flex flex-1 flex-col overflow-hidden bg-dy-bg">
          {/* 内容区简洁上下文栏（面包屑 + 快捷编辑 + 排序） */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.05] px-3 py-2 sm:px-5 sm:py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              {activeRootCategory ? (
                <div className="flex min-w-0 items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectCategory(activeRootCategory.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 transition ${
                      activeSubCategory || isViewingSubUncat
                        ? "text-dy-muted hover:bg-white/[0.06] hover:text-white"
                        : "font-semibold text-white"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        getCategoryColorStyle(activeRootCategory.color).dot
                      }`}
                    />
                    <span>{activeRootCategory.name}</span>
                  </button>

                  {activeSubCategory && (
                    <>
                      <ChevronRight className="h-3.5 w-3.5 text-dy-muted/50" />
                      <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            getCategoryColorStyle(activeSubCategory.color).dot
                          }`}
                        />
                        <span>{activeSubCategory.name}</span>
                      </span>
                    </>
                  )}

                  {isViewingSubUncat && (
                    <>
                      <ChevronRight className="h-3.5 w-3.5 text-dy-muted/50" />
                      <span className="font-semibold text-white">未细分</span>
                    </>
                  )}

                  <span className="ml-1 font-mono text-[11px] text-dy-muted">
                    ({videos.length})
                  </span>

                  {/* 仅一级分类下显示「+ 二级分类」 */}
                  {!activeSubCategory && !isViewingSubUncat && (
                    <button
                      type="button"
                      onClick={() => openSidebarCreateSub(activeRootCategory)}
                      className="ml-1.5 inline-flex items-center gap-1 rounded-md border border-dashed border-white/15 px-2 py-0.5 text-[11px] text-dy-muted transition hover:border-dy-accent/60 hover:text-white"
                    >
                      <Plus className="h-3 w-3 text-dy-accent" />
                      新建二级分类
                    </button>
                  )}

                  {activeEditTarget && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCategoryManager(activeEditTarget.id, null)
                      }
                      className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-dy-text transition hover:bg-dy-accent hover:text-white"
                    >
                      <Pencil className="h-3 w-3" />
                      勾选视频
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-white">
                    {selectedCategoryId === UNCATEGORIZED_ID
                      ? "未分类"
                      : "全部作品"}
                  </span>
                  <span className="font-mono text-[11px] text-dy-muted">
                    显示 {videos.length} / 共 {totalVideoCount} 条
                    {isDemoMode ? "（示例）" : ""}
                  </span>
                  {batchMode && (
                    <span className="rounded-full bg-dy-accent/15 px-2 py-0.5 text-[11px] text-dy-accent">
                      点击卡片勾选视频
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* 来源筛选胶囊（含小黑盒作品时自动展现） + 手机端紧凑/宽松切换 + 排序选项 */}
            <div className="dpf-no-scrollbar flex max-w-full items-center gap-2 overflow-x-auto [scroll-snap-type:x_proximity]">
              <div
                role="radiogroup"
                aria-label="封面与布局密度"
                className="flex shrink-0 items-center gap-0.5 rounded-lg bg-white/[0.04] p-0.5 text-[11px] text-dy-muted md:hidden"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={layoutDensity === "compact"}
                  onClick={() => changeLayoutDensity("compact")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition ${
                    layoutDensity === "compact"
                      ? "bg-white/[0.14] font-medium text-white"
                      : "hover:text-white"
                  }`}
                >
                  <RectangleHorizontal className="h-3 w-3" />
                  <span>紧凑</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={layoutDensity === "spacious"}
                  onClick={() => changeLayoutDensity("spacious")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition ${
                    layoutDensity === "spacious"
                      ? "bg-white/[0.14] font-medium text-white"
                      : "hover:text-white"
                  }`}
                >
                  <RectangleVertical className="h-3 w-3" />
                  <span>宽松</span>
                </button>
              </div>
              {(hasHeyboxVideos || platformFilter !== "all") && (
                <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-white/[0.04] p-0.5 text-[11px] text-dy-muted">
                  {(
                    [
                      { id: "all", label: "全部", count: platformCounts.all },
                      { id: "douyin", label: "抖音", count: platformCounts.douyin },
                      { id: "heybox", label: "小黑盒", count: platformCounts.heybox },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onPlatformFilterChange(opt.id)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                        platformFilter === opt.id
                          ? opt.id === "heybox"
                            ? "bg-[#4A78D6]/30 font-medium text-[#D6E4FF] ring-1 ring-[#6E9BF2]/40"
                            : "bg-white/[0.13] font-medium text-white"
                          : "hover:text-white"
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className="font-mono text-[10px] opacity-70">
                        {opt.count}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-white/[0.04] p-0.5 text-[11px] text-dy-muted">
                {(
                  [
                    { id: "newest", label: "最新" },
                    { id: "oldest", label: "最早" },
                    { id: "views", label: "常看" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSortChange(opt.id)}
                    className={`rounded-md px-2.5 py-1 transition ${
                      sortMode === opt.id
                        ? "bg-white/[0.12] font-medium text-white"
                        : "hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onSortChange("shuffle")}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                    sortMode === "shuffle"
                      ? "bg-white/[0.12] font-medium text-white"
                      : "hover:text-white"
                  }`}
                  title="随机乱序"
                >
                  <Shuffle className="h-3 w-3" />
                  随机
                </button>
              </div>
            </div>
          </div>

          {/* 已有标签次级筛选行（有标签时才展示） */}
          {allTags.length > 0 && (
            <div className="dpf-no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/[0.04] px-5 py-1.5">
              <span className="shrink-0 text-[11px] text-dy-muted/75">标签</span>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] transition ${
                    selectedTag === tag
                      ? "bg-white font-medium text-[#12141E]"
                      : "bg-white/[0.04] text-dy-muted hover:bg-white/[0.08] hover:text-white"
                  }`}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          {/* 封面卡片网格 */}
          <main
            style={{ paddingBottom: "calc(80px + var(--dpf-sab, 0px))" }}
            className="flex-1 overflow-y-auto px-2.5 py-3 sm:px-5 sm:py-4"
          >
            {videos.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-dy-muted">
                <Sparkles className="h-8 w-8 opacity-35" />
                <p className="text-sm text-dy-text/90">
                  {activeCategoryLabel
                    ? `「${activeCategoryLabel}」里还没有视频`
                    : "没有找到匹配的作品"}
                </p>
                <div className="flex items-center gap-2">
                  {activeEditTarget && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCategoryManager(activeEditTarget.id, null)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-dy-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-dy-accent/90"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      往「{activeEditTarget.name}」添加视频
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onSearchChange("");
                      onSelectCategory(null);
                      onSelectTag(null);
                      onPlatformFilterChange("all");
                    }}
                    className="rounded-lg border border-white/10 bg-white/[0.05] px-3.5 py-1.5 text-xs text-dy-text hover:bg-white/[0.1]"
                  >
                    查看全部作品
                  </button>
                </div>
              </div>
            ) : (
              <div
                className={`grid ${
                  layoutDensity === "compact"
                    ? sidebarOpen
                      ? "grid-cols-2 gap-x-2.5 gap-y-3 sm:grid-cols-2 sm:gap-x-3 sm:gap-y-3.5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
                      : "grid-cols-2 gap-x-2.5 gap-y-3 sm:grid-cols-3 sm:gap-x-3 sm:gap-y-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                    : sidebarOpen
                    ? "grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-3 sm:gap-x-4 sm:gap-y-5 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
                    : "grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-3 sm:gap-x-4 sm:gap-y-5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                }`}
              >
                {videos.map((video, index) => {
                  const gradient =
                    PLACEHOLDER_GRADIENTS[index % PLACEHOLDER_GRADIENTS.length];
                  const cardBadges = videoBadgesMap.get(video.aweme_id) || [];
                  const firstBadge = cardBadges[0];
                  const firstBadgeStyle = firstBadge
                    ? getCategoryColorStyle(firstBadge.color)
                    : null;
                  const isMenuOpen = quickAssignMenu?.videoId === video.aweme_id;
                  const isBatchChecked =
                    batchMode && batchSelectedIds.has(video.aweme_id);

                  return (
                    <div
                      key={video.aweme_id}
                      onClick={() => {
                        if (batchMode) {
                          toggleBatchSelectVideo(video.aweme_id);
                        } else {
                          onSelectVideo(index);
                        }
                      }}
                      className={`group relative cursor-pointer select-none ${
                        isMenuOpen ? "z-30" : ""
                      }`}
                    >
                      {/* 封面卡片（紧凑模式：16:9 横屏/横截封面；宽松模式：3:4 竖截封面） */}
                      <div
                        className={`relative w-full overflow-hidden bg-dy-card transition duration-200 active:scale-[0.975] ${
                          layoutDensity === "compact"
                            ? "aspect-video rounded-lg"
                            : "aspect-[3/4] rounded-xl"
                        } ${
                          isBatchChecked
                            ? "ring-2 ring-dy-accent shadow-lg shadow-dy-accent/25"
                            : "ring-1 ring-white/[0.07] group-hover:scale-[1.02] group-hover:ring-white/25"
                        }`}
                      >
                        <CoverImage
                          video={video}
                          dataDir={dataDir}
                          gradient={gradient}
                          density={layoutDensity}
                        />

                        {/* 底部渐变遮罩 */}
                        <div
                          className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent ${
                            layoutDensity === "compact" ? "h-12" : "h-20"
                          }`}
                        />

                        {/* 左上角分类角标 */}
                        {firstBadge && firstBadgeStyle ? (
                          <span className="absolute left-2 top-2 inline-flex max-w-[74%] items-center gap-1 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white/95 backdrop-blur-sm">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${firstBadgeStyle.dot}`}
                            />
                            <span className="truncate">{firstBadge.label}</span>
                            {cardBadges.length > 1 && (
                              <span className="shrink-0 opacity-75">
                                +{cardBadges.length - 1}
                              </span>
                            )}
                          </span>
                        ) : (
                          video.badge && (
                            <span className="absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white/95 backdrop-blur-sm">
                              {video.badge}
                            </span>
                          )
                        )}

                        {/* 右上角：批量模式显示勾选框 / 普通模式显示快捷归组按钮 */}
                        {batchMode ? (
                          <div
                            className={`absolute right-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full transition ${
                              isBatchChecked
                                ? "bg-dy-accent text-white shadow"
                                : "border border-white/50 bg-black/55 text-transparent"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5 stroke-[3]" />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isMenuOpen) {
                                setQuickAssignMenu(null);
                                return;
                              }
                              const rect =
                                e.currentTarget.getBoundingClientRect();
                              const align = rect.right < 260 ? "left" : "right";
                              const openUp =
                                window.innerHeight - rect.bottom < 290 &&
                                rect.top > 260;
                              setQuickAssignMenu({
                                videoId: video.aweme_id,
                                align,
                                openUp,
                              });
                            }}
                            aria-label="归入分类或更多操作"
                            className={`absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md transition after:absolute after:-inset-2 after:content-[''] hover:border-dy-accent hover:bg-dy-accent active:scale-90 ${
                              isMenuOpen
                                ? "opacity-100 ring-2 ring-dy-accent/60"
                                : "opacity-80 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
                            }`}
                            title="归入分类 / 更多操作"
                          >
                            <FolderPlus className="h-3.5 w-3.5" />
                          </button>
                        )}

                        {/* 左下角轻量播放次数展示（已移除点赞功能） */}
                        {!batchMode && (
                          <span className="pointer-events-none absolute bottom-1.5 left-2 inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-white/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                            <Play className="h-2.5 w-2.5 fill-current opacity-85" />
                            <span>{video.view_count}</span>
                          </span>
                        )}

                        {/* 右下角低调来源微标（仅在混排「全部」且库内含小黑盒作品时出现） */}
                        {!batchMode &&
                          hasHeyboxVideos &&
                          platformFilter === "all" && (
                            <span
                              className={`pointer-events-none absolute bottom-2 right-2 rounded px-1.5 py-0.5 text-[9.5px] font-medium leading-none backdrop-blur-sm ${
                                getVideoPlatform(video) === "heybox"
                                  ? "bg-[#243B6B]/85 text-[#CFE0FF] ring-1 ring-[#6E9BF2]/35"
                                  : "bg-black/60 text-white/80 ring-1 ring-white/15"
                              }`}
                            >
                              {getVideoPlatform(video) === "heybox" ? "盒" : "抖"}
                            </span>
                          )}

                        {/* 悬停播放图标（仅普通模式） */}
                        {!batchMode && (
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15 opacity-0 transition group-hover:opacity-100">
                            <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md">
                              <Play className="ml-0.5 h-5 w-5 fill-current" />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 快捷归组浮层菜单（支持一级 + 缩进二级分类） */}
                      {isMenuOpen && quickAssignMenu && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`dpf-pop-in absolute z-40 w-56 rounded-xl border border-white/[0.12] bg-[#161826]/95 p-2 shadow-2xl backdrop-blur-xl ${
                            quickAssignMenu.align === "left"
                              ? "left-0"
                              : "right-0"
                          } ${quickAssignMenu.openUp ? "bottom-12" : "top-10"}`}
                        >
                          <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-dy-muted">
                            <span>归入分类</span>
                            <span className="opacity-70">最多两级</span>
                          </div>
                          {rootCategories.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setQuickAssignMenu(null);
                                openSidebarCreateRoot();
                              }}
                              className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-dy-accent/50 bg-dy-accent/10 px-2.5 py-2 text-xs text-dy-accent hover:bg-dy-accent hover:text-white"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              去新建第一个分类
                            </button>
                          ) : (
                            <div className="mt-1 max-h-60 space-y-0.5 overflow-y-auto pr-0.5">
                              {rootCategories.map((root) => {
                                const rootIncluded =
                                  effectiveVideoSetMap
                                    .get(root.id)
                                    ?.has(video.aweme_id) ?? false;
                                const rootStyle = getCategoryColorStyle(
                                  root.color
                                );
                                const children = getChildCategories(
                                  categories,
                                  root.id
                                );
                                return (
                                  <div key={root.id} className="space-y-0.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onToggleVideoInCategory(
                                          video.aweme_id,
                                          root.id
                                        )
                                      }
                                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                                        rootIncluded
                                          ? "bg-white/[0.1] font-medium text-white"
                                          : "text-dy-muted hover:bg-white/[0.06] hover:text-white"
                                      }`}
                                    >
                                      <span className="flex min-w-0 items-center gap-2">
                                        <span
                                          className={`h-2 w-2 shrink-0 rounded-full ${rootStyle.dot}`}
                                        />
                                        <span className="truncate">
                                          {root.name}
                                        </span>
                                      </span>
                                      {rootIncluded && (
                                        <Check className="h-3.5 w-3.5 shrink-0 text-dy-accent" />
                                      )}
                                    </button>

                                    {children.length > 0 && (
                                      <div className="ml-3 space-y-0.5 border-l border-white/[0.08] pl-2">
                                        {children.map((sub) => {
                                          const subIncluded =
                                            sub.video_ids.includes(
                                              video.aweme_id
                                            );
                                          const subStyle =
                                            getCategoryColorStyle(sub.color);
                                          return (
                                            <button
                                              key={sub.id}
                                              type="button"
                                              onClick={() =>
                                                onToggleVideoInCategory(
                                                  video.aweme_id,
                                                  sub.id
                                                )
                                              }
                                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition ${
                                                subIncluded
                                                  ? "bg-white/[0.09] text-white"
                                                  : "text-dy-muted hover:bg-white/[0.05] hover:text-white"
                                              }`}
                                            >
                                              <span className="flex min-w-0 items-center gap-1.5">
                                                <span
                                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${subStyle.dot}`}
                                                />
                                                <span className="truncate">
                                                  {sub.name}
                                                </span>
                                              </span>
                                              {subIncluded && (
                                                <Check className="h-3 w-3 shrink-0 text-dy-accent" />
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          <div className="mt-1.5 space-y-0.5 border-t border-white/[0.07] pt-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setQuickAssignMenu(null);
                                onOpenCategoryManager(null, null);
                              }}
                              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-dy-muted hover:bg-white/[0.06] hover:text-white"
                            >
                              <Folder className="h-3 w-3 text-dy-accent" />
                              打开分类管理...
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setQuickAssignMenu(null);
                                onRequestDeleteVideos([video.aweme_id]);
                              }}
                              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-200"
                            >
                              <Trash2 className="h-3 w-3" />
                              从本地库删除
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 卡片下方单行标题 */}
                      <p
                        className={`line-clamp-1 text-dy-text/90 transition group-hover:text-white ${
                          layoutDensity === "compact"
                            ? "mt-1.5 text-[11.5px] leading-snug"
                            : "mt-2 text-xs"
                        }`}
                        title={video.title}
                      >
                        {video.title}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </main>

          {/* 画廊底部悬浮「批量归类」操作条 */}
          {batchMode && (
            <div
              style={{ bottom: "calc(16px + var(--dpf-sab, 0px))" }}
              className="pointer-events-none absolute inset-x-0 z-30 flex justify-center px-3 sm:px-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="dpf-pop-in pointer-events-auto relative flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-white/[0.12] bg-[#181B28]/95 px-3 py-2 text-xs text-white shadow-2xl backdrop-blur-xl sm:gap-2 sm:px-4 sm:py-2.5"
              >
                <span className="font-medium">
                  已选{" "}
                  <span className="font-mono text-dy-accent">
                    {batchSelectedIds.size}
                  </span>{" "}
                  项
                </span>

                <span className="h-4 w-px bg-white/10" />

                <button
                  type="button"
                  onClick={() =>
                    setBatchSelectedIds(new Set(videos.map((v) => v.aweme_id)))
                  }
                  className="rounded-lg px-2.5 py-1 text-[11px] text-dy-text hover:bg-white/[0.08]"
                >
                  全选当前 ({videos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBatchSelectedIds(new Set())}
                  disabled={batchSelectedIds.size === 0}
                  className="rounded-lg px-2.5 py-1 text-[11px] text-dy-muted hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
                >
                  清空
                </button>

                <div className="relative">
                  <button
                    type="button"
                    disabled={batchSelectedIds.size === 0}
                    onClick={() => setBatchTargetMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-dy-accent px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-dy-accent/90 disabled:opacity-40"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    归入分类
                    <ChevronDown className="h-3 w-3" />
                  </button>

                  {batchTargetMenuOpen && (
                    <div className="dpf-pop-in absolute bottom-11 left-0 z-40 w-56 rounded-xl border border-white/[0.12] bg-[#161826]/95 p-2 shadow-2xl backdrop-blur-xl">
                      <div className="px-2 py-1 text-[10px] font-medium text-dy-muted">
                        选择目标分类（最多两级）
                      </div>
                      {rootCategories.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setBatchTargetMenuOpen(false);
                            openSidebarCreateRoot();
                          }}
                          className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg bg-dy-accent/15 px-2.5 py-2 text-xs text-dy-accent hover:bg-dy-accent hover:text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          先新建分类
                        </button>
                      ) : (
                        <div className="mt-1 max-h-60 space-y-0.5 overflow-y-auto">
                          {rootCategories.map((root) => {
                            const rootStyle = getCategoryColorStyle(root.color);
                            const children = getChildCategories(
                              categories,
                              root.id
                            );
                            return (
                              <div key={root.id} className="space-y-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onAddVideosToCategory(
                                      Array.from(batchSelectedIds),
                                      root.id
                                    );
                                    setBatchTargetMenuOpen(false);
                                    setBatchSelectedIds(new Set());
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-dy-text hover:bg-white/[0.08] hover:text-white"
                                >
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${rootStyle.dot}`}
                                  />
                                  <span className="truncate font-medium">
                                    {root.name}
                                  </span>
                                </button>
                                {children.length > 0 && (
                                  <div className="ml-3 space-y-0.5 border-l border-white/[0.08] pl-2">
                                    {children.map((sub) => {
                                      const subStyle = getCategoryColorStyle(
                                        sub.color
                                      );
                                      return (
                                        <button
                                          key={sub.id}
                                          type="button"
                                          onClick={() => {
                                            onAddVideosToCategory(
                                              Array.from(batchSelectedIds),
                                              sub.id
                                            );
                                            setBatchTargetMenuOpen(false);
                                            setBatchSelectedIds(new Set());
                                          }}
                                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11px] text-dy-muted hover:bg-white/[0.08] hover:text-white"
                                        >
                                          <span
                                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${subStyle.dot}`}
                                          />
                                          <span className="truncate">
                                            {sub.name}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {activeEditTarget && (
                  <button
                    type="button"
                    disabled={batchSelectedIds.size === 0}
                    onClick={() => {
                      onRemoveVideosFromCategory(
                        Array.from(batchSelectedIds),
                        activeEditTarget.id
                      );
                      setBatchSelectedIds(new Set());
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-[11px] text-dy-text hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-40"
                  >
                    <FolderMinus className="h-3.5 w-3.5" />
                    移出「{activeEditTarget.name}」
                  </button>
                )}

                <button
                  type="button"
                  disabled={batchSelectedIds.size === 0}
                  onClick={() => {
                    setBatchTargetMenuOpen(false);
                    onRequestDeleteVideos(Array.from(batchSelectedIds));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-600/90 px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-rose-500 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除所选 ({batchSelectedIds.size})
                </button>

                <button
                  type="button"
                  onClick={toggleBatchMode}
                  className="rounded-lg px-2.5 py-1.5 text-[11px] text-dy-muted hover:bg-white/[0.08] hover:text-white"
                >
                  完成
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
