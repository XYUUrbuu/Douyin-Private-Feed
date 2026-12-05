import React, { useEffect, useState } from "react";
import {
  Download,
  Film,
  Heart,
  Loader2,
  LogIn,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
} from "lucide-react";
import { resolveCoverSrc } from "../lib/tauriBridge";
import { SortMode, VideoItem } from "../types/video";

interface GalleryViewProps {
  videos: VideoItem[];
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
  onSelectTag: (tag: string | null) => void;
  onToggleOnlyFavorites: () => void;
  onSortChange: (mode: SortMode) => void;
  onSelectVideo: (index: number) => void;
  onToggleFavorite: (awemeId: string, e: React.MouseEvent) => void;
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
  onSelectTag,
  onToggleOnlyFavorites,
  onSortChange,
  onSelectVideo,
  onToggleFavorite,
  onOpenImport,
  onOpenLogin,
  onStartFeed,
  onCacheMissingCovers,
}) => {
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
                共 {videos.length} 条{isDemoMode ? "（当前为示例预览）" : ""}
              </p>
            </div>
          </div>

          <button
            onClick={onStartFeed}
            disabled={videos.length === 0}
            className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-dy-accent px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-dy-accent/90 disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            进入上下刷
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
        <div className="flex flex-1 items-center justify-end gap-2.5">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dy-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索你的作品标题或标签..."
              className="w-full rounded-full border border-dy-border bg-dy-surface py-1.5 pl-9 pr-4 text-xs text-dy-text placeholder:text-dy-muted focus:border-dy-accent/70 focus:outline-none"
            />
          </div>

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

      {/* 筛选与排序条 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-dy-border/50 px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => onSelectTag(null)}
            className={`rounded-full px-3 py-1 text-xs transition ${
              selectedTag === null
                ? "bg-dy-text font-medium text-dy-bg"
                : "bg-dy-surface text-dy-muted hover:text-dy-text"
            }`}
          >
            全部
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

          {allTags.map((tag) => (
            <button
              key={tag}
              onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
              className={`rounded-full px-3 py-1 text-xs transition ${
                selectedTag === tag
                  ? "bg-dy-text font-medium text-dy-bg"
                  : "bg-dy-surface text-dy-muted hover:text-dy-text"
              }`}
            >
              #{tag}
            </button>
          ))}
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

      {/* 深色多列竖版卡片网格（对标抖音网页版画廊） */}
      <main className="flex-1 overflow-y-auto px-5 py-4">
        {videos.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-dy-muted">
            <Sparkles className="h-8 w-8 opacity-40" />
            <p className="text-sm">没有找到匹配的作品</p>
            <button
              onClick={() => {
                onSearchChange("");
                onSelectTag(null);
              }}
              className="rounded-lg bg-dy-surface px-3 py-1.5 text-xs text-dy-text hover:bg-dy-card"
            >
              重置筛选条件
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-3.5 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {videos.map((video, index) => {
              const gradient =
                PLACEHOLDER_GRADIENTS[index % PLACEHOLDER_GRADIENTS.length];

              return (
                <div
                  key={video.aweme_id}
                  onClick={() => onSelectVideo(index)}
                  className="group cursor-pointer select-none"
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

                    {/* 左上角自定义角标 */}
                    {video.badge && (
                      <span className="absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-sm">
                        {video.badge}
                      </span>
                    )}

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
