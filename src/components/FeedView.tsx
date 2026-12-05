import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  Repeat,
  Shuffle,
  Tag,
  Play,
} from "lucide-react";
import { getDouyinVideoUrl, VideoItem } from "../types/video";

interface FeedViewProps {
  videos: VideoItem[];
  currentIndex: number;
  onChangeIndex: (nextIndex: number) => void;
  onBackToGallery: () => void;
  onToggleFavorite: (awemeId: string) => void;
  onOpenPlayerWindow: (video: VideoItem) => void;
}

export const FeedView: React.FC<FeedViewProps> = ({
  videos,
  currentIndex,
  onChangeIndex,
  onBackToGallery,
  onToggleFavorite,
  onOpenPlayerWindow,
}) => {
  const [loopSingle, setLoopSingle] = useState(true);
  const [randomNext, setRandomNext] = useState(false);
  const wheelLockRef = useRef<number>(0);

  const currentVideo = videos[currentIndex];

  const goPrev = () => {
    if (videos.length === 0) return;
    const prev = (currentIndex - 1 + videos.length) % videos.length;
    onChangeIndex(prev);
  };

  const goNext = () => {
    if (videos.length === 0) return;
    if (randomNext && videos.length > 1) {
      let next = currentIndex;
      while (next === currentIndex) {
        next = Math.floor(Math.random() * videos.length);
      }
      onChangeIndex(next);
      return;
    }
    const next = (currentIndex + 1) % videos.length;
    onChangeIndex(next);
  };

  // 键盘快捷键：↑/↓、W/S 切换，Esc 返回网格
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onBackToGallery();
      } else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentIndex, videos.length, randomNext]);

  // 鼠标滚轮切换（带 320ms 防抖）
  const handleWheel = (e: React.WheelEvent) => {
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

  if (!currentVideo) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-black text-dy-muted">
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

  return (
    <div
      onWheel={handleWheel}
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0B0C12] select-none"
    >
      {/* 左上角返回网格按钮与进度 */}
      <div className="absolute left-5 top-4 z-20 flex items-center gap-3">
        <button
          onClick={onBackToGallery}
          className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-xs text-white backdrop-blur-md transition hover:bg-white/20"
        >
          <ArrowLeft className="h-4 w-4" />
          返回画廊 (Esc)
        </button>
        <span className="rounded-full bg-black/50 px-3 py-1 font-mono text-xs text-dy-muted">
          {currentIndex + 1} / {videos.length}
        </span>
      </div>

      {/* 中央竖屏视频舞台（M3 将在此区域挂载嵌入式子 WebView2 播放抖音私密视频） */}
      <div className="relative flex h-[90vh] max-h-[860px] aspect-[9/16] flex-col justify-between overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-dy-surface via-[#121420] to-black shadow-2xl">
        {/* 播放器挂载区占位（M0 -> M1 可直接点按钮在持久化 WebView2 窗口中实测播放） */}
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-dy-accent/20 text-dy-accent ring-1 ring-dy-accent/40">
            <Play className="ml-1 h-8 w-8 fill-current" />
          </div>
          <p className="text-sm font-medium text-white">
            M0 播放舞台占位（等待 M1/M3 挂载 WebView2）
          </p>
          <p className="mt-2 break-all font-mono text-[11px] text-dy-muted">
            {getDouyinVideoUrl(currentVideo.aweme_id)}
          </p>
          <button
            onClick={() => onOpenPlayerWindow(currentVideo)}
            className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-dy-accent px-4 py-2 text-xs font-medium text-white shadow-lg transition hover:bg-dy-accent/90"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            在内置 WebView2 窗口播放此条
          </button>
          <p className="mt-3 text-[11px] text-dy-muted/80">
            滚动鼠标滚轮或按 ↑ / ↓（W / S）即可切换下一条
          </p>
        </div>

        {/* 底部标题与标签信息叠层 */}
        <div className="bg-gradient-to-t from-black/95 via-black/70 to-transparent p-5 pt-10">
          <div className="mb-2 flex flex-wrap gap-1.5">
            {currentVideo.badge && (
              <span className="rounded bg-dy-accent/90 px-2 py-0.5 text-[11px] font-medium text-white">
                {currentVideo.badge}
              </span>
            )}
            {currentVideo.tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-0.5 rounded bg-white/10 px-2 py-0.5 text-[11px] text-white/90"
              >
                <Tag className="h-2.5 w-2.5" />
                {tag}
              </span>
            ))}
          </div>
          <h2 className="line-clamp-2 text-sm font-medium leading-relaxed text-white">
            {currentVideo.title}
          </h2>
          {currentVideo.note && (
            <p className="mt-1 text-xs text-dy-muted">{currentVideo.note}</p>
          )}
        </div>
      </div>

      {/* 右侧悬浮控制栏 */}
      <div className="absolute right-6 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-3">
        <button
          onClick={goPrev}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition hover:bg-white/20"
          title="上一条 (↑ / W)"
        >
          <ChevronUp className="h-5 w-5" />
        </button>

        <button
          onClick={goNext}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition hover:bg-white/20"
          title="下一条 (↓ / S)"
        >
          <ChevronDown className="h-5 w-5" />
        </button>

        <div className="my-1 h-px w-6 bg-white/15" />

        <button
          onClick={() => onToggleFavorite(currentVideo.aweme_id)}
          className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur transition ${
            currentVideo.is_favorite
              ? "bg-dy-accent/25 text-dy-accent ring-1 ring-dy-accent/50"
              : "bg-white/10 text-white hover:bg-white/20"
          }`}
          title="收藏 / 取消收藏"
        >
          <Heart
            className={`h-5 w-5 ${currentVideo.is_favorite ? "fill-current" : ""}`}
          />
        </button>

        <button
          onClick={() => setLoopSingle((v) => !v)}
          className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur transition ${
            loopSingle
              ? "bg-white/25 text-white ring-1 ring-white/40"
              : "bg-white/10 text-dy-muted hover:bg-white/20"
          }`}
          title={loopSingle ? "当前：单条循环" : "当前：播完切下一条"}
        >
          <Repeat className="h-4 w-4" />
        </button>

        <button
          onClick={() => setRandomNext((v) => !v)}
          className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur transition ${
            randomNext
              ? "bg-white/25 text-white ring-1 ring-white/40"
              : "bg-white/10 text-dy-muted hover:bg-white/20"
          }`}
          title={randomNext ? "当前：随机下一条" : "当前：顺序下一条"}
        >
          <Shuffle className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
