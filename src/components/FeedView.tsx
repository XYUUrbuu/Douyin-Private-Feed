import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  CornerDownRight,
  ExternalLink,
  Eye,
  EyeOff,
  FastForward,
  Folder,
  Heart,
  Loader2,
  LogIn,
  Maximize2,
  Minimize2,
  Monitor,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Smartphone,
  Tag,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  copyTextReliable,
  hideFeedPlayer,
  isAndroidApp,
  isTauriRuntime,
  prefetchVideoMedia,
  ResolvedMedia,
  resolveCoverSrc,
  resolveVideoMedia,
  setKeepScreenOn,
  setWindowMode,
} from "../lib/tauriBridge";
import {
  CategoryItem,
  getCategoryColorStyle,
  getChildCategories,
  getDouyinVideoUrl,
  getEffectiveCategoryVideoSet,
  getRootCategories,
  getVideoCategoryBadges,
  PlayerMode,
  VideoItem,
} from "../types/video";

interface FeedViewProps {
  videos: VideoItem[];
  categories: CategoryItem[];
  playerMode: PlayerMode;
  activeCategoryName?: string | null;
  allTags: string[];
  dataDir?: string | null;
  currentIndex: number;
  isObstructed: boolean;
  onChangeIndex: (nextIndex: number) => void;
  onChangePlayerMode: (mode: PlayerMode) => void;
  onBackToGallery: () => void;
  onToggleFavorite: (awemeId: string) => void;
  onToggleVideoInCategory: (awemeId: string, categoryId: string) => void;
  onOpenCategoryManager: (categoryId?: string | null) => void;
  onOpenLogin: () => void;
  onUpdateVideo: (
    awemeId: string,
    patch: Partial<Pick<VideoItem, "tags" | "note" | "badge" | "rotation">>
  ) => void;
  onRecordView: (awemeId: string) => void;
  onOpenPlayerWindow: (video: VideoItem) => void;
  onNotify: (message: string, type?: "info" | "error") => void;
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
}

interface HeartBurst {
  id: number;
  x: number;
  y: number;
}

type BottomSheetTab = null | "categories" | "tags" | "more";

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export const FeedView: React.FC<FeedViewProps> = ({
  videos,
  categories,
  playerMode,
  activeCategoryName,
  allTags,
  dataDir,
  currentIndex,
  isObstructed,
  onChangeIndex,
  onChangePlayerMode,
  onBackToGallery,
  onToggleFavorite,
  onToggleVideoInCategory,
  onOpenCategoryManager,
  onOpenLogin,
  onUpdateVideo,
  onRecordView,
  onOpenPlayerWindow,
  onNotify,
  backHandlerRef,
}) => {
  const inTauri = isTauriRuntime();
  const onAndroid = isAndroidApp();
  const isTheater = playerMode === "theater" && !onAndroid;
  const currentVideo = videos[currentIndex];

  // 影院横屏模式 HUD 自动隐藏状态（播放中鼠标静止 2.4 秒后自动隐去，保持画面纯净）
  const [hudVisible, setHudVisible] = useState(true);
  const hudTimerRef = useRef<number | null>(null);
  const controlsHoveredRef = useRef(false);
  const lastFittedDimsRef = useRef<{ width: number; height: number } | null>(
    null
  );

  // 播放偏好状态
  const [loopSingle, setLoopSingle] = useState(true);
  const [randomNext, setRandomNext] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [mouseHoldSpeeding, setMouseHoldSpeeding] = useState(false);
  const [rightKeyHoldSpeeding, setRightKeyHoldSpeeding] = useState(false);
  const isHoldSpeeding = mouseHoldSpeeding || rightKeyHoldSpeeding;
  const [rotation, setRotation] = useState<number>(() => {
    const raw = currentVideo?.rotation ?? 0;
    return ((raw % 360) + 360) % 360;
  });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [fillMode, setFillMode] = useState<"contain" | "cover">("contain");
  const [cleanMode, setCleanMode] = useState(false);
  const [titleExpanded, setTitleExpanded] = useState(false);

  // 切换方向与拖拽手势
  const [slideDir, setSlideDir] = useState<"up" | "down" | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  // 媒体流状态
  const [media, setMedia] = useState<ResolvedMedia | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedRatio, setBufferedRatio] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoverScrubTime, setHoverScrubTime] = useState<number | null>(null);
  const [hoverScrubPct, setHoverScrubPct] = useState(0);

  // 图文作品轮播索引
  const [slideImgIndex, setSlideImgIndex] = useState(0);

  // 手机端交互特效与底部抽屉
  const [hearts, setHearts] = useState<HeartBurst[]>([]);
  const [activeSheet, setActiveSheet] = useState<BottomSheetTab>(null);
  const [newTagInput, setNewTagInput] = useState("");
  const [noteDraft, setNoteDraft] = useState("");

  // Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const phoneRef = useRef<HTMLDivElement | null>(null);
  const scrubRef = useRef<HTMLDivElement | null>(null);
  const wheelLockRef = useRef(0);
  const recordedIdRef = useRef<string | null>(null);
  const retryCountRef = useRef(0);
  const resolveSeqRef = useRef(0);

  // 手势区分：单击暂停 / 双击红心 / 长按 2x / 上下拖拽切视频
  const lastTapRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragMovedRef = useRef(false);
  const holdActiveRef = useRef(false);

  // 长按 Right 键（ArrowRight）2.0x 倍速状态（严格区分短按快进 +5s 与长按 2x，屏蔽系统按键连发）
  const rightKeyDownRef = useRef(false);
  const rightHoldTimerRef = useRef<number | null>(null);
  const rightHoldActiveRef = useRef(false);

  // 记录媒体原始（未旋转）像素尺寸与最新旋转角度，用于 90°/270° 自动交换影院窗口比例
  const rawMediaDimsRef = useRef<{ width: number; height: number } | null>(null);
  const rotationRef = useRef(rotation);
  rotationRef.current = rotation;

  // 实时监听画框容器像素尺寸，确保 90°/270° 旋转时精准交换宽高不缩小、不裁切
  useEffect(() => {
    const el = phoneRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize((prev) =>
          Math.abs(prev.w - rect.width) < 1 && Math.abs(prev.h - rect.height) < 1
            ? prev
            : { w: rect.width, h: rect.height }
        );
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [currentVideo?.aweme_id, isTheater]);

  // 在影院模式下自动让桌面窗口精准贴合当前视频（含旋转后）的真实宽高比（且尽量大）
  const fitWindowToMediaDims = useCallback(
    (rawW: number, rawH: number, rotOverride?: number) => {
      if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) {
        return;
      }
      rawMediaDimsRef.current = { width: Math.round(rawW), height: Math.round(rawH) };
      if (!inTauri || !isTheater || isObstructed) return;
      const rot = rotOverride ?? rotationRef.current;
      const effW = rot % 180 === 90 ? rawH : rawW;
      const effH = rot % 180 === 90 ? rawW : rawH;
      const prev = lastFittedDimsRef.current;
      if (prev && Math.abs(prev.width - effW) <= 2 && Math.abs(prev.height - effH) <= 2) {
        return;
      }
      lastFittedDimsRef.current = { width: Math.round(effW), height: Math.round(effH) };
      setWindowMode("theater", {
        width: Math.round(effW),
        height: Math.round(effH),
      }).catch(() => {});
    },
    [inTauri, isTheater, isObstructed]
  );

  const currentAwemeId = currentVideo?.aweme_id ?? null;

  // 旋转画面（顺时针 90° 或 Shift+R 逆时针 90°），持久化到单条视频并在影院模式自动贴合新比例
  const rotateMedia = useCallback(
    (delta = 90) => {
      if (!currentAwemeId) return;
      const next = ((rotationRef.current + delta) % 360 + 360) % 360;
      rotationRef.current = next;
      setRotation(next);
      onUpdateVideo(currentAwemeId, {
        rotation: next === 0 ? undefined : next,
      });
      if (rawMediaDimsRef.current) {
        fitWindowToMediaDims(
          rawMediaDimsRef.current.width,
          rawMediaDimsRef.current.height,
          next
        );
      }
    },
    [currentAwemeId, onUpdateVideo, fitWindowToMediaDims]
  );

  // 切换视频或模式时重置已适配尺寸缓存；切回影院模式若有现成尺寸则立即按旋转角度适配
  useEffect(() => {
    lastFittedDimsRef.current = null;
    if (isTheater && !isObstructed) {
      const v = videoRef.current;
      if (v && v.videoWidth > 0 && v.videoHeight > 0) {
        fitWindowToMediaDims(v.videoWidth, v.videoHeight);
      } else if (media && media.width > 0 && media.height > 0) {
        fitWindowToMediaDims(media.width, media.height);
      }
    }
  }, [currentVideo?.aweme_id, isTheater, isObstructed]);

  const wakeHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (!isTheater) return;
    hudTimerRef.current = window.setTimeout(() => {
      if (!controlsHoveredRef.current) {
        setHudVisible(false);
      }
    }, 2400);
  }, [isTheater]);

  useEffect(() => {
    if (!isTheater) {
      setHudVisible(true);
      return;
    }
    if (!isPlaying || activeSheet || mediaError || isResolving) {
      setHudVisible(true);
      if (hudTimerRef.current) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
      return;
    }
    wakeHud();
    return () => {
      if (hudTimerRef.current) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
    };
  }, [isTheater, isPlaying, activeSheet, mediaError, isResolving, wakeHud]);

  // 确保旧版嵌入式子 WebView 不会残留显示
  useEffect(() => {
    if (inTauri) {
      hideFeedPlayer().catch(() => {});
    }
  }, [inTauri]);

  // 切换视频导航逻辑
  const computeNextIndex = useCallback((): number => {
    if (videos.length === 0) return 0;
    if (randomNext && videos.length > 1) {
      let next = currentIndex;
      while (next === currentIndex) {
        next = Math.floor(Math.random() * videos.length);
      }
      return next;
    }
    return (currentIndex + 1) % videos.length;
  }, [currentIndex, videos.length, randomNext]);

  const goPrev = useCallback(() => {
    if (videos.length <= 1) return;
    setSlideDir("down");
    onChangeIndex((currentIndex - 1 + videos.length) % videos.length);
  }, [currentIndex, videos.length, onChangeIndex]);

  const goNext = useCallback(() => {
    if (videos.length <= 1) return;
    setSlideDir("up");
    onChangeIndex(computeNextIndex());
  }, [videos.length, computeNextIndex, onChangeIndex]);

  // 解析当前视频流
  const loadMediaForCurrent = useCallback(
    (forceRefresh = false) => {
      if (!currentVideo || !inTauri) return;
      const seq = ++resolveSeqRef.current;
      setIsResolving(true);
      setMediaError(null);
      setVideoReady(false);
      setCurrentTime(0);
      setDuration(0);
      setBufferedRatio(0);
      setSlideImgIndex(0);

      resolveVideoMedia(currentVideo.aweme_id, forceRefresh)
        .then((res) => {
          if (resolveSeqRef.current !== seq) return;
          setMedia(res);
          setIsResolving(false);
          if (res.width > 0 && res.height > 0) {
            fitWindowToMediaDims(res.width, res.height);
          }
          if (res.media_type === "images") {
            setVideoReady(true);
            setIsPlaying(true);
          }
          // 后台静默预解析下一条视频，让下次下滑秒开
          if (videos.length > 1 && !randomNext) {
            const nextIdx = (currentIndex + 1) % videos.length;
            const nextVid = videos[nextIdx];
            if (nextVid && nextVid.aweme_id !== currentVideo.aweme_id) {
              prefetchVideoMedia(nextVid.aweme_id).catch(() => {});
            }
          }
        })
        .catch((err) => {
          if (resolveSeqRef.current !== seq) return;
          setIsResolving(false);
          setMedia(null);
          const msg = err instanceof Error ? err.message : String(err);
          setMediaError(msg.replace(/^Error:\s*/i, ""));
        });
    },
    [currentVideo?.aweme_id, inTauri, videos, currentIndex, randomNext]
  );

  // 当前作品切换时初始化状态与触发解析（延迟 500ms 记录观看次数，避免快速滚动时频繁写盘）
  useEffect(() => {
    if (!currentVideo) return;
    retryCountRef.current = 0;
    rawMediaDimsRef.current = null;
    const savedRot = ((currentVideo.rotation ?? 0) % 360 + 360) % 360;
    rotationRef.current = savedRot;
    setRotation(savedRot);
    setMedia(null);
    setTitleExpanded(false);
    setActiveSheet(null);
    setNewTagInput("");
    setNoteDraft(currentVideo.note || "");

    // 切集时重置长按倍速状态，避免切集后残留 2x
    if (rightHoldTimerRef.current) {
      window.clearTimeout(rightHoldTimerRef.current);
      rightHoldTimerRef.current = null;
    }
    rightKeyDownRef.current = false;
    rightHoldActiveRef.current = false;
    setRightKeyHoldSpeeding(false);
    setMouseHoldSpeeding(false);

    const targetId = currentVideo.aweme_id;
    const viewTimer = window.setTimeout(() => {
      if (recordedIdRef.current !== targetId) {
        recordedIdRef.current = targetId;
        onRecordView(targetId);
      }
    }, 500);

    loadMediaForCurrent(false);
    return () => window.clearTimeout(viewTimer);
  }, [currentVideo?.aweme_id]);

  // 弹窗遮挡时自动暂停媒体
  useEffect(() => {
    if (isObstructed) {
      videoRef.current?.pause();
      audioRef.current?.pause();
    }
  }, [isObstructed]);

  // Android 生命周期钩子：切后台自动暂停媒体，播放中保持屏幕常亮，返回键优先收起底部抽屉
  useEffect(() => {
    window.__DPF_PAUSE_MEDIA__ = () => {
      videoRef.current?.pause();
      audioRef.current?.pause();
    };
    return () => {
      delete window.__DPF_PAUSE_MEDIA__;
      setKeepScreenOn(false).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!onAndroid) return;
    setKeepScreenOn(isPlaying && !isObstructed && !mediaError).catch(() => {});
  }, [onAndroid, isPlaying, isObstructed, mediaError]);

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (activeSheet) {
        setActiveSheet(null);
        return true;
      }
      if (showVolumeSlider) {
        setShowVolumeSlider(false);
        return true;
      }
      if (cleanMode) {
        setCleanMode(false);
        return true;
      }
      return false;
    };
    return () => {
      backHandlerRef.current = null;
    };
  }, [backHandlerRef, activeSheet, showVolumeSlider, cleanMode]);

  // 同步音量、静音与倍速到原生 <video> / <audio>
  const effectiveRate = isHoldSpeeding ? 2 : playbackRate;

  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      v.muted = muted;
      v.volume = volume;
      v.playbackRate = effectiveRate;
      v.loop = loopSingle;
    }
    const a = audioRef.current;
    if (a) {
      a.muted = muted;
      a.volume = volume;
      a.loop = true;
    }
  }, [muted, volume, effectiveRate, loopSingle, media?.stream_url, media?.audio_url]);

  // 图文作品自动轮播 + BGM 联动
  useEffect(() => {
    if (media?.media_type !== "images" || media.image_urls.length <= 1) return;
    if (!isPlaying || isObstructed) return;
    const timer = window.setInterval(() => {
      setSlideImgIndex((prev) => {
        const next = prev + 1;
        if (next >= media.image_urls.length) {
          if (!loopSingle && videos.length > 1) {
            goNext();
            return prev;
          }
          return 0;
        }
        return next;
      });
    }, 3500);
    return () => window.clearInterval(timer);
  }, [media, isPlaying, isObstructed, loopSingle, videos.length, goNext]);

  const togglePlayPause = useCallback(() => {
    if (media?.media_type === "images") {
      setIsPlaying((prev) => {
        const next = !prev;
        if (audioRef.current) {
          if (next) audioRef.current.play().catch(() => {});
          else audioRef.current.pause();
        }
        return next;
      });
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [media?.media_type]);

  const seekBy = useCallback((deltaSec: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + deltaSec));
    setCurrentTime(v.currentTime);
  }, []);

  const keyDepsRef = useRef({
    activeSheet,
    onBackToGallery,
    goNext,
    goPrev,
    togglePlayPause,
    seekBy,
    rotateMedia,
    media,
  });
  keyDepsRef.current = {
    activeSheet,
    onBackToGallery,
    goNext,
    goPrev,
    togglePlayPause,
    seekBy,
    rotateMedia,
    media,
  };

  // 键盘快捷键（支持短按 → 快进 5s、长按 → 临时 2.0x 倍速、R / Shift+R 旋转画面）
  // 监听仅在挂载时绑定一次并通过 ref 读取最新回调，防止观看数 +1 或 Toast 刷新打断长按 → 2.0x 倍速
  useEffect(() => {
    const clearRightKeyHold = () => {
      if (rightHoldTimerRef.current) {
        window.clearTimeout(rightHoldTimerRef.current);
        rightHoldTimerRef.current = null;
      }
      rightKeyDownRef.current = false;
      rightHoldActiveRef.current = false;
      setRightKeyHoldSpeeding(false);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) clearRightKeyHold();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea") {
        if (e.key === "Escape") target?.blur();
        return;
      }

      const deps = keyDepsRef.current;

      if (e.key === "Escape") {
        if (deps.activeSheet) {
          setActiveSheet(null);
        } else {
          deps.onBackToGallery();
        }
      } else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") {
        e.preventDefault();
        deps.goNext();
      } else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault();
        deps.goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        // 系统长按连发（e.repeat）直接忽略，保持定时触发的 2.0x 倍速状态
        if (e.repeat || rightKeyDownRef.current) return;
        rightKeyDownRef.current = true;
        rightHoldActiveRef.current = false;
        if (rightHoldTimerRef.current) {
          window.clearTimeout(rightHoldTimerRef.current);
        }
        rightHoldTimerRef.current = window.setTimeout(() => {
          rightHoldTimerRef.current = null;
          const curMedia = keyDepsRef.current.media;
          const v = videoRef.current;
          if (
            rightKeyDownRef.current &&
            curMedia?.media_type === "video" &&
            v &&
            !v.paused
          ) {
            rightHoldActiveRef.current = true;
            setRightKeyHoldSpeeding(true);
          }
        }, 240);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (
          deps.media?.media_type === "images" &&
          deps.media.image_urls.length > 1
        ) {
          setSlideImgIndex(
            (i) =>
              (i - 1 + deps.media!.image_urls.length) %
              deps.media!.image_urls.length
          );
        } else {
          deps.seekBy(-5);
        }
      } else if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        deps.togglePlayPause();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMuted((v) => !v);
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        setCleanMode((v) => !v);
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        deps.rotateMedia(e.shiftKey ? -90 : 90);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key !== "ArrowRight") return;
      if (rightHoldTimerRef.current) {
        window.clearTimeout(rightHoldTimerRef.current);
        rightHoldTimerRef.current = null;
      }
      if (!rightKeyDownRef.current) return;
      rightKeyDownRef.current = false;

      if (rightHoldActiveRef.current) {
        // 长按松开：退出 2.0x 倍速，不触发快进
        rightHoldActiveRef.current = false;
        setRightKeyHoldSpeeding(false);
      } else {
        // 短按松开：正常快进 5s 或切下一张图
        const curMedia = keyDepsRef.current.media;
        if (
          curMedia?.media_type === "images" &&
          curMedia.image_urls.length > 1
        ) {
          setSlideImgIndex((i) => (i + 1) % curMedia.image_urls.length);
        } else {
          keyDepsRef.current.seekBy(5);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", clearRightKeyHold);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", clearRightKeyHold);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearRightKeyHold();
    };
  }, []);

  // 鼠标滚轮切视频（抽屉打开时让抽屉自然滚动）
  const handleWheel = (e: React.WheelEvent) => {
    if (activeSheet) return;
    const now = Date.now();
    if (now - wheelLockRef.current < 320) return;
    if (Math.abs(e.deltaY) < 22) return;
    wheelLockRef.current = now;
    if (e.deltaY > 0) goNext();
    else goPrev();
  };

  // 双击爆发红心动画
  const spawnHeart = (clientX: number, clientY: number) => {
    const rect = phoneRef.current?.getBoundingClientRect();
    if (!rect || !currentVideo) return;
    const id = Date.now() + Math.random();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    setHearts((prev) => [...prev, { id, x, y }]);
    window.setTimeout(() => {
      setHearts((prev) => prev.filter((h) => h.id !== id));
    }, 800);
    if (!currentVideo.is_favorite) {
      onToggleFavorite(currentVideo.aweme_id);
    }
  };

  // 手机屏幕主体指针手势：支持上下拖拽切视频、长按 2x 倍速、单击暂停、双击点赞
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || activeSheet) return;
    dragStartYRef.current = e.clientY;
    dragMovedRef.current = false;
    holdActiveRef.current = false;

    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      if (!dragMovedRef.current && media?.media_type === "video") {
        holdActiveRef.current = true;
        setMouseHoldSpeeding(true);
      }
    }, 360);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    if (Math.abs(dy) > 12) {
      dragMovedRef.current = true;
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (holdActiveRef.current) {
        holdActiveRef.current = false;
        setMouseHoldSpeeding(false);
      }
      // 阻尼手感，跟随手指/鼠标上下拖
      setDragOffsetY(Math.max(-130, Math.min(130, dy * 0.48)));
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    const startY = dragStartYRef.current;
    dragStartYRef.current = null;

    if (holdActiveRef.current) {
      holdActiveRef.current = false;
      setMouseHoldSpeeding(false);
      setDragOffsetY(0);
      return;
    }

    if (dragMovedRef.current && startY !== null) {
      const dy = e.clientY - startY;
      setDragOffsetY(0);
      if (dy < -65) goNext();
      else if (dy > 65) goPrev();
      return;
    }

    setDragOffsetY(0);

    // 区分单击暂停 vs 双击红心
    const now = Date.now();
    if (now - lastTapRef.current < 260) {
      lastTapRef.current = 0;
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      spawnHeart(e.clientX, e.clientY);
    } else {
      lastTapRef.current = now;
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      singleTapTimerRef.current = window.setTimeout(() => {
        singleTapTimerRef.current = null;
        togglePlayPause();
      }, 240);
    }
  };

  const handleStagePointerCancel = () => {
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    dragStartYRef.current = null;
    holdActiveRef.current = false;
    setMouseHoldSpeeding(false);
    setDragOffsetY(0);
  };

  // 底部进度条拖拽跳转
  const seekFromClientX = (clientX: number) => {
    const bar = scrubRef.current;
    const v = videoRef.current;
    if (!bar || !v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    v.currentTime = pct * v.duration;
    setCurrentTime(v.currentTime);
    setHoverScrubPct(pct);
    setHoverScrubTime(v.currentTime);
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    seekFromClientX(e.clientX);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const bar = scrubRef.current;
    if (bar && duration > 0) {
      const rect = bar.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      setHoverScrubPct(pct);
      setHoverScrubTime(pct * duration);
    }
    if (isScrubbing) {
      seekFromClientX(e.clientX);
    }
  };

  const handleScrubPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (isScrubbing) {
      setIsScrubbing(false);
    }
  };

  const handleVideoError = () => {
    if (!currentVideo) return;
    if (retryCountRef.current < 1) {
      retryCountRef.current += 1;
      loadMediaForCurrent(true);
      return;
    }
    setMediaError("视频流播放失败，可能链接已过期或登录态失效，可点刷新或重新登录抖音");
  };

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
  };

  const rootCategories = useMemo(
    () => getRootCategories(categories),
    [categories]
  );

  const currentVideoCategoryBadges = useMemo(() => {
    if (!currentVideo) return [];
    return getVideoCategoryBadges(categories, currentVideo.aweme_id);
  }, [categories, currentVideo]);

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
      onUpdateVideo(currentVideo.aweme_id, { note: trimmed || undefined });
    }
  };

  if (!currentVideo) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#07080D] text-dy-muted">
        <p className="text-sm">当前播放队列为空</p>
        <button
          onClick={onBackToGallery}
          className="rounded-full bg-dy-surface px-5 py-2 text-xs text-dy-text transition hover:bg-dy-card"
        >
          返回网格画廊
        </button>
      </div>
    );
  }

  const coverSrc = resolveCoverSrc(currentVideo, dataDir);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const suggestedTags = allTags
    .filter((t) => !currentVideo.tags.includes(t))
    .slice(0, 10);

  const slideAnimClass =
    slideDir === "up"
      ? "dpf-slide-from-bottom"
      : slideDir === "down"
      ? "dpf-slide-from-top"
      : "";

  // 旋转画面容器样式：90°/270° 时精确交换宽高并居中旋转，保证画面 100% 铺满窗口不缩小不裁切
  const rotatedMediaStyle: React.CSSProperties =
    rotation === 0
      ? { width: "100%", height: "100%" }
      : rotation % 180 === 90 && stageSize.w > 0 && stageSize.h > 0
      ? {
          position: "absolute",
          left: "50%",
          top: "50%",
          width: `${stageSize.h}px`,
          height: `${stageSize.w}px`,
          transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
        }
      : {
          width: "100%",
          height: "100%",
          transform: `rotate(${rotation}deg)`,
        };

  return (
    <div
      onWheel={handleWheel}
      onMouseMove={isTheater ? wakeHud : undefined}
      onClick={() => {
        if (showVolumeSlider) setShowVolumeSlider(false);
        if (isTheater) wakeHud();
      }}
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-black select-none"
    >
      {/* 浏览器宽屏预览模式下保留氛围光晕背景；桌面端窗口直接 100% 铺满画面 */}
      {!inTauri && coverSrc && (
        <>
          <img
            src={coverSrc}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-[72px] saturate-150 transition-all duration-700"
          />
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(10,12,20,0.35)_0%,rgba(6,7,11,0.92)_78%)]" />
        </>
      )}

      {/* 播放主画框（桌面端影院与上下刷窗口均自动适配尺寸，画面 100% 贴边铺满） */}
      <div
        className={`relative z-10 flex h-full w-full items-center justify-center ${
          inTauri ? "p-0" : "px-4 py-3.5"
        }`}
      >
        <div
          ref={phoneRef}
          style={
            dragOffsetY !== 0
              ? { transform: `translate3d(0, ${dragOffsetY}px, 0)` }
              : undefined
          }
          className={`relative flex flex-col overflow-hidden bg-black transition-transform duration-150 ${
            inTauri
              ? "h-full w-full"
              : isTheater
              ? "aspect-video max-h-[88vh] w-full max-w-[1200px] rounded-2xl shadow-[0_24px_80px_rgba(0,0,0,0.85)] ring-1 ring-white/15"
              : "h-full max-h-[920px] aspect-[9/16] max-w-full rounded-[28px] shadow-[0_24px_80px_rgba(0,0,0,0.85)] ring-1 ring-white/15"
          }`}
        >
          {/* 视频 / 图文主画布（带上下切换动画与完整手势） */}
          <div
            key={currentVideo.aweme_id}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerCancel}
            onContextMenu={(e) => e.preventDefault()}
            className={`dpf-touch-stage relative h-full w-full cursor-pointer overflow-hidden bg-black ${slideAnimClass}`}
          >
            {/* 可旋转媒体承载层（仅旋转画面本身，保证所有操作控件始终正向） */}
            <div style={rotatedMediaStyle} className="relative bg-black">
              {/* 底层封面占位图：解析与首帧解码前秒出画面，杜绝黑屏 */}
              {coverSrc && (
                <img
                  src={coverSrc}
                  alt={currentVideo.title}
                  referrerPolicy="no-referrer"
                  className={`pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-300 ${
                    fillMode === "cover" ? "object-cover" : "object-contain"
                  } ${
                    videoReady && media?.media_type === "video"
                      ? "opacity-0"
                      : "opacity-100"
                  }`}
                />
              )}

              {/* 原生 HTML5 视频播放器 */}
              {media?.media_type === "video" && media.stream_url && (
                <video
                  ref={videoRef}
                  src={media.stream_url}
                  autoPlay
                  playsInline
                  loop={loopSingle}
                  muted={muted}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setDuration(v.duration || 0);
                    v.volume = volume;
                    v.playbackRate = effectiveRate;
                    if (v.videoWidth > 0 && v.videoHeight > 0) {
                      fitWindowToMediaDims(v.videoWidth, v.videoHeight);
                    }
                  }}
                  onCanPlay={(e) => {
                    setVideoReady(true);
                    const v = e.currentTarget;
                    if (!isObstructed && v.paused) {
                      v.play().catch(() => {
                        if (!v.muted) {
                          setMuted(true);
                          v.muted = true;
                          v.play().catch(() => {});
                        }
                      });
                    }
                  }}
                  onPlay={(e) => {
                    setIsPlaying(true);
                    e.currentTarget.playbackRate = effectiveRate;
                  }}
                  onPause={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    if (!isScrubbing) {
                      setCurrentTime(v.currentTime);
                    }
                    if (v.buffered.length > 0 && v.duration > 0) {
                      const end = v.buffered.end(v.buffered.length - 1);
                      setBufferedRatio(Math.min(1, end / v.duration));
                    }
                  }}
                  onEnded={() => {
                    if (!loopSingle && videos.length > 1) {
                      goNext();
                    }
                  }}
                  onError={handleVideoError}
                  className={`h-full w-full bg-black transition-opacity duration-300 ${
                    fillMode === "cover" ? "object-cover" : "object-contain"
                  } ${videoReady ? "opacity-100" : "opacity-0"}`}
                />
              )}

              {/* 图文作品画布 */}
              {media?.media_type === "images" && media.image_urls.length > 0 && (
                <img
                  src={media.image_urls[slideImgIndex] || media.image_urls[0]}
                  alt={currentVideo.title}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      fitWindowToMediaDims(img.naturalWidth, img.naturalHeight);
                    }
                  }}
                  className={`h-full w-full transition-all duration-300 ${
                    fillMode === "cover" ? "object-cover" : "object-contain"
                  }`}
                />
              )}
            </div>

            {/* 图文作品轮播控件与 BGM 音频（独立于旋转层，始终保持正向） */}
            {media?.media_type === "images" && media.image_urls.length > 0 && (
              <>
                {/* 顶部手机故事分段条 */}
                {media.image_urls.length > 1 && (
                  <div className="pointer-events-none absolute inset-x-4 top-2.5 z-20 flex gap-1">
                    {media.image_urls.map((_, i) => (
                      <div
                        key={i}
                        className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30"
                      >
                        <div
                          className={`h-full rounded-full bg-white transition-all duration-300 ${
                            i <= slideImgIndex ? "w-full" : "w-0"
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* 图文左右切图按钮 */}
                {media.image_urls.length > 1 && !cleanMode && (
                  <>
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSlideImgIndex(
                          (i) =>
                            (i - 1 + media.image_urls.length) %
                            media.image_urls.length
                        );
                      }}
                      className="absolute left-2.5 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/65"
                      title="上一张"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSlideImgIndex(
                          (i) => (i + 1) % media.image_urls.length
                        );
                      }}
                      className="absolute right-14 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/65"
                      title="下一张"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}

                {media.audio_url && (
                  <audio
                    ref={audioRef}
                    src={media.audio_url}
                    autoPlay
                    loop
                    muted={muted}
                  />
                )}
              </>
            )}

            {/* 解析中优雅浮标 */}
            {(isResolving || (media?.media_type === "video" && !videoReady && !mediaError)) && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/25">
                <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/60 px-3.5 py-2 text-xs text-white/90 backdrop-blur-md">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-dy-accent" />
                  <span>{isResolving ? "正在解析私密视频流..." : "正在缓冲首帧..."}</span>
                </div>
              </div>
            )}

            {/* 解析失败 / 浏览器预览模式卡片 */}
            {(mediaError || !inTauri) && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-[25] flex flex-col items-center justify-center bg-black/80 px-7 text-center backdrop-blur-md"
              >
                <p className="max-w-xs text-xs leading-relaxed text-white/90">
                  {mediaError || "当前为浏览器预览模式，请使用桌面应用观看私密视频流"}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {inTauri && (
                    <>
                      <button
                        type="button"
                        onClick={() => loadMediaForCurrent(true)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-dy-accent px-4 py-2 text-xs font-medium text-white transition hover:bg-dy-accent/90 active:scale-95"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        重试加载
                      </button>
                      <button
                        type="button"
                        onClick={onOpenLogin}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs text-white transition hover:bg-white/25"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        登录抖音
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenPlayerWindow(currentVideo)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs text-white transition hover:bg-white/25"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {onAndroid ? "内置浏览器打开" : "独立窗口打开"}
                  </button>
                </div>
              </div>
            )}

            {/* 暂停态居中半透明播放大图标（手机抖音经典手感） */}
            {!isPlaying && videoReady && !mediaError && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/45 text-white/90 shadow-2xl backdrop-blur-md">
                  <Play className="ml-1 h-8 w-8 fill-current" />
                </div>
              </div>
            )}

            {/* 长按 2.0x 倍速提示胶囊 */}
            {isHoldSpeeding && (
              <div
                style={{ top: "calc(56px + var(--dpf-sat, 0px))" }}
                className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2"
              >
                <div className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3.5 py-1 text-xs font-medium text-white shadow-lg backdrop-blur-md">
                  <FastForward className="h-3.5 w-3.5 text-dy-accent" />
                  2.0x 倍速播放中
                </div>
              </div>
            )}

            {/* 双击点赞爆发红心 */}
            {hearts.map((h) => (
              <div
                key={h.id}
                style={{ left: h.x, top: h.y }}
                className="dpf-heart-burst pointer-events-none absolute z-30"
              >
                <Heart className="h-20 w-20 fill-[#FE2C55] text-[#FE2C55] drop-shadow-[0_6px_20px_rgba(254,44,85,0.65)]" />
              </div>
            ))}
          </div>

          {/* 顶部状态栏：横屏影院模式（自动隐藏桌面影院顶栏） vs 手机上下刷模式 */}
          {isTheater ? (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onMouseEnter={() => {
                controlsHoveredRef.current = true;
                setHudVisible(true);
              }}
              onMouseLeave={() => {
                controlsHoveredRef.current = false;
                wakeHud();
              }}
              className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pb-8 pt-3.5 transition-opacity duration-200 ${
                cleanMode || !hudVisible
                  ? "opacity-0 hover:opacity-100"
                  : "opacity-100"
              }`}
            >
              <div className="pointer-events-auto flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={onBackToGallery}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-black/50 px-3 text-xs font-medium text-white backdrop-blur-md transition hover:bg-black/75 active:scale-95"
                  title="返回画廊 (Esc)"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回</span>
                </button>

                <span className="shrink-0 rounded-full bg-black/45 px-2.5 py-1 font-mono text-[11px] text-white/85 backdrop-blur-md">
                  {activeCategoryName ? `${activeCategoryName} · ` : ""}
                  {currentIndex + 1}/{videos.length}
                </span>

                <h2
                  className="min-w-0 truncate text-xs font-medium text-white/95 drop-shadow"
                  title={currentVideo.title}
                >
                  {currentVideo.title}
                </h2>
              </div>

              <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onChangePlayerMode("feed")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-black/50 px-3 text-[11px] font-medium text-white/90 backdrop-blur-md transition hover:bg-black/75 active:scale-95"
                  title="切换为紧凑 9:16 手机竖屏上下刷模式"
                >
                  <Smartphone className="h-3.5 w-3.5 text-dy-accent" />
                  <span>上下刷模式</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCleanMode((v) => !v)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition hover:bg-black/75 active:scale-95"
                  title={cleanMode ? "退出清屏 (C)" : "纯净清屏 (C)"}
                >
                  {cleanMode ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{ paddingTop: "calc(14px + var(--dpf-sat, 0px))" }}
              className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between bg-gradient-to-b from-black/70 via-black/30 to-transparent px-3.5 pb-6 transition-opacity duration-200 ${
                cleanMode ? "opacity-0 hover:opacity-100" : "opacity-100"
              }`}
            >
              <div className="pointer-events-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onBackToGallery}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-black/40 px-2.5 text-xs font-medium text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95"
                  title="返回画廊 (Esc)"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回</span>
                </button>

                <span className="max-w-[120px] truncate rounded-full bg-black/35 px-2.5 py-1 font-mono text-[11px] text-white/90 backdrop-blur-md">
                  {activeCategoryName ? `${activeCategoryName} · ` : ""}
                  {currentIndex + 1}/{videos.length}
                </span>

                {videos.length > 1 && (
                  <div className="flex items-center gap-0.5 rounded-full bg-black/35 p-0.5 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={goPrev}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-white/90 transition hover:bg-white/20 active:scale-90"
                      title="上一条 (↑ / W / 滚轮上滑)"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={goNext}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-white/90 transition hover:bg-white/20 active:scale-90"
                      title="下一条 (↓ / S / 滚轮下滑)"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="pointer-events-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => rotateMedia(90)}
                  className={`flex h-8 items-center justify-center gap-1 rounded-full px-2 backdrop-blur-md transition active:scale-95 ${
                    rotation !== 0
                      ? "bg-dy-accent/30 text-white ring-1 ring-dy-accent/60"
                      : "bg-black/40 text-white hover:bg-black/65"
                  }`}
                  title={`顺时针旋转 90° (R)${rotation !== 0 ? ` · 当前 ${rotation}°` : ""}`}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  {rotation !== 0 && (
                    <span className="font-mono text-[10px]">{rotation}°</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={cycleSpeed}
                  className="flex h-8 items-center justify-center rounded-full bg-black/40 px-2.5 font-mono text-[11px] font-medium text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95"
                  title="切换播放倍速（长按画面或 → 键临时 2x）"
                >
                  {playbackRate === 1 ? "1.0x" : `${playbackRate}x`}
                </button>

                <div className="relative">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowVolumeSlider((v) => !v);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setMuted((v) => !v);
                    }}
                    className={`flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition active:scale-95 ${
                      muted
                        ? "bg-amber-500/30 text-amber-200"
                        : "bg-black/40 text-white hover:bg-black/65"
                    }`}
                    title={muted ? "已静音 (M)" : "音量调节 (M 静音)"}
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>

                  {showVolumeSlider && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-0 top-10 z-30 flex flex-col items-center gap-2 rounded-2xl border border-white/15 bg-[#161823]/95 px-2.5 py-3 shadow-2xl backdrop-blur-xl"
                    >
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setVolume(val);
                          setMuted(val === 0);
                        }}
                        className="h-20 w-1.5 cursor-pointer accent-dy-accent [writing-mode:vertical-lr] [direction:rtl]"
                      />
                      <button
                        type="button"
                        onClick={() => setMuted((v) => !v)}
                        className="text-[10px] text-dy-muted hover:text-white"
                      >
                        {muted ? "取消静音" : "静音"}
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setCleanMode((v) => !v)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95"
                  title={cleanMode ? "退出清屏 (C)" : "纯净清屏 (C)"}
                >
                  {cleanMode ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          )}

          {/* 手机端经典右侧悬浮操作栏（仅紧凑上下刷模式展示） */}
          {!isTheater && !cleanMode && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{ bottom: "calc(68px + var(--dpf-sab, 0px))" }}
              className="absolute right-2.5 z-20 flex flex-col items-center gap-2.5"
            >
              {/* 收藏 */}
              <button
                type="button"
                onClick={() => onToggleFavorite(currentVideo.aweme_id)}
                className="group flex flex-col items-center gap-0.5 transition active:scale-90"
                title={currentVideo.is_favorite ? "取消收藏" : "收藏"}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black/35 backdrop-blur-md transition group-hover:bg-black/55">
                  <Heart
                    className={`h-6 w-6 drop-shadow transition ${
                      currentVideo.is_favorite
                        ? "scale-105 fill-[#FE2C55] text-[#FE2C55]"
                        : "text-white"
                    }`}
                  />
                </div>
                <span className="text-[10px] font-medium text-white drop-shadow">
                  {currentVideo.view_count}
                </span>
              </button>

              {/* 分类分组 */}
              <button
                type="button"
                onClick={() =>
                  setActiveSheet((s) => (s === "categories" ? null : "categories"))
                }
                className="group flex flex-col items-center gap-0.5 transition active:scale-90"
                title="编辑所属分类分组"
              >
                <div
                  className={`relative flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition ${
                    currentVideoCategoryBadges.length > 0
                      ? "bg-dy-accent/30 text-white ring-1 ring-dy-accent/60"
                      : "bg-black/35 text-white group-hover:bg-black/55"
                  }`}
                >
                  <Folder className="h-5 w-5 drop-shadow" />
                  {currentVideoCategoryBadges.length > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-dy-accent px-1 text-[9px] font-bold text-white">
                      {currentVideoCategoryBadges.length}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium text-white drop-shadow">
                  分类
                </span>
              </button>

              {/* 标签与备注 */}
              <button
                type="button"
                onClick={() =>
                  setActiveSheet((s) => (s === "tags" ? null : "tags"))
                }
                className="group flex flex-col items-center gap-0.5 transition active:scale-90"
                title="快捷打标签与写备注"
              >
                <div
                  className={`relative flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition ${
                    currentVideo.tags.length > 0 || currentVideo.note
                      ? "bg-white/25 text-white ring-1 ring-white/40"
                      : "bg-black/35 text-white group-hover:bg-black/55"
                  }`}
                >
                  <Tag className="h-5 w-5 drop-shadow" />
                  {currentVideo.tags.length > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[9px] font-bold text-dy-bg">
                      {currentVideo.tags.length}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium text-white drop-shadow">
                  标签
                </span>
              </button>

              {/* 单条循环 / 自动连播 */}
              <button
                type="button"
                onClick={() => setLoopSingle((v) => !v)}
                className="group flex flex-col items-center gap-0.5 transition active:scale-90"
                title={loopSingle ? "当前：单条循环" : "当前：播完自动切下一条"}
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition ${
                    loopSingle
                      ? "bg-white/25 text-white ring-1 ring-white/40"
                      : "bg-black/35 text-white/80 group-hover:bg-black/55"
                  }`}
                >
                  <Repeat className="h-[18px] w-[18px] drop-shadow" />
                </div>
                <span className="text-[10px] font-medium text-white drop-shadow">
                  {loopSingle ? "循环" : "连播"}
                </span>
              </button>

              {/* 随机 / 顺序 */}
              <button
                type="button"
                onClick={() => setRandomNext((v) => !v)}
                className="group flex flex-col items-center gap-0.5 transition active:scale-90"
                title={randomNext ? "当前：随机下一条" : "当前：顺序下一条"}
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition ${
                    randomNext
                      ? "bg-white/25 text-white ring-1 ring-white/40"
                      : "bg-black/35 text-white/80 group-hover:bg-black/55"
                  }`}
                >
                  <Shuffle className="h-[18px] w-[18px] drop-shadow" />
                </div>
                <span className="text-[10px] font-medium text-white drop-shadow">
                  {randomNext ? "随机" : "顺序"}
                </span>
              </button>

              {/* 铺满 / 适应画面 */}
              <button
                type="button"
                onClick={() =>
                  setFillMode((m) => (m === "contain" ? "cover" : "contain"))
                }
                className="group flex flex-col items-center gap-0.5 transition active:scale-90"
                title={fillMode === "cover" ? "切换为完整适应画面" : "切换为全屏铺满"}
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition group-hover:bg-black/55">
                  {fillMode === "cover" ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </div>
                <span className="text-[10px] text-white/90 drop-shadow">
                  {fillMode === "cover" ? "适应" : "铺满"}
                </span>
              </button>

              {/* 更多操作 */}
              <button
                type="button"
                onClick={() =>
                  setActiveSheet((s) => (s === "more" ? null : "more"))
                }
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition hover:bg-black/55 active:scale-90"
                title="更多操作"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* 手机端经典左下角文案、分类与标签浮层（仅紧凑上下刷模式展示） */}
          {!isTheater && !cleanMode && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{ paddingBottom: "calc(28px + var(--dpf-sab, 0px))" }}
              className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pt-16 pr-16"
            >
              {/* 所属分类与标签胶囊 */}
              {(currentVideoCategoryBadges.length > 0 ||
                currentVideo.tags.length > 0) && (
                <div className="pointer-events-auto mb-2 flex flex-wrap items-center gap-1.5">
                  {currentVideoCategoryBadges.map((badge) => {
                    const style = getCategoryColorStyle(badge.color);
                    return (
                      <button
                        key={badge.id}
                        type="button"
                        onClick={() => setActiveSheet("categories")}
                        className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm ring-1 ring-white/15 hover:bg-black/75"
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                        {badge.label}
                      </button>
                    );
                  })}
                  {currentVideo.tags.slice(0, 4).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveSheet("tags")}
                      className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] text-white/95 backdrop-blur-sm hover:bg-white/25"
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}

              {/* 标题（点击可展开全文） */}
              <button
                type="button"
                onClick={() => setTitleExpanded((v) => !v)}
                className="pointer-events-auto block text-left"
              >
                <h2
                  className={`text-[13px] font-medium leading-relaxed text-white drop-shadow ${
                    titleExpanded ? "" : "line-clamp-2"
                  }`}
                >
                  {currentVideo.title}
                </h2>
              </button>

              {currentVideo.note && (
                <p className="mt-1 line-clamp-1 text-[11px] text-white/75 drop-shadow">
                  备注：{currentVideo.note}
                </p>
              )}

              {/* 简洁时间显示 */}
              {duration > 0 && (
                <p className="mt-1.5 font-mono text-[10px] text-white/60">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </p>
              )}
            </div>
          )}

          {/* 底部控制区：横屏桌面影院控制栏 vs 手机端极简底部进度条 */}
          {isTheater ? (
            !cleanMode && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onMouseEnter={() => {
                  controlsHoveredRef.current = true;
                  setHudVisible(true);
                }}
                onMouseLeave={() => {
                  controlsHoveredRef.current = false;
                  wakeHud();
                }}
                className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
                  hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
                }`}
              >
                {/* 影院横屏进度条 */}
                {media?.media_type === "video" && duration > 0 && (
                  <div
                    ref={scrubRef}
                    onPointerDown={handleScrubPointerDown}
                    onPointerMove={handleScrubPointerMove}
                    onPointerUp={handleScrubPointerUp}
                    onPointerLeave={() => {
                      if (!isScrubbing) setHoverScrubTime(null);
                    }}
                    className="group/scrub relative mb-2.5 flex h-4 cursor-pointer items-center"
                  >
                    {(isScrubbing || hoverScrubTime !== null) && (
                      <div
                        style={{
                          left: `${Math.max(8, Math.min(92, hoverScrubPct * 100))}%`,
                        }}
                        className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded-full bg-black/85 px-2.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-lg backdrop-blur-md"
                      >
                        {formatTime(hoverScrubTime ?? currentTime)} / {formatTime(duration)}
                      </div>
                    )}
                    <div className="relative h-1 w-full overflow-visible rounded-full bg-white/25 transition-all duration-150 group-hover/scrub:h-1.5">
                      <div
                        style={{ width: `${bufferedRatio * 100}%` }}
                        className="absolute inset-y-0 left-0 rounded-full bg-white/35"
                      />
                      <div
                        style={{ width: `${progressPct}%` }}
                        className="absolute inset-y-0 left-0 rounded-full bg-[#FE2C55]"
                      />
                      <div
                        style={{ left: `${progressPct}%` }}
                        className={`absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-opacity ${
                          isScrubbing
                            ? "scale-110 opacity-100"
                            : "opacity-0 group-hover/scrub:opacity-100"
                        }`}
                      />
                    </div>
                  </div>
                )}

                {/* 影院横向操作条 */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={togglePlayPause}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 active:scale-95"
                      title={isPlaying ? "暂停 (Space)" : "播放 (Space)"}
                    >
                      {isPlaying ? (
                        <Pause className="h-4 w-4 fill-current" />
                      ) : (
                        <Play className="ml-0.5 h-4 w-4 fill-current" />
                      )}
                    </button>

                    {videos.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={goPrev}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white active:scale-95"
                          title="上一条 (↑ / W)"
                        >
                          <SkipBack className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={goNext}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white active:scale-95"
                          title="下一条 (↓ / S)"
                        >
                          <SkipForward className="h-4 w-4" />
                        </button>
                      </>
                    )}

                    {duration > 0 && (
                      <span className="ml-1 font-mono text-[11px] text-white/80">
                        {formatTime(currentTime)} / {formatTime(duration)}
                      </span>
                    )}

                    <div className="ml-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMuted((v) => !v)}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white"
                        title={muted ? "取消静音 (M)" : "静音 (M)"}
                      >
                        {muted || volume === 0 ? (
                          <VolumeX className="h-4 w-4 text-amber-300" />
                        ) : (
                          <Volume2 className="h-4 w-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setVolume(val);
                          setMuted(val === 0);
                        }}
                        className="h-1 w-20 cursor-pointer accent-dy-accent"
                        title="调节音量"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setActiveSheet((s) =>
                          s === "categories" ? null : "categories"
                        )
                      }
                      className={`inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] transition ${
                        currentVideoCategoryBadges.length > 0
                          ? "bg-dy-accent/25 text-white ring-1 ring-dy-accent/50"
                          : "bg-white/10 text-white/85 hover:bg-white/20"
                      }`}
                      title="编辑所属分类"
                    >
                      <Folder className="h-3.5 w-3.5" />
                      <span>
                        {currentVideoCategoryBadges.length > 0
                          ? currentVideoCategoryBadges[0].label
                          : "分类"}
                      </span>
                      {currentVideoCategoryBadges.length > 1 && (
                        <span className="opacity-75">
                          +{currentVideoCategoryBadges.length - 1}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveSheet((s) => (s === "tags" ? null : "tags"))
                      }
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] text-white/85 transition hover:bg-white/20"
                      title="标签与备注"
                    >
                      <Tag className="h-3 w-3" />
                      <span>标签</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => rotateMedia(90)}
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] transition ${
                        rotation !== 0
                          ? "bg-dy-accent/30 text-white ring-1 ring-dy-accent/55"
                          : "bg-white/10 text-white/85 hover:bg-white/20"
                      }`}
                      title={`旋转视频 90° (R / Shift+R)${rotation !== 0 ? ` · 当前 ${rotation}°` : ""}`}
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>{rotation !== 0 ? `${rotation}°` : "旋转"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={cycleSpeed}
                      className="flex h-7 items-center rounded-full bg-white/10 px-2.5 font-mono text-[11px] text-white/90 transition hover:bg-white/20"
                      title="播放倍速（长按画面或 → 键临时 2x）"
                    >
                      {playbackRate === 1 ? "1.0x" : `${playbackRate}x`}
                    </button>

                    <button
                      type="button"
                      onClick={() => setLoopSingle((v) => !v)}
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] transition ${
                        loopSingle
                          ? "bg-white/20 text-white"
                          : "bg-white/10 text-white/75 hover:bg-white/20"
                      }`}
                      title={loopSingle ? "当前：单条循环" : "当前：播完自动下一条"}
                    >
                      <Repeat className="h-3 w-3" />
                      <span>{loopSingle ? "循环" : "连播"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setFillMode((m) =>
                          m === "contain" ? "cover" : "contain"
                        )
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/85 transition hover:bg-white/20"
                      title={fillMode === "cover" ? "完整适应画面" : "铺满画面"}
                    >
                      {fillMode === "cover" ? (
                        <Minimize2 className="h-3.5 w-3.5" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveSheet((s) => (s === "more" ? null : "more"))
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/85 transition hover:bg-white/20"
                      title="更多操作"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            )
          ) : (
            media?.media_type === "video" &&
            duration > 0 && (
              <div
                ref={scrubRef}
                onPointerDown={handleScrubPointerDown}
                onPointerMove={handleScrubPointerMove}
                onPointerUp={handleScrubPointerUp}
                onPointerLeave={() => {
                  if (!isScrubbing) setHoverScrubTime(null);
                }}
                style={{ bottom: "var(--dpf-sab, 0px)", touchAction: "none" }}
                className="group/scrub absolute inset-x-0 z-30 flex h-7 cursor-pointer items-end px-3 pb-2"
              >
                {/* 悬停 / 拖拽时的时间气泡 */}
                {(isScrubbing || hoverScrubTime !== null) && (
                  <div
                    style={{
                      left: `${Math.max(12, Math.min(88, hoverScrubPct * 100))}%`,
                    }}
                    className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded-full bg-black/80 px-2.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-lg backdrop-blur-md"
                  >
                    {formatTime(hoverScrubTime ?? currentTime)} / {formatTime(duration)}
                  </div>
                )}

                <div className="relative h-[3px] w-full overflow-visible rounded-full bg-white/25 transition-all duration-150 group-hover/scrub:h-[6px]">
                  {/* 缓冲进度 */}
                  <div
                    style={{ width: `${bufferedRatio * 100}%` }}
                    className="absolute inset-y-0 left-0 rounded-full bg-white/35"
                  />
                  {/* 播放进度 */}
                  <div
                    style={{ width: `${progressPct}%` }}
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#FE2C55] to-white"
                  />
                  {/* 拖拽光点 */}
                  <div
                    style={{ left: `${progressPct}%` }}
                    className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)] transition-opacity ${
                      isScrubbing
                        ? "scale-110 opacity-100"
                        : "opacity-0 group-hover/scrub:opacity-100"
                    }`}
                  />
                </div>
              </div>
            )
          )}

          {/* 抽屉面板（影院模式靠右侧悬浮卡片，手机上下刷模式底部上滑抽屉） */}
          {activeSheet && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setActiveSheet(null)}
              className={`absolute inset-0 z-40 flex bg-black/50 backdrop-blur-[2px] ${
                isTheater
                  ? "items-end justify-end p-4"
                  : "flex-col justify-end"
              }`}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={
                  !isTheater
                    ? { paddingBottom: "calc(16px + var(--dpf-sab, 0px))" }
                    : undefined
                }
                className={`overflow-y-auto border border-white/15 bg-[#161823]/95 p-4 text-dy-text shadow-2xl backdrop-blur-xl ${
                  isTheater
                    ? "dpf-pop-in max-h-[80%] w-80 max-w-[92vw] rounded-2xl"
                    : "dpf-sheet-up max-h-[72%] rounded-t-3xl border-b-0 border-x-0"
                }`}
              >
                {!isTheater && (
                  <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
                )}

                {activeSheet === "categories" && (
                  <div>
                    <div className="mb-3 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                        <Folder className="h-3.5 w-3.5 text-dy-accent" />
                        归入分类分组
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSheet(null);
                          onOpenCategoryManager(null);
                        }}
                        className="text-[11px] font-medium text-dy-accent hover:underline"
                      >
                        新建 / 管理分组
                      </button>
                    </div>

                    {rootCategories.length === 0 ? (
                      <div className="py-5 text-center">
                        <p className="text-xs text-dy-muted">还没有创建任何分类</p>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSheet(null);
                            onOpenCategoryManager(null);
                          }}
                          className="mt-3 inline-flex items-center gap-1 rounded-full bg-dy-accent px-4 py-1.5 text-xs font-medium text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          去新建第一个分类
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2.5 pb-2">
                        {rootCategories.map((root) => {
                          const rootIncluded = getEffectiveCategoryVideoSet(
                            categories,
                            root.id
                          ).has(currentVideo.aweme_id);
                          const rootStyle = getCategoryColorStyle(root.color);
                          const children = getChildCategories(
                            categories,
                            root.id
                          );
                          return (
                            <div
                              key={root.id}
                              className="rounded-2xl border border-white/10 bg-white/[0.03] p-2.5"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  onToggleVideoInCategory(
                                    currentVideo.aweme_id,
                                    root.id
                                  )
                                }
                                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition active:scale-95 ${
                                  rootIncluded
                                    ? `${rootStyle.pillActive} font-medium`
                                    : "bg-dy-card text-dy-muted hover:text-white"
                                }`}
                              >
                                <span
                                  className={`h-2 w-2 rounded-full ${rootStyle.dot}`}
                                />
                                <span>{root.name}</span>
                                {rootIncluded && <Check className="h-3.5 w-3.5" />}
                              </button>

                              {children.length > 0 && (
                                <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-2">
                                  <CornerDownRight className="h-3 w-3 shrink-0 text-dy-muted/60" />
                                  {children.map((sub) => {
                                    const subIncluded = sub.video_ids.includes(
                                      currentVideo.aweme_id
                                    );
                                    const subStyle = getCategoryColorStyle(
                                      sub.color
                                    );
                                    return (
                                      <button
                                        key={sub.id}
                                        type="button"
                                        onClick={() =>
                                          onToggleVideoInCategory(
                                            currentVideo.aweme_id,
                                            sub.id
                                          )
                                        }
                                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] transition active:scale-95 ${
                                          subIncluded
                                            ? `${subStyle.pillActive} font-medium`
                                            : "bg-dy-bg/80 text-dy-muted hover:text-white"
                                        }`}
                                      >
                                        <span
                                          className={`h-1.5 w-1.5 rounded-full ${subStyle.dot}`}
                                        />
                                        <span>{sub.name}</span>
                                        {subIncluded && (
                                          <Check className="h-3 w-3" />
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
                  </div>
                )}

                {activeSheet === "tags" && (
                  <div className="space-y-4">
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <Tag className="h-3.5 w-3.5 text-dy-accent" />
                          快捷标签
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveSheet(null)}
                          className="rounded-lg p-1 text-dy-muted hover:text-white"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mb-2.5 flex flex-wrap gap-1.5">
                        {currentVideo.tags.length === 0 ? (
                          <span className="text-[11px] text-dy-muted">暂无标签</span>
                        ) : (
                          currentVideo.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] text-white"
                            >
                              #{tag}
                              <button
                                type="button"
                                onClick={() => handleRemoveTag(tag)}
                                className="text-white/70 hover:text-rose-300"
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
                        className="flex gap-1.5"
                      >
                        <input
                          type="text"
                          value={newTagInput}
                          onChange={(e) => setNewTagInput(e.target.value)}
                          placeholder="输入新标签按回车..."
                          className="min-w-0 flex-1 rounded-xl border border-dy-border bg-dy-bg px-3 py-1.5 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-xl bg-dy-accent px-3 text-white transition hover:bg-dy-accent/90"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </form>

                      {suggestedTags.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {suggestedTags.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => handleAddTag(tag)}
                              className="rounded-full border border-white/10 bg-dy-bg/80 px-2.5 py-0.5 text-[11px] text-dy-muted hover:border-dy-accent/60 hover:text-white"
                            >
                              +{tag}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border-t border-white/10 pt-3">
                      <label className="mb-1.5 block text-xs font-medium text-white">
                        个人备注
                      </label>
                      <textarea
                        rows={2}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        onBlur={handleSaveNote}
                        placeholder="写点备注（失焦自动保存）..."
                        className="w-full resize-none rounded-xl border border-dy-border bg-dy-bg p-2.5 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {activeSheet === "more" && (
                  <div className="space-y-1.5">
                    <div className="mb-2 flex items-center justify-between px-1">
                      <span className="font-mono text-[11px] text-dy-muted">
                        作品 ID：{currentVideo.aweme_id}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveSheet(null)}
                        className="rounded-lg p-1 text-dy-muted hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        rotateMedia(90);
                      }}
                      className="flex w-full items-center justify-between gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white hover:bg-dy-card"
                    >
                      <span className="flex items-center gap-2.5">
                        <RotateCw className="h-4 w-4 text-dy-accent" />
                        顺时针旋转画面 90° (R)
                      </span>
                      <span className="font-mono text-[11px] text-dy-muted">
                        {rotation}°
                      </span>
                    </button>
                    {!onAndroid && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSheet(null);
                          onChangePlayerMode(isTheater ? "feed" : "theater");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white hover:bg-dy-card"
                      >
                        {isTheater ? (
                          <Smartphone className="h-4 w-4 text-dy-accent" />
                        ) : (
                          <Monitor className="h-4 w-4 text-dy-accent" />
                        )}
                        {isTheater
                          ? "切换为紧凑手机竖屏上下刷"
                          : "切换为大屏横屏自适应播放"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSheet(null);
                        loadMediaForCurrent(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white hover:bg-dy-card"
                    >
                      <RefreshCw className="h-4 w-4 text-dy-accent" />
                      重新解析并刷新视频流
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        copyTextReliable(getDouyinVideoUrl(currentVideo.aweme_id))
                          .then((ok) => {
                            if (ok) onNotify("已复制作品链接");
                          })
                          .catch(() => {});
                        setActiveSheet(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white hover:bg-dy-card"
                    >
                      <Copy className="h-4 w-4 text-dy-muted" />
                      复制抖音作品链接
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSheet(null);
                        onOpenPlayerWindow(currentVideo);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white hover:bg-dy-card"
                    >
                      <ExternalLink className="h-4 w-4 text-dy-muted" />
                      {onAndroid ? "在内置浏览器打开原页" : "在独立抖音窗口打开原页"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 浏览器宽屏预览模式保留外侧上下按钮；桌面端紧凑手机窗口直接在顶部与手势切视频 */}
        {!inTauri && (
          <div className="ml-5 hidden flex-col items-center gap-3 sm:flex">
            <button
              type="button"
              onClick={goPrev}
              disabled={videos.length <= 1}
              className="flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/90 backdrop-blur-md transition hover:scale-105 hover:bg-white/15 active:scale-95 disabled:opacity-30"
              title="上一条 (↑ / W / 滚轮上滑)"
            >
              <ChevronUp className="h-6 w-6" />
            </button>

            <button
              type="button"
              onClick={goNext}
              disabled={videos.length <= 1}
              className="flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/90 backdrop-blur-md transition hover:scale-105 hover:bg-white/15 active:scale-95 disabled:opacity-30"
              title="下一条 (↓ / S / 滚轮下滑)"
            >
              <ChevronDown className="h-6 w-6" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
