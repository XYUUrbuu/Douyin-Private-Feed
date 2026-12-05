import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Folder,
  Heart,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Shuffle,
  Tag,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  hideFeedPlayer,
  isTauriRuntime,
  listenFeedPlayerEvent,
  mountFeedPlayer,
  reloadFeedPlayer,
  setFeedPlayerOptions,
  toggleFeedPlayerPlay,
  updateFeedPlayerBounds,
} from "../lib/tauriBridge";
import {
  CategoryItem,
  getCategoryColorStyle,
  getDouyinVideoUrl,
  VideoItem,
} from "../types/video";

interface FeedViewProps {
  videos: VideoItem[];
  categories: CategoryItem[];
  allTags: string[];
  currentIndex: number;
  isObstructed: boolean;
  onChangeIndex: (nextIndex: number) => void;
  onBackToGallery: () => void;
  onToggleFavorite: (awemeId: string) => void;
  onToggleVideoInCategory: (awemeId: string, categoryId: string) => void;
  onOpenCategoryManager: (categoryId?: string | null) => void;
  onUpdateVideo: (
    awemeId: string,
    patch: Partial<Pick<VideoItem, "tags" | "note" | "badge">>
  ) => void;
  onRecordView: (awemeId: string) => void;
  onOpenPlayerWindow: (video: VideoItem) => void;
  onNotify: (message: string, type?: "info" | "error") => void;
}

export const FeedView: React.FC<FeedViewProps> = ({
  videos,
  categories,
  allTags,
  currentIndex,
  isObstructed,
  onChangeIndex,
  onBackToGallery,
  onToggleFavorite,
  onToggleVideoInCategory,
  onOpenCategoryManager,
  onUpdateVideo,
  onRecordView,
  onOpenPlayerWindow,
  onNotify,
}) => {
  const [loopSingle, setLoopSingle] = useState(true);
  const [randomNext, setRandomNext] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [embedReady, setEmbedReady] = useState(false);
  const [embedError, setEmbedError] = useState<string | null>(null);

  // 快捷打标签与备注编辑
  const [newTagInput, setNewTagInput] = useState("");
  const [noteDraft, setNoteDraft] = useState("");

  const stageRef = useRef<HTMLDivElement | null>(null);
  const wheelLockRef = useRef<number>(0);
  const recordedIdRef = useRef<string | null>(null);
  const inTauri = isTauriRuntime();

  const currentVideo = videos[currentIndex];

  // 最新值 refs，供子 WebView 异步事件回调安全读取
  const stateRef = useRef({
    currentIndex,
    videosLength: videos.length,
    randomNext,
    loopSingle,
    muted,
    onChangeIndex,
    onBackToGallery,
  });
  stateRef.current = {
    currentIndex,
    videosLength: videos.length,
    randomNext,
    loopSingle,
    muted,
    onChangeIndex,
    onBackToGallery,
  };

  const goPrev = useCallback(() => {
    const { currentIndex: idx, videosLength: len, onChangeIndex: setIdx } =
      stateRef.current;
    if (len === 0) return;
    setIdx((idx - 1 + len) % len);
  }, []);

  const goNext = useCallback(() => {
    const {
      currentIndex: idx,
      videosLength: len,
      randomNext: rnd,
      onChangeIndex: setIdx,
    } = stateRef.current;
    if (len === 0) return;
    if (rnd && len > 1) {
      let next = idx;
      while (next === idx) {
        next = Math.floor(Math.random() * len);
      }
      setIdx(next);
      return;
    }
    setIdx((idx + 1) % len);
  }, []);

  const getStageBounds = useCallback(() => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 140) return null;
    return {
      x: Math.round(rect.left + 1),
      y: Math.round(rect.top + 1),
      width: Math.round(rect.width - 2),
      height: Math.round(rect.height - 2),
    };
  }, []);

  // 同步当前视频备注草稿 & 累加观看次数
  useEffect(() => {
    setNoteDraft(currentVideo?.note || "");
    setNewTagInput("");
    if (currentVideo && recordedIdRef.current !== currentVideo.aweme_id) {
      recordedIdRef.current = currentVideo.aweme_id;
      onRecordView(currentVideo.aweme_id);
    }
  }, [currentVideo?.aweme_id]);

  // 挂载/切换 M3 嵌入式子 WebView2
  useEffect(() => {
    if (!inTauri) return;
    if (!currentVideo || isObstructed) {
      hideFeedPlayer().catch(() => {});
      return;
    }

    setEmbedReady(false);
    setEmbedError(null);

    let cancelled = false;
    const frameId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const bounds = getStageBounds();
      if (!bounds) return;
      mountFeedPlayer(
        currentVideo.aweme_id,
        bounds,
        stateRef.current.loopSingle,
        stateRef.current.muted
      ).catch((err) => {
        if (!cancelled) {
          const msg = String(err);
          setEmbedError(msg);
          onNotify(`内嵌播放器加载失败: ${msg}`, "error");
        }
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
    };
  }, [currentVideo?.aweme_id, isObstructed, inTauri, getStageBounds]);

  // 退出上下刷视图时立即隐藏并暂停子 WebView2
  useEffect(() => {
    if (!inTauri) return;
    return () => {
      hideFeedPlayer().catch(() => {});
    };
  }, [inTauri]);

  // 监听舞台尺寸变化（拖拽缩放窗口/最大化），实时对齐子 WebView2 坐标
  useEffect(() => {
    if (!inTauri || isObstructed || !currentVideo) return;
    const el = stageRef.current;
    if (!el) return;

    let rafId = 0;
    const syncBounds = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        const bounds = getStageBounds();
        if (bounds) {
          updateFeedPlayerBounds(bounds).catch(() => {});
        }
      });
    };

    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    window.addEventListener("resize", syncBounds);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", syncBounds);
    };
  }, [inTauri, isObstructed, currentVideo?.aweme_id, getStageBounds]);

  // 监听子 WebView2 回传的滚轮、键盘、播完、播放状态事件
  useEffect(() => {
    if (!inTauri) return;
    let unlisten: (() => void) | null = null;
    listenFeedPlayerEvent((evt) => {
      switch (evt.action) {
        case "next":
          goNext();
          break;
        case "prev":
          goPrev();
          break;
        case "escape":
          stateRef.current.onBackToGallery();
          break;
        case "ended":
          if (!stateRef.current.loopSingle) {
            goNext();
          }
          break;
        case "playing":
          setIsPlaying(true);
          setEmbedReady(true);
          break;
        case "paused":
          setIsPlaying(false);
          break;
        case "muted":
          setMuted(true);
          break;
        case "unmuted":
          setMuted(false);
          break;
        case "ready":
          setEmbedReady(true);
          break;
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [inTauri, goNext, goPrev]);

  // 同步循环与静音配置到子 WebView2
  useEffect(() => {
    if (!inTauri || isObstructed || !currentVideo) return;
    setFeedPlayerOptions(loopSingle, muted).catch(() => {});
  }, [loopSingle, muted, inTauri, isObstructed, currentVideo?.aweme_id]);

  // 外层键盘快捷键（输入框聚焦时自动让行，避免打标签误切视频）
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      if (tagName === "input" || tagName === "textarea") {
        if (e.key === "Escape") {
          target?.blur();
        }
        return;
      }

      if (e.key === "Escape") {
        onBackToGallery();
      } else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault();
        goPrev();
      } else if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        toggleFeedPlayerPlay().catch(() => {});
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMuted((v) => !v);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goNext, goPrev, onBackToGallery]);

  // 外层鼠标滚轮切换（带 320ms 防抖）
  const handleWheel = (e: React.WheelEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("[data-allow-scroll='true']")) return;
    const now = Date.now();
    if (now - wheelLockRef.current < 320) return;
    if (Math.abs(e.deltaY) < 25) return;

    wheelLockRef.current = now;
    if (e.deltaY > 0) {
      goNext();
    } else {
      goPrev();
    }
  };

  const handleAddTag = (rawTag: string) => {
    if (!currentVideo) return;
    const cleaned = rawTag.trim().replace(/^#/, "");
    if (!cleaned) return;
    if (currentVideo.tags.includes(cleaned)) {
      setNewTagInput("");
      return;
    }
    onUpdateVideo(currentVideo.aweme_id, {
      tags: [...currentVideo.tags, cleaned],
    });
    setNewTagInput("");
  };

  const handleRemoveTag = (tag: string) => {
    if (!currentVideo) return;
    onUpdateVideo(currentVideo.aweme_id, {
      tags: currentVideo.tags.filter((t) => t !== tag),
    });
  };

  const handleSaveNote = () => {
    if (!currentVideo) return;
    const trimmed = noteDraft.trim();
    if ((currentVideo.note || "") !== trimmed) {
      onUpdateVideo(currentVideo.aweme_id, {
        note: trimmed || undefined,
      });
    }
  };

  const handleCopyId = () => {
    if (!currentVideo) return;
    navigator.clipboard
      ?.writeText(getDouyinVideoUrl(currentVideo.aweme_id))
      .then(() => onNotify("已复制作品链接"))
      .catch(() => {});
  };

  if (!currentVideo) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#0B0C12] text-dy-muted">
        <p className="text-sm">当前播放队列为空</p>
        <button
          onClick={onBackToGallery}
          className="rounded-lg bg-dy-surface px-4 py-2 text-xs text-dy-text hover:bg-dy-card"
        >
          返回网格画廊
        </button>
      </div>
    );
  }

  const suggestedTags = allTags
    .filter((t) => !currentVideo.tags.includes(t))
    .slice(0, 8);

  return (
    <div
      onWheel={handleWheel}
      className="flex h-full w-full flex-col overflow-hidden bg-[#0B0C12] select-none"
    >
      {/* 顶部纯净影院控制栏（位于子 WebView 区域之外，永不被遮挡） */}
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-white/5 bg-[#0B0C12]/95 px-5 py-2.5">
        <div className="flex items-center gap-3">
          <button
            onClick={onBackToGallery}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-xs text-white transition hover:bg-white/20"
          >
            <ArrowLeft className="h-4 w-4" />
            返回画廊 (Esc)
          </button>

          <span className="rounded-full bg-white/5 px-3 py-1 font-mono text-xs text-dy-muted">
            {currentIndex + 1} / {videos.length}
          </span>

          {inTauri && (
            <span className="hidden items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1 text-[11px] text-dy-muted sm:inline-flex">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  embedReady ? "bg-emerald-400" : "animate-pulse bg-amber-400"
                }`}
              />
              {embedReady ? "内嵌净化播放中" : "正在加载私密作品..."}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-dy-muted">
          <span className="hidden text-[11px] md:inline">
            滚轮 / ↑↓ / W·S 切视频 · Space 暂停 · M 静音
          </span>
          {inTauri && (
            <button
              onClick={() => {
                setEmbedReady(false);
                reloadFeedPlayer().catch(() => {});
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2.5 py-1.5 text-xs text-dy-text transition hover:bg-white/15"
              title="重新加载当前视频"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>
          )}
          <button
            onClick={() => onOpenPlayerWindow(currentVideo)}
            className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2.5 py-1.5 text-xs text-dy-text transition hover:bg-white/15"
            title="在独立 WebView2 窗口打开原页面"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            独立窗口
          </button>
        </div>
      </header>

      {/* 主体：中央 9:16 子 WebView2 舞台 + 右侧控制栏与信息/快捷标签面板（零重叠布局） */}
      <div className="flex flex-1 items-center justify-center gap-5 overflow-hidden px-6 py-4">
        {/* 中央 9:16 竖屏舞台 */}
        <div
          ref={stageRef}
          className="relative flex h-full max-h-[840px] aspect-[9/16] shrink-0 flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl"
        >
          {inTauri ? (
            <div className="flex flex-col items-center justify-center px-6 text-center text-dy-muted">
              {embedError ? (
                <>
                  <p className="text-xs text-rose-300">内嵌挂载异常：{embedError}</p>
                  <button
                    onClick={() => onOpenPlayerWindow(currentVideo)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-dy-accent px-4 py-2 text-xs font-medium text-white"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    改用独立窗口播放
                  </button>
                </>
              ) : (
                <>
                  <Loader2 className="mb-3 h-7 w-7 animate-spin text-dy-accent" />
                  <p className="text-xs text-white/80">
                    正在挂载 Edge WebView2 流式播放...
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-dy-muted">
                    ID: {currentVideo.aweme_id}
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center px-6 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-dy-accent/20 text-dy-accent ring-1 ring-dy-accent/40">
                <Play className="ml-1 h-8 w-8 fill-current" />
              </div>
              <p className="text-sm font-medium text-white">
                浏览器预览模式（桌面端将在此处原生内嵌播放）
              </p>
              <p className="mt-2 break-all font-mono text-[11px] text-dy-muted">
                {getDouyinVideoUrl(currentVideo.aweme_id)}
              </p>
              <button
                onClick={() => onOpenPlayerWindow(currentVideo)}
                className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-dy-accent px-4 py-2 text-xs font-medium text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                打开抖音原页
              </button>
            </div>
          )}
        </div>

        {/* 竖向悬浮操作栏 */}
        <div className="flex shrink-0 flex-col items-center gap-2.5">
          <button
            onClick={goPrev}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            title="上一条 (↑ / W)"
          >
            <ChevronUp className="h-5 w-5" />
          </button>

          <button
            onClick={goNext}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            title="下一条 (↓ / S)"
          >
            <ChevronDown className="h-5 w-5" />
          </button>

          <div className="my-1 h-px w-6 bg-white/15" />

          {inTauri && (
            <>
              <button
                onClick={() => toggleFeedPlayerPlay().catch(() => {})}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
                title={isPlaying ? "暂停 (Space)" : "播放 (Space)"}
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </button>

              <button
                onClick={() => setMuted((v) => !v)}
                className={`flex h-11 w-11 items-center justify-center rounded-full transition ${
                  muted
                    ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40"
                    : "bg-white/10 text-white hover:bg-white/20"
                }`}
                title={muted ? "取消静音 (M)" : "静音 (M)"}
              >
                {muted ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
            </>
          )}

          <button
            onClick={() => onToggleFavorite(currentVideo.aweme_id)}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition ${
              currentVideo.is_favorite
                ? "bg-dy-accent/25 text-dy-accent ring-1 ring-dy-accent/50"
                : "bg-white/10 text-white hover:bg-white/20"
            }`}
            title={currentVideo.is_favorite ? "取消收藏" : "加入收藏"}
          >
            <Heart
              className={`h-5 w-5 ${currentVideo.is_favorite ? "fill-current" : ""}`}
            />
          </button>

          <button
            onClick={() => setLoopSingle((v) => !v)}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition ${
              loopSingle
                ? "bg-white/25 text-white ring-1 ring-white/40"
                : "bg-white/10 text-dy-muted hover:bg-white/20"
            }`}
            title={loopSingle ? "当前：单条循环" : "当前：播完自动切下一条"}
          >
            <Repeat className="h-4 w-4" />
          </button>

          <button
            onClick={() => setRandomNext((v) => !v)}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition ${
              randomNext
                ? "bg-white/25 text-white ring-1 ring-white/40"
                : "bg-white/10 text-dy-muted hover:bg-white/20"
            }`}
            title={randomNext ? "当前：随机下一条" : "当前：顺序下一条"}
          >
            <Shuffle className="h-4 w-4" />
          </button>
        </div>

        {/* 右侧信息与快捷打标签面板（大屏展示，绝不与子 WebView 重叠） */}
        <aside
          data-allow-scroll="true"
          className="hidden h-full max-h-[840px] w-72 shrink-0 flex-col overflow-y-auto rounded-2xl border border-white/10 bg-dy-surface/75 p-4 lg:flex"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="rounded bg-dy-accent/15 px-2 py-0.5 text-[11px] font-medium text-dy-accent">
              {loopSingle ? "单条循环" : "播完连播"}
            </span>
            <span className="text-[11px] text-dy-muted">
              已看 {currentVideo.view_count} 次
            </span>
          </div>

          <h2 className="mt-3 text-sm font-medium leading-relaxed text-white select-text">
            {currentVideo.title}
          </h2>

          <button
            onClick={handleCopyId}
            className="mt-2 inline-flex w-fit items-center gap-1.5 rounded bg-dy-bg/80 px-2 py-1 font-mono text-[11px] text-dy-muted transition hover:text-dy-text"
            title="点击复制抖音作品链接"
          >
            <span>ID: {currentVideo.aweme_id}</span>
            <Copy className="h-3 w-3" />
          </button>

          {/* 所属分类（边看边一键归组） */}
          <div className="mt-4 border-t border-white/10 pt-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-dy-text">
                <Folder className="h-3.5 w-3.5 text-dy-accent" />
                所属分类
              </span>
              <button
                type="button"
                onClick={() => onOpenCategoryManager(null)}
                className="text-[11px] text-dy-muted hover:text-dy-accent"
              >
                管理
              </button>
            </div>
            {categories.length === 0 ? (
              <button
                type="button"
                onClick={() => onOpenCategoryManager(null)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-white/15 px-2.5 py-1 text-[11px] text-dy-muted hover:border-dy-accent/60 hover:text-dy-text"
              >
                <Plus className="h-3 w-3" />
                新建分类分组
              </button>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => {
                  const included = cat.video_ids.includes(
                    currentVideo.aweme_id
                  );
                  const style = getCategoryColorStyle(cat.color);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        onToggleVideoInCategory(currentVideo.aweme_id, cat.id)
                      }
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] transition ${
                        included
                          ? `${style.pillActive} font-medium`
                          : "bg-dy-bg/70 text-dy-muted hover:text-dy-text"
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                      <span>{cat.name}</span>
                      {included && <Check className="h-3 w-3" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 快捷打标签 */}
          <div className="mt-5 border-t border-white/10 pt-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-dy-text">
              <Tag className="h-3.5 w-3.5 text-dy-accent" />
              快捷标签
            </div>

            <div className="flex flex-wrap gap-1.5">
              {currentVideo.tags.length === 0 ? (
                <span className="text-[11px] text-dy-muted">暂无标签</span>
              ) : (
                currentVideo.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-white"
                  >
                    #{tag}
                    <button
                      onClick={() => handleRemoveTag(tag)}
                      className="text-dy-muted hover:text-rose-300"
                      title="移除标签"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAddTag(newTagInput);
              }}
              className="mt-2.5 flex gap-1.5"
            >
              <input
                type="text"
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                placeholder="输入新标签按回车..."
                className="min-w-0 flex-1 rounded-lg border border-dy-border bg-dy-bg px-2.5 py-1.5 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center rounded-lg bg-dy-card px-2.5 text-dy-text transition hover:bg-dy-accent"
                title="添加标签"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </form>

            {suggestedTags.length > 0 && (
              <div className="mt-2.5">
                <p className="mb-1 text-[10px] text-dy-muted">快速点选已有标签：</p>
                <div className="flex flex-wrap gap-1">
                  {suggestedTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => handleAddTag(tag)}
                      className="rounded-full border border-white/10 bg-dy-bg/70 px-2 py-0.5 text-[10px] text-dy-muted transition hover:border-dy-accent/50 hover:text-dy-text"
                    >
                      +{tag}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 个人备注 */}
          <div className="mt-5 border-t border-white/10 pt-4">
            <label className="mb-1.5 block text-xs font-medium text-dy-text">
              个人备注
            </label>
            <textarea
              rows={3}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={handleSaveNote}
              placeholder="写点只有自己看懂的备注（失焦自动保存）..."
              className="w-full resize-none rounded-lg border border-dy-border bg-dy-bg p-2.5 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
            />
          </div>
        </aside>
      </div>
    </div>
  );
};
