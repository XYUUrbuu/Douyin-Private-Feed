import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Download,
  Film,
  Folder,
  FolderPlus,
  Heart,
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
  SortMode,
  UNCATEGORIZED_ID,
  VideoItem,
} from "../types/video";

interface GalleryViewProps {
  videos: VideoItem[];
  totalVideoCount: number;
  uncategorizedCount: number;
  categories: CategoryItem[];
  selectedCategoryId: string | null;
  allTags: string[];
  dataDir?: string | null;
  searchQuery: string;
  selectedTag: string | null;
  onlyFavorites: boolean;
  sortMode: SortMode;
  isDemoMode: boolean;
  missingCoverCount: number;
  coverSyncProgress: { completed: number; total: number } | null;
  onSearchChange: (q: string) => void;
  onSelectCategory: (categoryId: string | null) => void;
  onSelectTag: (tag: string | null) => void;
  onToggleOnlyFavorites: () => void;
  onSortChange: (mode: SortMode) => void;
  onSelectVideo: (index: number) => void;
  onToggleFavorite: (awemeId: string, e: React.MouseEvent) => void;
  onToggleVideoInCategory: (awemeId: string, categoryId: string) => void;
  onOpenCategoryManager: (categoryId?: string | null) => void;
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
  totalVideoCount,
  uncategorizedCount,
  categories,
  selectedCategoryId,
  allTags,
  dataDir,
  searchQuery,
  selectedTag,
  onlyFavorites,
  sortMode,
  isDemoMode,
  missingCoverCount,
  coverSyncProgress,
  onSearchChange,
  onSelectCategory,
  onSelectTag,
  onToggleOnlyFavorites,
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
  // 卡片右上角快捷归组菜单当前打开的 aweme_id
  const [quickAssignVideoId, setQuickAssignVideoId] = useState<string | null>(
    null
  );

  // 点击空白处关闭快捷归组浮层
  useEffect(() => {
    if (!quickAssignVideoId) return;
    const close = () => setQuickAssignVideoId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [quickAssignVideoId]);

  // 预计算每条视频所属分类，O(1) 渲染角标
  const videoCategoriesMap = useMemo(() => {
    const map = new Map<string, CategoryItem[]>();
    for (const cat of categories) {
      for (const vid of cat.video_ids) {
        const list = map.get(vid);
        if (list) list.push(cat);
        else map.set(vid, [cat]);
      }
    }
    return map;
  }, [categories]);

  const activeCategory = useMemo(
    () =>
      selectedCategoryId && selectedCategoryId !== UNCATEGORIZED_ID
        ? categories.find((c) => c.id === selectedCategoryId) || null
        : null,
    [categories, selectedCategoryId]
  );

  return (
    <div className="flex h-full flex-col bg-dy-bg">
      {/* 顶部工具栏 */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-dy-border/80 bg-dy-bg/95 px-5 py-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-dy-accent text-white shadow-sm">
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
            className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-dy-accent px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-dy-accent/90 disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {activeCategory ? `刷「${activeCategory.name}」` : "进入上下刷"}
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
                className="inline-flex items-center gap-1.5 rounded-full border border-dy-border bg-dy-surface px-3 py-1 text-[11px] text-dy-muted transition hover:border-dy-accent/50 hover:text-dy-text"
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
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dy-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索你的作品标题、标签或备注..."
              className="w-full rounded-full border border-dy-border bg-dy-surface py-1.5 pl-9 pr-4 text-xs text-dy-text placeholder:text-dy-muted focus:border-dy-accent/70 focus:outline-none"
            />
          </div>

          <button
            onClick={() => onOpenCategoryManager(activeCategory?.id || null)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-dy-border bg-dy-surface px-3 py-1.5 text-xs text-dy-text transition hover:border-dy-accent/60 hover:bg-dy-card"
            title="新建分组并可视化编辑每个分组包含哪些视频"
          >
            <Folder className="h-3.5 w-3.5 text-dy-accent" />
            管理分组
          </button>

          <button
            onClick={onOpenLogin}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-dy-border bg-dy-surface px-3 py-1.5 text-xs text-dy-text transition hover:border-dy-muted/60 hover:bg-dy-card"
            title="在内置 WebView2 中登录抖音以获取私密作品播放权限"
          >
            <LogIn className="h-3.5 w-3.5 text-dy-accent" />
            登录抖音
          </button>

          <button
            onClick={onOpenImport}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-dy-border bg-dy-surface px-3 py-1.5 text-xs text-dy-text transition hover:border-dy-accent/60 hover:bg-dy-card"
          >
            <RefreshCw className="h-3.5 w-3.5 text-dy-accent" />
            同步 / 导入
          </button>
        </div>
      </header>

      {/* 分类分组导航条 + 排序条 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-dy-border/50 px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => {
              onSelectCategory(null);
              onSelectTag(null);
            }}
            className={`rounded-full px-3 py-1 text-xs transition ${
              selectedCategoryId === null && selectedTag === null
                ? "bg-dy-text font-medium text-dy-bg"
                : "bg-dy-surface text-dy-muted hover:text-dy-text"
            }`}
          >
            全部 ({totalVideoCount})
          </button>

          <button
            onClick={onToggleOnlyFavorites}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs transition ${
              onlyFavorites
                ? "bg-dy-accent/20 font-medium text-dy-accent ring-1 ring-dy-accent/50"
                : "bg-dy-surface text-dy-muted hover:text-dy-text"
            }`}
          >
            <Heart className={`h-3 w-3 ${onlyFavorites ? "fill-current" : ""}`} />
            仅看收藏
          </button>

          {/* 用户自定义分类胶囊 */}
          {categories.map((cat) => {
            const isSelected = selectedCategoryId === cat.id;
            const style = getCategoryColorStyle(cat.color);
            return (
              <button
                key={cat.id}
                onClick={() =>
                  onSelectCategory(isSelected ? null : cat.id)
                }
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs transition ${
                  isSelected
                    ? `${style.pillActive} font-medium`
                    : "bg-dy-surface text-dy-muted hover:bg-dy-card hover:text-dy-text"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                <span>{cat.name}</span>
                <span className="font-mono text-[10px] opacity-75">
                  {cat.video_ids.length}
                </span>
              </button>
            );
          })}

          {categories.length > 0 && (
            <button
              onClick={() =>
                onSelectCategory(
                  selectedCategoryId === UNCATEGORIZED_ID
                    ? null
                    : UNCATEGORIZED_ID
                )
              }
              className={`rounded-full px-3 py-1 text-xs transition ${
                selectedCategoryId === UNCATEGORIZED_ID
                  ? "bg-white/20 font-medium text-white ring-1 ring-white/30"
                  : "bg-dy-surface text-dy-muted hover:text-dy-text"
              }`}
            >
              未分类 ({uncategorizedCount})
            </button>
          )}

          {/* 当选中某个分组时，直接给出「编辑该分组视频」快捷入口 */}
          {activeCategory ? (
            <button
              onClick={() => onOpenCategoryManager(activeCategory.id)}
              className="inline-flex items-center gap-1 rounded-full border border-dy-accent/50 bg-dy-accent/10 px-2.5 py-1 text-[11px] font-medium text-dy-accent transition hover:bg-dy-accent hover:text-white"
            >
              <Pencil className="h-3 w-3" />
              编辑「{activeCategory.name}」内视频
            </button>
          ) : (
            <button
              onClick={() => onOpenCategoryManager(null)}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-dy-border px-2.5 py-1 text-[11px] text-dy-muted transition hover:border-dy-accent/60 hover:text-dy-text"
            >
              <Plus className="h-3 w-3" />
              新建分类
            </button>
          )}
        </div>

        {/* 排序选项 */}
        <div className="flex items-center gap-1 text-xs text-dy-muted">
          {(
            [
              { id: "newest", label: "最新" },
              { id: "oldest", label: "最早" },
              { id: "views", label: "常看" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              onClick={() => onSortChange(opt.id)}
              className={`rounded-md px-2.5 py-1 transition ${
                sortMode === opt.id
                  ? "bg-dy-card font-medium text-dy-text"
                  : "hover:text-dy-text"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <button
            onClick={() => onSortChange("shuffle")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
              sortMode === "shuffle"
                ? "bg-dy-card font-medium text-dy-text"
                : "hover:text-dy-text"
            }`}
            title="随机乱序"
          >
            <Shuffle className="h-3 w-3" />
            随机
          </button>
        </div>
      </div>

      {/* 已有标签次级筛选行（有标签时才展示，保持界面清爽） */}
      {allTags.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-dy-border/30 bg-dy-bg/60 px-5 py-1.5">
          <span className="text-[11px] text-dy-muted/80">标签：</span>
          {allTags.map((tag) => (
            <button
              key={tag}
              onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
              className={`rounded-full px-2.5 py-0.5 text-[11px] transition ${
                selectedTag === tag
                  ? "bg-dy-text font-medium text-dy-bg"
                  : "bg-dy-surface/80 text-dy-muted hover:text-dy-text"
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
            <Sparkles className="h-8 w-8 opacity-40" />
            <p className="text-sm">
              {activeCategory
                ? `分类「${activeCategory.name}」里还没有视频`
                : "没有找到匹配的作品"}
            </p>
            <div className="flex items-center gap-2">
              {activeCategory && (
                <button
                  onClick={() => onOpenCategoryManager(activeCategory.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-dy-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-dy-accent/90"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  往「{activeCategory.name}」添加视频
                </button>
              )}
              <button
                onClick={() => {
                  onSearchChange("");
                  onSelectCategory(null);
                  onSelectTag(null);
                }}
                className="rounded-lg bg-dy-surface px-3 py-1.5 text-xs text-dy-text hover:bg-dy-card"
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
              const cardCats = videoCategoriesMap.get(video.aweme_id) || [];
              const firstCat = cardCats[0];
              const isMenuOpen = quickAssignVideoId === video.aweme_id;

              return (
                <div
                  key={video.aweme_id}
                  onClick={() => onSelectVideo(index)}
                  className="group relative cursor-pointer select-none"
                >
                  {/* 3:4 竖版圆角封面卡片 */}
                  <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-dy-card ring-1 ring-white/5 transition duration-200 group-hover:scale-[1.02] group-hover:ring-dy-accent/60">
                    <CoverImage
                      video={video}
                      dataDir={dataDir}
                      gradient={gradient}
                    />

                    {/* 底部渐变遮罩，保证左下角文字清晰 */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />

                    {/* 左上角分类角标（优先显示所属分组） */}
                    {firstCat ? (
                      <span className="absolute left-2 top-2 inline-flex max-w-[70%] items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white/95 backdrop-blur-sm">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            getCategoryColorStyle(firstCat.color).dot
                          }`}
                        />
                        <span className="truncate">{firstCat.name}</span>
                        {cardCats.length > 1 && (
                          <span className="shrink-0 opacity-75">
                            +{cardCats.length - 1}
                          </span>
                        )}
                      </span>
                    ) : (
                      video.badge && (
                        <span className="absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-sm">
                          {video.badge}
                        </span>
                      )
                    )}

                    {/* 右上角快捷归组按钮 */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setQuickAssignVideoId(
                          isMenuOpen ? null : video.aweme_id
                        );
                      }}
                      className={`absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition hover:bg-dy-accent ${
                        isMenuOpen
                          ? "opacity-100 ring-1 ring-white/40"
                          : "opacity-0 group-hover:opacity-100"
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
                      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
                        <Play className="ml-0.5 h-5 w-5 fill-current" />
                      </div>
                    </div>
                  </div>

                  {/* 快捷归组浮层菜单 */}
                  {isMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-1 top-10 z-30 w-44 rounded-xl border border-dy-border bg-dy-surface/95 p-1.5 shadow-2xl backdrop-blur-md"
                    >
                      <div className="px-2 py-1 text-[10px] font-medium text-dy-muted">
                        选择所属分类
                      </div>
                      {categories.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAssignVideoId(null);
                            onOpenCategoryManager(null);
                          }}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-dy-accent hover:bg-dy-card"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          去新建第一个分类
                        </button>
                      ) : (
                        <div className="max-h-44 space-y-0.5 overflow-y-auto">
                          {categories.map((cat) => {
                            const included = cat.video_ids.includes(
                              video.aweme_id
                            );
                            const style = getCategoryColorStyle(cat.color);
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() =>
                                  onToggleVideoInCategory(
                                    video.aweme_id,
                                    cat.id
                                  )
                                }
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                                  included
                                    ? "bg-dy-card text-white"
                                    : "text-dy-muted hover:bg-dy-card/60 hover:text-dy-text"
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`}
                                  />
                                  <span className="truncate">{cat.name}</span>
                                </span>
                                {included && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-dy-accent" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="mt-1 border-t border-dy-border/60 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAssignVideoId(null);
                            onOpenCategoryManager(null);
                          }}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-dy-muted hover:bg-dy-card hover:text-dy-text"
                        >
                          <Folder className="h-3 w-3" />
                          打开分组管理...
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
