import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  CornerDownRight,
  Download,
  Film,
  Folder,
  FolderPlus,
  Heart,
  Layers,
  Loader2,
  LogIn,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
} from "lucide-react";
import { resolveCoverSrc } from "../lib/tauriBridge";
import {
  CategoryItem,
  getCategoryColorStyle,
  getCategoryDisplayName,
  getChildCategories,
  getDirectOnlyCategoryVideoSet,
  getEffectiveCategoryVideoSet,
  getRootCategories,
  getVideoCategoryBadges,
  makeSubUncategorizedId,
  parseSubUncategorizedParentId,
  SortMode,
  UNCATEGORIZED_ID,
  VideoItem,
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
  sortMode: SortMode;
  isDemoMode: boolean;
  missingCoverCount: number;
  coverSyncProgress: { completed: number; total: number } | null;
  onSearchChange: (q: string) => void;
  onSelectCategory: (categoryId: string | null) => void;
  onSelectTag: (tag: string | null) => void;
  onSortChange: (mode: SortMode) => void;
  onSelectVideo: (index: number) => void;
  onToggleFavorite: (awemeId: string, e: React.MouseEvent) => void;
  onToggleVideoInCategory: (awemeId: string, categoryId: string) => void;
  onOpenCategoryManager: (
    categoryId?: string | null,
    createSubUnderParentId?: string | null
  ) => void;
  onOpenImport: () => void;
  onOpenLogin: () => void;
  onStartFeed: () => void;
  onCacheMissingCovers: () => void;
}

const PLACEHOLDER_GRADIENTS = [
  "from-rose-950/80 via-slate-900 to-indigo-950/90",
  "from-indigo-950/80 via-slate-900 to-purple-950/90",
  "from-emerald-950/80 via-slate-900 to-teal-950/90",
  "from-amber-950/80 via-slate-900 to-rose-950/90",
  "from-sky-950/80 via-slate-900 to-blue-950/90",
  "from-fuchsia-950/80 via-slate-900 to-slate-950/90",
];

const CoverImage: React.FC<{
  video: VideoItem;
  dataDir?: string | null;
  gradient: string;
}> = ({ video, dataDir, gradient }) => {
  const localOrRemoteSrc = resolveCoverSrc(video, dataDir);
  const [src, setSrc] = useState<string | undefined>(localOrRemoteSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSrc(localOrRemoteSrc);
    setFailed(false);
  }, [localOrRemoteSrc]);

  if (!src || failed) {
    return (
      <div
        className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br ${gradient} p-4 text-center`}
      >
        <Film className="mb-2 h-8 w-8 text-white/25 transition group-hover:scale-110 group-hover:text-white/50" />
        <span className="font-mono text-[10px] text-white/35">
          ID: {video.aweme_id.slice(-6)}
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
      onError={() => {
        if (video.cover_local && video.cover_url && src !== video.cover_url) {
          setSrc(video.cover_url);
        } else {
          setFailed(true);
        }
      }}
      className="h-full w-full object-cover"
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
  sortMode,
  isDemoMode,
  missingCoverCount,
  coverSyncProgress,
  onSearchChange,
  onSelectCategory,
  onSelectTag,
  onSortChange,
  onSelectVideo,
  onToggleFavorite,
  onToggleVideoInCategory,
  onOpenCategoryManager,
  onOpenImport,
  onOpenLogin,
  onStartFeed,
  onCacheMissingCovers,
}) => {
  // 卡片右上角快捷归组菜单当前打开的 aweme_id 及其防裁切弹出方向
  const [quickAssignMenu, setQuickAssignMenu] = useState<{
    videoId: string;
    align: "left" | "right";
    openUp: boolean;
  } | null>(null);

  // 点击空白处或按 Esc 关闭快捷归组浮层
  useEffect(() => {
    if (!quickAssignMenu) return;
    const close = () => setQuickAssignMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setQuickAssignMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [quickAssignMenu]);

  const validVideoIdSet = useMemo(
    () => new Set(allVideos.map((v) => v.aweme_id)),
    [allVideos]
  );

  const rootCategories = useMemo(
    () => getRootCategories(categories),
    [categories]
  );

  // 预计算每个一级分类下的子分类数量
  const childCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const cat of categories) {
      if (cat.parent_id) {
        map.set(cat.parent_id, (map.get(cat.parent_id) ?? 0) + 1);
      }
    }
    return map;
  }, [categories]);

  // 预计算每个分类的有效视频集合（一级分类包含其所有二级子分类的视频并集）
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

  // 预计算每条视频用于角标展示的去重路径（若同时属于父与子，合并为 `父 / 子`）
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

  // 当前选中的一级分类（无论是直接选中一级分类、其二级子分类、还是其下的「未细分」）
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

  // 当前选中的具体二级子分类（若选中一级分类本身或未细分则为 null）
  const activeSubCategory = useMemo(() => {
    if (!selectedCategoryId || selectedCategoryId === UNCATEGORIZED_ID) {
      return null;
    }
    const found = categories.find((c) => c.id === selectedCategoryId);
    return found && found.parent_id ? found : null;
  }, [categories, selectedCategoryId]);

  // 当前一级分类下的所有二级子分类
  const activeSubCategories = useMemo(
    () =>
      activeRootCategory
        ? getChildCategories(categories, activeRootCategory.id)
        : [],
    [categories, activeRootCategory]
  );

  // 当前一级分类中尚未归入任何二级子分类的视频数量
  const activeRootDirectOnlyCount = useMemo(() => {
    if (!activeRootCategory || activeSubCategories.length === 0) return 0;
    return getDirectOnlyCategoryVideoSet(
      categories,
      activeRootCategory.id,
      validVideoIdSet
    ).size;
  }, [categories, activeRootCategory, activeSubCategories, validVideoIdSet]);

  // 当前用于编辑按钮的目标分类（优先二级子分类，其次一级分类）
  const activeEditTarget = activeSubCategory || activeRootCategory;

  const activeCategoryLabel = useMemo(() => {
    if (!selectedCategoryId) return null;
    return getCategoryDisplayName(categories, selectedCategoryId) || null;
  }, [categories, selectedCategoryId]);

  const activeRootStyle = activeRootCategory
    ? getCategoryColorStyle(activeRootCategory.color)
    : null;

  return (
    <div className="flex h-full flex-col bg-dy-bg">
      {/* 顶部工具栏 */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-dy-bg/95 px-5 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-dy-accent to-rose-600 text-white shadow-lg shadow-dy-accent/25">
              <Film className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-wide text-dy-text">
                私密作品库
              </h1>
              <p className="text-[11px] text-dy-muted">
                显示 {videos.length} / 共 {totalVideoCount} 条
                {isDemoMode ? "（示例预览）" : ""}
              </p>
            </div>
          </div>

          <button
            onClick={onStartFeed}
            disabled={videos.length === 0}
            className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-dy-accent to-rose-500 px-3.5 py-1.5 text-xs font-medium text-white shadow-md shadow-dy-accent/25 transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {activeCategoryLabel ? `刷「${activeCategoryLabel}」` : "进入上下刷"}
          </button>

          {coverSyncProgress ? (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-dy-accent/30 bg-dy-accent/10 px-3 py-1 text-[11px] text-dy-text">
              <Loader2 className="h-3 w-3 animate-spin text-dy-accent" />
              缓存封面 {coverSyncProgress.completed} / {coverSyncProgress.total}
            </div>
          ) : (
            missingCoverCount > 0 && (
              <button
                onClick={onCacheMissingCovers}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-[11px] text-dy-muted transition hover:border-dy-accent/50 hover:text-dy-text"
                title="将尚未缓存到本地的远程封面下载到 covers/ 目录，防止链接过期变灰"
              >
                <Download className="h-3 w-3 text-dy-accent" />
                补全本地封面 ({missingCoverCount})
              </button>
            )
          )}
        </div>

        {/* 右侧搜索与操作按钮 */}
        <div className="flex flex-1 items-center justify-end gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dy-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索你的作品标题、标签或备注..."
              className="w-full rounded-full border border-white/[0.08] bg-white/[0.04] py-1.5 pl-9 pr-4 text-xs text-dy-text placeholder:text-dy-muted/70 transition focus:border-dy-accent/60 focus:bg-white/[0.06] focus:outline-none"
            />
          </div>

          <button
            onClick={() =>
              onOpenCategoryManager(activeEditTarget?.id || null, null)
            }
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-dy-text transition hover:border-dy-accent/50 hover:bg-white/[0.08]"
            title="新建一级/二级分类并可视化编辑每个分类包含哪些视频"
          >
            <Layers className="h-3.5 w-3.5 text-dy-accent" />
            管理分类
          </button>

          <button
            onClick={onOpenLogin}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs text-dy-text transition hover:border-white/20 hover:bg-white/[0.08]"
            title="在内置 WebView2 中登录抖音以获取私密作品播放权限"
          >
            <LogIn className="h-3.5 w-3.5 text-dy-accent" />
            登录抖音
          </button>

          <button
            onClick={onOpenImport}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs text-dy-text transition hover:border-dy-accent/50 hover:bg-white/[0.08]"
          >
            <RefreshCw className="h-3.5 w-3.5 text-dy-accent" />
            同步 / 导入
          </button>
        </div>
      </header>

      {/* 一级分类导航坞 + 二级分类悬浮玻璃坞 */}
      <div className="shrink-0 border-b border-white/[0.06] bg-gradient-to-b from-[#1A1C2B]/90 to-[#161823]/95 px-5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* 一级分类单选胶囊轨道（预留纵向外发光与焦点轮廓余量，避免 overflow 裁切） */}
          <div className="dpf-no-scrollbar -mx-1 -my-1.5 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-1 py-2">
            <div
              role="radiogroup"
              aria-label="一级分类筛选"
              className="flex items-center gap-1.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={selectedCategoryId === null}
                onClick={() => {
                  onSelectCategory(null);
                  onSelectTag(null);
                }}
                className={`group inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.97] ${
                  selectedCategoryId === null
                    ? "bg-white text-[#12141E] ring-1 ring-white/40 shadow-[0_2px_14px_rgba(255,255,255,0.22)]"
                    : "bg-white/[0.035] text-dy-muted ring-1 ring-white/[0.08] hover:bg-white/[0.07] hover:text-dy-text hover:ring-white/[0.16]"
                }`}
              >
                <span>全部</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none ${
                    selectedCategoryId === null
                      ? "bg-black/10 text-[#12141E]/80"
                      : "bg-white/[0.06] text-dy-muted group-hover:text-dy-text"
                  }`}
                >
                  {totalVideoCount}
                </span>
              </button>

              {rootCategories.length > 0 && (
                <span className="mx-0.5 h-4 w-px shrink-0 bg-white/[0.08]" />
              )}

              {/* 一级分类胶囊（严格单选，统一 ring-1 避免选中/未选中宽度抖动） */}
              {rootCategories.map((cat) => {
                const isSelected = activeRootCategory?.id === cat.id;
                const style = getCategoryColorStyle(cat.color);
                const count = effectiveVideoSetMap.get(cat.id)?.size ?? 0;
                const subCount = childCountMap.get(cat.id) ?? 0;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => onSelectCategory(cat.id)}
                    className={`group inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.97] ${
                      isSelected
                        ? style.pillActive
                        : "bg-white/[0.035] text-dy-muted ring-1 ring-white/[0.08] hover:bg-white/[0.07] hover:text-white hover:ring-white/[0.16]"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-transform duration-200 ${style.dot} ${
                        isSelected
                          ? `scale-110 ${style.dotGlow}`
                          : "opacity-80 group-hover:opacity-100"
                      }`}
                    />
                    <span className="tracking-wide">{cat.name}</span>
                    {subCount > 0 && (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9px] leading-none ${
                          isSelected
                            ? "bg-white/15 text-white/90"
                            : "bg-white/[0.05] text-dy-muted/80"
                        }`}
                        title={`包含 ${subCount} 个二级分类`}
                      >
                        <Layers className="h-2.5 w-2.5" />
                        {subCount}
                      </span>
                    )}
                    <span
                      className={`font-mono text-[10px] leading-none ${
                        isSelected
                          ? "text-white/90"
                          : "text-dy-muted/75 group-hover:text-dy-text"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}

              {rootCategories.length > 0 && (
                <>
                  <span className="mx-0.5 h-4 w-px shrink-0 bg-white/[0.08]" />
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selectedCategoryId === UNCATEGORIZED_ID}
                    onClick={() => onSelectCategory(UNCATEGORIZED_ID)}
                    className={`group inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.97] ${
                      selectedCategoryId === UNCATEGORIZED_ID
                        ? "bg-white/15 text-white ring-1 ring-white/35 shadow-[0_0_16px_-4px_rgba(255,255,255,0.28)]"
                        : "bg-white/[0.025] text-dy-muted ring-1 ring-white/[0.07] hover:bg-white/[0.06] hover:text-dy-text hover:ring-white/[0.15]"
                    }`}
                  >
                    <span>未分类</span>
                    <span className="font-mono text-[10px] opacity-75">
                      {uncategorizedCount}
                    </span>
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => onOpenCategoryManager(null, null)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-white/15 bg-white/[0.02] px-3 py-1.5 text-[11px] font-medium text-dy-muted transition hover:border-dy-accent/60 hover:bg-dy-accent/10 hover:text-white active:scale-[0.97]"
            >
              <Plus className="h-3 w-3 text-dy-accent" />
              新建分类
            </button>
          </div>

          {/* 排序分段控制器 */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-white/[0.07] bg-white/[0.03] p-0.5 text-xs text-dy-muted">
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
                className={`rounded-lg px-2.5 py-1 text-[11px] transition ${
                  sortMode === opt.id
                    ? "bg-white/[0.12] font-medium text-white shadow-sm"
                    : "hover:text-dy-text"
                }`}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onSortChange("shuffle")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] transition ${
                sortMode === "shuffle"
                  ? "bg-white/[0.12] font-medium text-white shadow-sm"
                  : "hover:text-dy-text"
              }`}
              title="随机乱序"
            >
              <Shuffle className="h-3 w-3" />
              随机
            </button>
          </div>
        </div>

        {/* 二级分类悬浮玻璃坞（选中任意一级分类后顺滑展开，最多两级） */}
        {activeRootCategory && activeRootStyle && (
          <div
            key={activeRootCategory.id}
            style={{
              backgroundImage: `linear-gradient(105deg, ${activeRootStyle.hex}18 0%, rgba(25, 28, 43, 0.88) 38%, rgba(22, 24, 35, 0.92) 100%)`,
              borderColor: `${activeRootStyle.hex}33`,
            }}
            className="dpf-subbar-in mt-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2 shadow-[0_8px_28px_-12px_rgba(0,0,0,0.7)] backdrop-blur-md"
          >
            <div className="dpf-no-scrollbar -mx-1 -my-1.5 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-1 py-2">
              {/* 左侧父级锚点面包屑 */}
              <div className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-black/25 px-2.5 py-1 ring-1 ring-white/[0.07]">
                <span
                  className={`h-2 w-2 rounded-full ${activeRootStyle.dot} ${activeRootStyle.dotGlow}`}
                />
                <span className="max-w-[110px] truncate text-[11px] font-semibold text-white/95">
                  {activeRootCategory.name}
                </span>
                <ChevronRight className="h-3 w-3 text-white/35" />
                <span className="text-[10px] font-medium tracking-wider text-dy-muted">
                  二级
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label={`${activeRootCategory.name}二级分类筛选`}
                className="flex items-center gap-1.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedCategoryId === activeRootCategory.id}
                  onClick={() => onSelectCategory(activeRootCategory.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-all duration-150 active:scale-[0.97] ${
                    selectedCategoryId === activeRootCategory.id
                      ? "bg-white text-[#12141E] ring-1 ring-white/40 shadow-[0_2px_10px_rgba(255,255,255,0.2)]"
                      : "bg-black/25 text-dy-muted ring-1 ring-white/[0.08] hover:bg-white/[0.08] hover:text-white hover:ring-white/[0.16]"
                  }`}
                >
                  <span>全部</span>
                  <span
                    className={`font-mono text-[10px] ${
                      selectedCategoryId === activeRootCategory.id
                        ? "text-[#12141E]/75"
                        : "opacity-70"
                    }`}
                  >
                    {effectiveVideoSetMap.get(activeRootCategory.id)?.size ?? 0}
                  </span>
                </button>

                {activeSubCategories.map((sub) => {
                  const isSelected = selectedCategoryId === sub.id;
                  const style = getCategoryColorStyle(sub.color);
                  const count = effectiveVideoSetMap.get(sub.id)?.size ?? 0;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => onSelectCategory(sub.id)}
                      className={`group inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-all duration-150 active:scale-[0.97] ${
                        isSelected
                          ? style.subPillActive
                          : "bg-black/25 text-dy-muted ring-1 ring-white/[0.08] hover:bg-white/[0.08] hover:text-white hover:ring-white/[0.16]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full transition-transform ${style.dot} ${
                          isSelected
                            ? `scale-125 ${style.dotGlow}`
                            : "opacity-80 group-hover:opacity-100"
                        }`}
                      />
                      <span>{sub.name}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          isSelected ? "text-white/90" : "opacity-65"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}

                {activeSubCategories.length > 0 &&
                  (activeRootDirectOnlyCount > 0 ||
                    selectedCategoryId ===
                      makeSubUncategorizedId(activeRootCategory.id)) && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={
                        selectedCategoryId ===
                        makeSubUncategorizedId(activeRootCategory.id)
                      }
                      onClick={() =>
                        onSelectCategory(
                          makeSubUncategorizedId(activeRootCategory.id)
                        )
                      }
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-all duration-150 active:scale-[0.97] ${
                        selectedCategoryId ===
                        makeSubUncategorizedId(activeRootCategory.id)
                          ? "bg-white/15 text-white ring-1 ring-white/35"
                          : "bg-black/25 text-dy-muted ring-1 ring-white/[0.07] hover:text-white hover:ring-white/[0.15]"
                      }`}
                    >
                      <span>未细分</span>
                      <span className="font-mono text-[10px] opacity-75">
                        {activeRootDirectOnlyCount}
                      </span>
                    </button>
                  )}
              </div>

              <button
                type="button"
                onClick={() =>
                  onOpenCategoryManager(
                    activeRootCategory.id,
                    activeRootCategory.id
                  )
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-white/15 bg-black/20 px-2.5 py-1 text-[11px] font-medium text-dy-muted transition hover:border-dy-accent/60 hover:bg-dy-accent/15 hover:text-white active:scale-[0.97]"
                title={`在「${activeRootCategory.name}」下新建二级分类（最多两级）`}
              >
                <Plus className="h-3 w-3 text-dy-accent" />
                新建二级分类
              </button>
            </div>

            {activeEditTarget && (
              <button
                type="button"
                onClick={() => onOpenCategoryManager(activeEditTarget.id, null)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-[11px] font-medium text-white/90 transition hover:border-dy-accent/70 hover:bg-dy-accent hover:text-white active:scale-[0.97]"
              >
                <Pencil className="h-3 w-3" />
                <span>编辑「{activeEditTarget.name}」</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 已有标签次级筛选行（有标签时才展示，保持界面清爽） */}
      {allTags.length > 0 && (
        <div className="dpf-no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/[0.04] bg-dy-bg/70 px-5 py-1.5">
          <span className="shrink-0 text-[11px] text-dy-muted/75">标签</span>
          {allTags.map((tag) => (
            <button
              key={tag}
              onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] transition ${
                selectedTag === tag
                  ? "bg-white font-medium text-[#12141E]"
                  : "bg-white/[0.04] text-dy-muted hover:bg-white/[0.08] hover:text-dy-text"
              }`}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      {/* 深色多列竖版卡片网格（对标抖音网页版画廊） */}
      <main className="flex-1 overflow-y-auto px-5 py-4">
        {videos.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-dy-muted">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03]">
              <Sparkles className="h-6 w-6 text-dy-accent/70" />
            </div>
            <p className="text-sm text-dy-text/90">
              {activeCategoryLabel
                ? `分类「${activeCategoryLabel}」里还没有视频`
                : "没有找到匹配的作品"}
            </p>
            <div className="flex items-center gap-2">
              {activeEditTarget && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenCategoryManager(activeEditTarget.id, null)
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-dy-accent to-rose-500 px-4 py-2 text-xs font-medium text-white shadow-md shadow-dy-accent/25 transition hover:brightness-110"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  往「{activeEditTarget.name}」添加视频
                </button>
              )}
              <button
                onClick={() => {
                  onSearchChange("");
                  onSelectCategory(null);
                  onSelectTag(null);
                }}
                className="rounded-xl border border-white/[0.08] bg-white/[0.05] px-4 py-2 text-xs text-dy-text transition hover:bg-white/[0.1]"
              >
                查看全部作品
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-3.5 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {videos.map((video, index) => {
              const gradient =
                PLACEHOLDER_GRADIENTS[index % PLACEHOLDER_GRADIENTS.length];
              const cardBadges = videoBadgesMap.get(video.aweme_id) || [];
              const firstBadge = cardBadges[0];
              const firstBadgeStyle = firstBadge
                ? getCategoryColorStyle(firstBadge.color)
                : null;
              const isMenuOpen = quickAssignMenu?.videoId === video.aweme_id;

              return (
                <div
                  key={video.aweme_id}
                  onClick={() => onSelectVideo(index)}
                  className={`group relative cursor-pointer select-none ${
                    isMenuOpen ? "z-30" : ""
                  }`}
                >
                  {/* 3:4 竖版圆角封面卡片 */}
                  <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-dy-card ring-1 ring-white/[0.07] transition duration-200 group-hover:scale-[1.02] group-hover:ring-dy-accent/60">
                    <CoverImage
                      video={video}
                      dataDir={dataDir}
                      gradient={gradient}
                    />

                    {/* 底部渐变遮罩，保证左下角文字清晰 */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />

                    {/* 左上角毛玻璃分类角标（父/子自动合并为 `一级 / 二级`） */}
                    {firstBadge && firstBadgeStyle ? (
                      <span className="absolute left-2 top-2 inline-flex max-w-[76%] items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white/95 shadow-sm backdrop-blur-md">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${firstBadgeStyle.dot} ${firstBadgeStyle.dotGlow}`}
                        />
                        <span className="truncate">{firstBadge.label}</span>
                        {cardBadges.length > 1 && (
                          <span className="shrink-0 rounded-full bg-white/15 px-1 font-mono text-[9px] text-white/85">
                            +{cardBadges.length - 1}
                          </span>
                        )}
                      </span>
                    ) : (
                      video.badge && (
                        <span className="absolute left-2 top-2 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white/95 backdrop-blur-md">
                          {video.badge}
                        </span>
                      )
                    )}

                    {/* 右上角快捷归组按钮 */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isMenuOpen) {
                          setQuickAssignMenu(null);
                          return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        const align = rect.right < 248 ? "left" : "right";
                        const openUp =
                          window.innerHeight - rect.bottom < 290 &&
                          rect.top > 260;
                        setQuickAssignMenu({
                          videoId: video.aweme_id,
                          align,
                          openUp,
                        });
                      }}
                      className={`absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md transition hover:border-dy-accent hover:bg-dy-accent ${
                        isMenuOpen
                          ? "opacity-100 ring-2 ring-dy-accent/60"
                          : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      }`}
                      title="快捷归入 / 移出分类"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>

                    {/* 左下角收藏心形与观看计数 */}
                    <button
                      onClick={(e) => onToggleFavorite(video.aweme_id, e)}
                      className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-white/95 transition hover:bg-black/40"
                      title={video.is_favorite ? "取消收藏" : "加入收藏"}
                    >
                      <Heart
                        className={`h-3.5 w-3.5 ${
                          video.is_favorite
                            ? "fill-dy-accent text-dy-accent"
                            : "text-white/90"
                        }`}
                      />
                      <span>{video.view_count}</span>
                    </button>

                    {/* 悬停播放图标 */}
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15 opacity-0 transition group-hover:opacity-100">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md">
                        <Play className="ml-0.5 h-5 w-5 fill-current" />
                      </div>
                    </div>
                  </div>

                  {/* 快捷归组毛玻璃浮层菜单（支持一级 + 缩进二级分类，自动避开窗口边缘） */}
                  {isMenuOpen && quickAssignMenu && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`dpf-pop-in absolute z-40 w-56 rounded-2xl border border-white/[0.12] bg-[#161826]/95 p-2 shadow-[0_20px_50px_rgba(0,0,0,0.72)] backdrop-blur-xl ${
                        quickAssignMenu.align === "left" ? "left-0" : "right-0"
                      } ${quickAssignMenu.openUp ? "bottom-12" : "top-10"}`}
                    >
                      <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium tracking-wide text-dy-muted">
                        <span>归入分类</span>
                        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] text-dy-muted/80">
                          最多两级
                        </span>
                      </div>
                      {rootCategories.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAssignMenu(null);
                            onOpenCategoryManager(null, null);
                          }}
                          className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-dy-accent/50 bg-dy-accent/10 px-2.5 py-2 text-xs font-medium text-dy-accent transition hover:bg-dy-accent hover:text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          去新建第一个分类
                        </button>
                      ) : (
                        <div className="mt-1 max-h-60 space-y-1 overflow-y-auto pr-0.5">
                          {rootCategories.map((root) => {
                            const rootIncluded =
                              effectiveVideoSetMap
                                .get(root.id)
                                ?.has(video.aweme_id) ?? false;
                            const rootStyle = getCategoryColorStyle(root.color);
                            const children = getChildCategories(
                              categories,
                              root.id
                            );
                            return (
                              <div
                                key={root.id}
                                className="rounded-xl bg-white/[0.025] p-1"
                              >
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
                                      ? rootStyle.treeActive
                                      : "text-dy-muted hover:bg-white/[0.06] hover:text-white"
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <span
                                      className={`h-2 w-2 shrink-0 rounded-full ${rootStyle.dot} ${
                                        rootIncluded ? rootStyle.dotGlow : ""
                                      }`}
                                    />
                                    <span className="truncate font-medium">
                                      {root.name}
                                    </span>
                                  </span>
                                  {rootIncluded && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-white" />
                                  )}
                                </button>

                                {children.length > 0 && (
                                  <div className="ml-3 mt-1 space-y-0.5 border-l border-white/[0.08] pl-2">
                                    {children.map((sub) => {
                                      const subIncluded =
                                        sub.video_ids.includes(video.aweme_id);
                                      const subStyle = getCategoryColorStyle(
                                        sub.color
                                      );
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
                                              ? subStyle.treeActive
                                              : "text-dy-muted hover:bg-white/[0.05] hover:text-white"
                                          }`}
                                        >
                                          <span className="flex min-w-0 items-center gap-1.5">
                                            <CornerDownRight className="h-3 w-3 shrink-0 opacity-40" />
                                            <span
                                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${subStyle.dot} ${
                                                subIncluded
                                                  ? subStyle.dotGlow
                                                  : ""
                                              }`}
                                            />
                                            <span className="truncate">
                                              {sub.name}
                                            </span>
                                          </span>
                                          {subIncluded && (
                                            <Check className="h-3 w-3 shrink-0 text-white" />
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
                      <div className="mt-1.5 border-t border-white/[0.07] pt-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAssignMenu(null);
                            onOpenCategoryManager(null, null);
                          }}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] text-dy-muted transition hover:bg-white/[0.06] hover:text-white"
                        >
                          <Folder className="h-3 w-3 text-dy-accent" />
                          打开分类管理...
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 卡片下方单行标题 */}
                  <p
                    className="mt-2 line-clamp-1 text-xs text-dy-text/90 transition group-hover:text-white"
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
    </div>
  );
};
