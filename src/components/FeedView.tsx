import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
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
  Lock,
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
  Rewind,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Smartphone,
  Tag,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  copyTextReliable,
  getCachedVideoMedia,
  getSyncCachedVideoMedia,
  hideFeedPlayer,
  isAndroidApp,
  isTauriRuntime,
  listenAndroidOrientationChange,
  listenAndroidWarmupProgress,
  prefetchVideoBatch,
  ResolvedMedia,
  resolveCoverSrc,
  resolveVideoMedia,
  setKeepScreenOn,
  setScreenOrientation,
  setWindowMode,
  triggerHapticTick,
} from "../lib/tauriBridge";
import {
  CategoryItem,
  getCategoryColorStyle,
  getChildCategories,
  getEffectiveCategoryVideoSet,
  getPlatformLabel,
  getRawSourceId,
  getRootCategories,
  getVideoCategoryBadges,
  getVideoPlatform,
  getVideoSourceUrl,
  PlayerMode,
  VideoItem,
  VideoPlatform,
} from "../types/video";

/** 仿 B 站进度条常驻小电视图案指示器：实时标记当前进度，悬停/拖动时灵动放大倾角 */
const ProgressHeadEmblem: React.FC<{
  compact?: boolean;
  active?: boolean;
  dragDir?: -1 | 0 | 1;
  accent?: "douyin" | "heybox";
}> = ({ compact = false, active = false, dragDir = 0, accent = "douyin" }) => {
  const accentHex = accent === "heybox" ? "#5B8FF9" : "#FE2C55";
  const tiltClass =
    active && dragDir < 0
      ? "-rotate-12"
      : active && dragDir > 0
      ? "rotate-12"
      : "rotate-0";
  return (
    <span
      className={`pointer-events-none flex items-center justify-center transition-transform duration-150 ${tiltClass} ${
        active
          ? "scale-125 drop-shadow-[0_0_10px_rgba(254,44,85,0.85)]"
          : "scale-100 group-hover/scrub:scale-[1.15] drop-shadow-[0_1px_5px_rgba(0,0,0,0.92)]"
      }`}
    >
      <svg
        width={compact ? 18 : 22}
        height={compact ? 16 : 20}
        viewBox="0 0 24 22"
        fill="none"
        aria-hidden="true"
      >
        {/* 顶部小电视双天线 */}
        <path
          d="M7.2 2.1L10.3 5.4M16.8 2.1L13.7 5.4"
          stroke={active ? accentHex : "#FFFFFF"}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        {/* 小电视圆角机身 */}
        <rect
          x="2.2"
          y="5.2"
          width="19.6"
          height="14.2"
          rx="4.6"
          fill="#FFFFFF"
          stroke={accentHex}
          strokeWidth={active ? "2" : "1.5"}
        />
        {/* 屏幕底色 */}
        <rect
          x="4.8"
          y="7.8"
          width="14.4"
          height="9"
          rx="2.6"
          fill="#151826"
        />
        {/* 灵动表情（拖动时变成开心 ^ ^ 眼，平时为明亮双瞳） */}
        {active ? (
          <>
            <path
              d="M7.6 12.8L9.2 11.2L10.8 12.8"
              stroke={accentHex}
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M13.2 12.8L14.8 11.2L16.4 12.8"
              stroke={accentHex}
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <>
            <circle cx="9.2" cy="12.2" r="1.45" fill={accentHex} />
            <circle cx="14.8" cy="12.2" r="1.45" fill={accentHex} />
          </>
        )}
      </svg>
    </span>
  );
};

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
  onOpenLogin: (platform?: VideoPlatform) => void;
  onUpdateVideo: (
    awemeId: string,
    patch: Partial<Pick<VideoItem, "tags" | "note" | "badge" | "rotation">>
  ) => void;
  onRecordView: (awemeId: string) => void;
  onOpenPlayerWindow: (video: VideoItem) => void;
  onRequestDeleteVideo: (awemeId: string) => void;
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
  onRequestDeleteVideo,
  onNotify,
  backHandlerRef,
}) => {
  const inTauri = isTauriRuntime();
  const onAndroid = isAndroidApp();
  const [mobileLandscape, setMobileLandscape] = useState(false);
  const [landscapeLocked, setLandscapeLocked] = useState(false);
  const [lockBtnVisible, setLockBtnVisible] = useState(false);
  const lockTimerRef = useRef<number | null>(null);
  // D5：记录用户主动暂停意图，避免暂停后拖动进度条或快进快退触发 onCanPlay 强行恢复播放
  const userPausedRef = useRef(false);

  const isMobileLandscape = onAndroid && mobileLandscape;
  const isTheater = playerMode === "theater" && !onAndroid;
  const isCinemaLayout = isTheater || isMobileLandscape;
  const currentVideo = videos[currentIndex];

  // 影院横屏模式（含安卓横屏）HUD 自动隐藏状态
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
  // 触摸/鼠标长按变速：默认 2.0x，按住上滑 3.0x，按住下滑 1.5x
  const [mouseHoldSpeedRate, setMouseHoldSpeedRate] = useState<number | null>(
    null
  );
  const [rightKeyHoldSpeeding, setRightKeyHoldSpeeding] = useState(false);
  const activeHoldRate: number | null =
    mouseHoldSpeedRate !== null
      ? mouseHoldSpeedRate
      : rightKeyHoldSpeeding
      ? 2
      : null;

  // 横向手指拖拽快进/后退实时预览状态
  const [gestureSeek, setGestureSeek] = useState<{
    startTime: number;
    targetTime: number;
    duration: number;
    cancelled: boolean;
  } | null>(null);
  // 竖向滑动切集达到松手阈值时的轻提示
  const [swipeEdgeCue, setSwipeEdgeCue] = useState<"next" | "prev" | null>(null);
  // 底部抽屉下拉关闭实时位移
  const [sheetDragY, setSheetDragY] = useState(0);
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

  // 媒体流状态（优先同步命中前端缓存，避免切集首帧闪烁）
  const [media, setMedia] = useState<ResolvedMedia | null>(() =>
    currentVideo ? getSyncCachedVideoMedia(currentVideo.aweme_id) : null
  );
  const [nextPreloadMedia, setNextPreloadMedia] = useState<ResolvedMedia | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [showLoadingSpinner, setShowLoadingSpinner] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedRatio, setBufferedRatio] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPreviewTime, setScrubPreviewTime] = useState<number | null>(null);
  const [pendingSeekTime, setPendingSeekTime] = useState<number | null>(null);
  const [scrubDragDir, setScrubDragDir] = useState<-1 | 0 | 1>(0);
  const [scrubPrecision, setScrubPrecision] = useState<1 | 0.5 | 0.25>(1);
  const [scrubIsTouch, setScrubIsTouch] = useState(false);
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
  const hlsRef = useRef<Hls | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const phoneRef = useRef<HTMLDivElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const scrubStartTimeRef = useRef(0);
  const scrubLastXRef = useRef(0);
  const scrubPrevClientXRef = useRef(0);
  const scrubAnchorYRef = useRef(0);
  const scrubPrecisionRef = useRef<1 | 0.5 | 0.25>(1);
  const scrubWasFineRef = useRef(false);
  const scrubEdgeHapticRef = useRef<"none" | "start" | "end">("none");
  const scrubLatestTargetRef = useRef<number | null>(null);
  const wasPlayingBeforeScrubRef = useRef(false);
  const wasPlayingBeforeGestureSeekRef = useRef(false);
  const lastLiveSeekMsRef = useRef(0);
  const liveSeekTimerRef = useRef<number | null>(null);
  const pendingSeekTimerRef = useRef<number | null>(null);
  const sheetDragStartYRef = useRef<number | null>(null);
  const wheelLockRef = useRef(0);
  const recordedIdRef = useRef<string | null>(null);
  const retryCountRef = useRef(0);
  const resolveSeqRef = useRef(0);

  // 手势区分：单击 / 双击 / 长按变速（上拖 3x、下拖 1.5x） / 横向拖画面快进后退 / 竖向拖拽切视频
  const lastTapRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const gestureModeRef = useRef<
    "idle" | "hold_speed" | "seek" | "swipe_video" | "ignored_drag"
  >("idle");
  const dragStartXRef = useRef<number | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const swipeCrossedRef = useRef<"none" | "next" | "prev">("none");
  const lastPointerYRef = useRef<number>(0);
  const holdAnchorYRef = useRef<number>(0);
  const holdSpeedRateRef = useRef<number | null>(null);
  const seekStartXRef = useRef<number>(0);
  const seekStartTimeRef = useRef<number>(0);
  const seekTargetTimeRef = useRef<number | null>(null);
  const lockedTapStartRef = useRef<{ x: number; y: number } | null>(null);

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
  }, [currentVideo?.aweme_id, isTheater, isMobileLandscape]);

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

  const wakeLockBtn = useCallback((durationMs = 2800) => {
    setLockBtnVisible(true);
    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    lockTimerRef.current = window.setTimeout(() => {
      setLockBtnVisible(false);
      lockTimerRef.current = null;
    }, durationMs);
  }, []);

  const toggleMobileLandscape = useCallback(
    (forceNext?: boolean) => {
      if (!onAndroid) return;
      const next = forceNext !== undefined ? forceNext : !mobileLandscape;
      setMobileLandscape(next);
      setScreenOrientation(next ? "landscape" : "portrait").catch(() => {});
      setActiveSheet(null);
      setShowVolumeSlider(false);
      setLandscapeLocked(false);
      if (!next) {
        setLockBtnVisible(false);
        if (lockTimerRef.current) {
          window.clearTimeout(lockTimerRef.current);
          lockTimerRef.current = null;
        }
      } else {
        setCleanMode(false);
      }
      setHudVisible(true);
    },
    [onAndroid, mobileLandscape]
  );

  // D11：从安卓横屏跳转二级弹窗或内置抖音浏览器前，自动先恢复竖屏
  const exitLandscapeIfNeeded = useCallback(() => {
    if (onAndroid && mobileLandscape) {
      toggleMobileLandscape(false);
    }
  }, [onAndroid, mobileLandscape, toggleMobileLandscape]);

  const toggleLandscapeLock = useCallback(() => {
    const next = !landscapeLocked;
    setLandscapeLocked(next);
    triggerHapticTick();
    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    if (next) {
      // 点击锁直接清屏：立即隐藏顶/底控栏与锁图标本身，无多余提示与背景遮挡
      setActiveSheet(null);
      setShowVolumeSlider(false);
      setHudVisible(false);
      setLockBtnVisible(false);
      if (hudTimerRef.current) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
    } else {
      setLockBtnVisible(false);
      setHudVisible(true);
    }
  }, [landscapeLocked]);

  // 监听原生屏幕方向回调（支持传感器旋转横屏左右切换）
  useEffect(() => {
    if (!onAndroid) return;
    return listenAndroidOrientationChange((isLand) => {
      setMobileLandscape(isLand);
      if (!isLand) {
        setLandscapeLocked(false);
        setLockBtnVisible(false);
      }
    });
  }, [onAndroid]);

  const wakeHud = useCallback(() => {
    if (isMobileLandscape && landscapeLocked) {
      wakeLockBtn(2800);
      return;
    }
    setHudVisible(true);
    if (hudTimerRef.current) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (!isCinemaLayout) return;
    hudTimerRef.current = window.setTimeout(() => {
      if (!controlsHoveredRef.current && !scrubbingRef.current) {
        setHudVisible(false);
      }
    }, isMobileLandscape ? 3000 : 2400);
  }, [isCinemaLayout, isMobileLandscape, landscapeLocked, wakeLockBtn]);

  useEffect(() => {
    if (!isCinemaLayout) {
      setHudVisible(true);
      return;
    }
    if (isMobileLandscape && landscapeLocked) {
      setHudVisible(false);
      return;
    }
    if (!isPlaying || isScrubbing || activeSheet || mediaError || isResolving) {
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
  }, [
    isCinemaLayout,
    isMobileLandscape,
    landscapeLocked,
    isPlaying,
    isScrubbing,
    activeSheet,
    mediaError,
    isResolving,
    wakeHud,
  ]);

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

  const triggerNeighborPrefetch = useCallback(
    (anchorIndex: number, anchorId: string) => {
      if (!inTauri || videos.length <= 1) return;
      const offsets = onAndroid ? [1, 2, 3, -1] : [1];
      const ids: string[] = [];
      for (const offset of offsets) {
        const idx = (anchorIndex + offset + videos.length) % videos.length;
        const vid = videos[idx];
        if (vid && vid.aweme_id !== anchorId && !ids.includes(vid.aweme_id)) {
          ids.push(vid.aweme_id);
        }
      }
      if (ids.length > 0) {
        prefetchVideoBatch(ids).catch(() => {});
      }
    },
    [inTauri, onAndroid, videos]
  );

  // 解析当前视频流（命中内存缓存时同步切入并保留预挂载的 <video> 解码实例）
  const loadMediaForCurrent = useCallback(
    (forceRefresh = false) => {
      if (!currentVideo || !inTauri) return;
      const targetId = currentVideo.aweme_id;
      const seq = ++resolveSeqRef.current;
      const syncHit = forceRefresh ? null : getSyncCachedVideoMedia(targetId);

      setMediaError(null);
      setCurrentTime(0);
      setDuration(0);
      setBufferedRatio(0);
      setSlideImgIndex(0);

      if (syncHit) {
        setMedia(syncHit);
        setIsResolving(false);
        if (syncHit.width > 0 && syncHit.height > 0) {
          fitWindowToMediaDims(syncHit.width, syncHit.height);
        }
        if (syncHit.media_type === "images") {
          setVideoReady(true);
          setIsPlaying(true);
        } else {
          const existingEl = videoRef.current;
          const alreadyDecoded =
            !!existingEl &&
            existingEl.dataset.awemeId === targetId &&
            existingEl.readyState >= 2;
          setVideoReady(alreadyDecoded);
        }
        triggerNeighborPrefetch(currentIndex, targetId);
        return;
      }

      if (forceRefresh) {
        setMedia(null);
      }
      setIsResolving(true);
      setVideoReady(false);

      resolveVideoMedia(targetId, forceRefresh)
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
          triggerNeighborPrefetch(currentIndex, targetId);
        })
        .catch((err) => {
          if (resolveSeqRef.current !== seq) return;
          setIsResolving(false);
          setMedia(null);
          const msg = err instanceof Error ? err.message : String(err);
          setMediaError(msg.replace(/^Error:\s*/i, ""));
        });
    },
    [currentVideo?.aweme_id, inTauri, currentIndex, triggerNeighborPrefetch]
  );

  // 当前视频已首帧就绪后，静默将下一条已预热好的视频挂入隐藏预解码槽（最多保持 1 个隐藏槽防止 MediaCodec 紧张）
  useEffect(() => {
    if (!onAndroid || !inTauri || !currentVideo || !videoReady || videos.length <= 1 || randomNext) {
      if (!currentVideo || videos.length <= 1) setNextPreloadMedia(null);
      return;
    }
    const nextVid = videos[(currentIndex + 1) % videos.length];
    if (!nextVid || nextVid.aweme_id === currentVideo.aweme_id) {
      setNextPreloadMedia(null);
      return;
    }
    const nextId = nextVid.aweme_id;
    let cancelled = false;

    const applyCandidate = (res: ResolvedMedia | null) => {
      if (cancelled || !res || res.aweme_id !== nextId) return false;
      if (res.media_type === "images") {
        res.image_urls.slice(0, 2).forEach((u) => {
          const img = new Image();
          img.src = u;
        });
        setNextPreloadMedia(null);
        return true;
      }
      if (res.media_type === "video" && res.stream_url) {
        setNextPreloadMedia((prev) =>
          prev?.aweme_id === res.aweme_id && prev.stream_url === res.stream_url
            ? prev
            : res
        );
        return true;
      }
      return false;
    };

    const syncNext = getSyncCachedVideoMedia(nextId);
    if (applyCandidate(syncNext)) {
      return;
    }
    setNextPreloadMedia((prev) => (prev?.aweme_id === nextId ? prev : null));

    const checkNative = () => {
      getCachedVideoMedia(nextId)
        .then((res) => {
          applyCandidate(res);
        })
        .catch(() => {});
    };

    checkNative();
    const unlistenWarmup = listenAndroidWarmupProgress(() => {
      if (!cancelled) checkNative();
    });
    const timer = window.setInterval(checkNative, 1200);
    return () => {
      cancelled = true;
      unlistenWarmup();
      window.clearInterval(timer);
    };
  }, [onAndroid, inTauri, currentVideo?.aweme_id, currentIndex, videoReady, videos, randomNext]);

  // 延迟 180ms 才显示「正在解析/缓冲」浮标，已预热秒开的视频完全不闪 loading
  const isWaitingMedia =
    isResolving || (media?.media_type === "video" && !videoReady && !mediaError);
  useEffect(() => {
    if (!isWaitingMedia) {
      setShowLoadingSpinner(false);
      return;
    }
    const t = window.setTimeout(() => setShowLoadingSpinner(true), 180);
    return () => window.clearTimeout(t);
  }, [isWaitingMedia, currentVideo?.aweme_id]);

  // 当前作品切换时初始化状态与触发解析（延迟 500ms 记录观看次数，避免快速滚动时频繁写盘）
  useEffect(() => {
    if (!currentVideo) return;
    const targetId = currentVideo.aweme_id;
    const syncHit = getSyncCachedVideoMedia(targetId);
    retryCountRef.current = 0;
    userPausedRef.current = false;
    rawMediaDimsRef.current = null;
    const savedRot = ((currentVideo.rotation ?? 0) % 360 + 360) % 360;
    rotationRef.current = savedRot;
    setRotation(savedRot);
    if (!syncHit) {
      setMedia(null);
    }
    setTitleExpanded(false);
    setActiveSheet(null);
    setNewTagInput("");
    setNoteDraft(currentVideo.note || "");

    // 切集时重置长按倍速与手势拖拽状态，避免切集后残留
    if (rightHoldTimerRef.current) {
      window.clearTimeout(rightHoldTimerRef.current);
      rightHoldTimerRef.current = null;
    }
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (liveSeekTimerRef.current) {
      window.clearTimeout(liveSeekTimerRef.current);
      liveSeekTimerRef.current = null;
    }
    if (pendingSeekTimerRef.current) {
      window.clearTimeout(pendingSeekTimerRef.current);
      pendingSeekTimerRef.current = null;
    }
    rightKeyDownRef.current = false;
    rightHoldActiveRef.current = false;
    holdSpeedRateRef.current = null;
    gestureModeRef.current = "idle";
    seekTargetTimeRef.current = null;
    wasPlayingBeforeGestureSeekRef.current = false;
    swipeCrossedRef.current = "none";
    scrubbingRef.current = false;
    scrubLatestTargetRef.current = null;
    scrubPrecisionRef.current = 1;
    scrubWasFineRef.current = false;
    scrubEdgeHapticRef.current = "none";
    setIsScrubbing(false);
    setScrubPreviewTime(null);
    setPendingSeekTime(null);
    setScrubDragDir(0);
    setScrubPrecision(1);
    setScrubIsTouch(false);
    setHoverScrubTime(null);
    setRightKeyHoldSpeeding(false);
    setMouseHoldSpeedRate(null);
    setGestureSeek(null);
    setSwipeEdgeCue(null);
    setSheetDragY(0);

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

  // Android 生命周期钩子：切后台自动暂停媒体，播放中保持屏幕常亮，退出播放自动恢复竖屏
  useEffect(() => {
    window.__DPF_PAUSE_MEDIA__ = () => {
      userPausedRef.current = true;
      videoRef.current?.pause();
      audioRef.current?.pause();
    };
    return () => {
      delete window.__DPF_PAUSE_MEDIA__;
      if (lockTimerRef.current) window.clearTimeout(lockTimerRef.current);
      if (singleTapTimerRef.current) window.clearTimeout(singleTapTimerRef.current);
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      if (liveSeekTimerRef.current) window.clearTimeout(liveSeekTimerRef.current);
      if (pendingSeekTimerRef.current) window.clearTimeout(pendingSeekTimerRef.current);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setKeepScreenOn(false).catch(() => {});
      setScreenOrientation("portrait").catch(() => {});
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
      if (isMobileLandscape) {
        if (landscapeLocked) {
          wakeLockBtn(2800);
          return true;
        }
        toggleMobileLandscape(false);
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
  }, [
    backHandlerRef,
    activeSheet,
    showVolumeSlider,
    isMobileLandscape,
    landscapeLocked,
    wakeLockBtn,
    toggleMobileLandscape,
    cleanMode,
  ]);

  // 同步音量、静音与倍速到原生 <video> / <audio>
  const effectiveRate = activeHoldRate ?? playbackRate;

  const isCurrentMediaHls = Boolean(
    media?.media_type === "video" &&
      media.stream_url &&
      (media.stream_format === "hls" || /\.m3u8(\?|$)/i.test(media.stream_url))
  );

  // 为小黑盒等 HLS (.m3u8) 视频流自动挂载 hls.js（普通 MP4 仍走零开销原生 <video>）
  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    const v = videoRef.current;
    if (
      !v ||
      !currentVideo ||
      !isCurrentMediaHls ||
      !media?.stream_url ||
      media.aweme_id !== currentVideo.aweme_id
    ) {
      return;
    }

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        maxBufferLength: 30,
      });
      hlsRef.current = hls;
      let recoveredMediaOnce = false;
      hls.loadSource(media.stream_url);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!isObstructed && !userPausedRef.current) {
          v.play().catch(() => {
            if (!v.muted) {
              setMuted(true);
              v.muted = true;
              v.play().catch(() => {});
            }
          });
        }
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMediaOnce) {
          recoveredMediaOnce = true;
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
        if (retryCountRef.current < 1) {
          retryCountRef.current += 1;
          loadMediaForCurrent(true);
        } else {
          setMediaError("视频流播放失败，可能小黑盒登录态失效或视频地址过期，可点刷新或重新登录");
        }
      });
      return () => {
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      };
    } else if (v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = media.stream_url;
    }
  }, [currentVideo?.aweme_id, media?.aweme_id, media?.stream_url, isCurrentMediaHls]);

  // 当预解码好的下一条 <video> 晋升为当前条时，直接读取元数据并零延迟起播
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !currentVideo || media?.media_type !== "video" || !media.stream_url) {
      return;
    }
    if (v.dataset.awemeId !== currentVideo.aweme_id) return;
    v.muted = muted;
    v.volume = volume;
    v.playbackRate = effectiveRate;
    v.loop = loopSingle;
    if (v.readyState >= 1) {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        setDuration(v.duration);
      }
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        fitWindowToMediaDims(v.videoWidth, v.videoHeight);
      }
    }
    if (v.readyState >= 2) {
      setVideoReady(true);
    }
    if (!isObstructed && !userPausedRef.current && !scrubbingRef.current && v.paused && !isCurrentMediaHls) {
      v.play().catch(() => {
        if (!v.muted) {
          setMuted(true);
          v.muted = true;
          v.play().catch(() => {});
        }
      });
    }
  }, [currentVideo?.aweme_id, media?.aweme_id, media?.stream_url, media?.media_type, isObstructed, isCurrentMediaHls]);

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
      userPausedRef.current = false;
      v.play().catch(() => {});
    } else {
      userPausedRef.current = true;
      v.pause();
    }
  }, [media?.media_type]);

  // 锁定目标进度直至解码器触发 onSeeked（杜绝松手后进度图案瞬间回弹）
  const lockPendingSeek = useCallback((targetTime: number) => {
    setPendingSeekTime(targetTime);
    if (pendingSeekTimerRef.current) {
      window.clearTimeout(pendingSeekTimerRef.current);
    }
    pendingSeekTimerRef.current = window.setTimeout(() => {
      pendingSeekTimerRef.current = null;
      setPendingSeekTime(null);
    }, 450);
  }, []);

  const seekBy = useCallback((deltaSec: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    const next = Math.max(0, Math.min(v.duration, v.currentTime + deltaSec));
    lockPendingSeek(next);
    v.currentTime = next;
    setCurrentTime(next);
  }, [lockPendingSeek]);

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

  // 统一指针手势状态机：
  // 1) 横屏锁屏态：屏蔽误触，轻点仅唤醒左侧锁图标
  // 2) 长按 320ms 触发 2.0x 倍速，按住往上拖切 3.0x、往下拖切 1.5x，松开恢复原倍速
  // 3) 横向拖画面：实时快进 / 后退进度预览，松手精准跳转
  // 4) 竖屏竖向拖拽：上下切换上一条 / 下一条视频
  // 5) 点击：横屏下双击暂停/播放、单击显隐控栏；竖屏下单击暂停/播放、双击红心收藏
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || activeSheet) return;

    if (isMobileLandscape && landscapeLocked) {
      lockedTapStartRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略部分环境不支持 pointerCapture 的情况
    }

    gestureModeRef.current = "idle";
    dragStartXRef.current = e.clientX;
    dragStartYRef.current = e.clientY;
    dragStartTimeRef.current = performance.now();
    swipeCrossedRef.current = "none";
    lastPointerYRef.current = e.clientY;
    holdAnchorYRef.current = e.clientY;
    holdSpeedRateRef.current = null;
    seekTargetTimeRef.current = null;
    wasPlayingBeforeGestureSeekRef.current = false;
    setSwipeEdgeCue(null);

    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      const v = videoRef.current;
      if (
        gestureModeRef.current === "idle" &&
        media?.media_type === "video" &&
        v &&
        !v.paused
      ) {
        gestureModeRef.current = "hold_speed";
        holdAnchorYRef.current = lastPointerYRef.current;
        holdSpeedRateRef.current = 2;
        setMouseHoldSpeedRate(2);
        triggerHapticTick();
      }
    }, 320);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    lastPointerYRef.current = e.clientY;

    if (isMobileLandscape && landscapeLocked) {
      return;
    }
    if (dragStartXRef.current === null || dragStartYRef.current === null) {
      return;
    }

    // 已进入长按变速态：带滞回防抖的 3.0x（上拖）/ 2.0x（居中）/ 1.5x（下拖）
    if (gestureModeRef.current === "hold_speed") {
      const holdDy = e.clientY - holdAnchorYRef.current;
      const curRate = holdSpeedRateRef.current ?? 2;
      let nextRate = curRate;
      if (curRate === 2) {
        if (holdDy <= -38) nextRate = 3;
        else if (holdDy >= 38) nextRate = 1.5;
      } else if (curRate === 3) {
        if (holdDy >= -24) nextRate = 2;
      } else if (curRate === 1.5) {
        if (holdDy <= 24) nextRate = 2;
      }
      if (nextRate !== holdSpeedRateRef.current) {
        holdSpeedRateRef.current = nextRate;
        setMouseHoldSpeedRate(nextRate);
        triggerHapticTick();
      }
      return;
    }

    const dx = e.clientX - dragStartXRef.current;
    const dy = e.clientY - dragStartYRef.current;

    // 尚未锁定手势轴时，超过 13px 死区立即取消长按计时器并判定横向快进 vs 竖向切集
    if (gestureModeRef.current === "idle") {
      if (Math.hypot(dx, dy) < 13) return;
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }

      const v = videoRef.current;
      const canHorizontalSeek =
        media?.media_type === "video" &&
        !!v &&
        Number.isFinite(v.duration) &&
        v.duration > 0;

      if (Math.abs(dx) >= Math.abs(dy) * 1.15 && canHorizontalSeek && v) {
        gestureModeRef.current = "seek";
        seekStartXRef.current = e.clientX;
        seekStartTimeRef.current = v.currentTime;
        seekTargetTimeRef.current = v.currentTime;
        wasPlayingBeforeGestureSeekRef.current = !v.paused;
        if (!v.paused) {
          v.pause();
        }
        triggerHapticTick();
        setGestureSeek({
          startTime: v.currentTime,
          targetTime: v.currentTime,
          duration: v.duration,
          cancelled: true,
        });
      } else if (!isMobileLandscape) {
        gestureModeRef.current = "swipe_video";
      } else {
        gestureModeRef.current = "ignored_drag";
      }
    }

    if (gestureModeRef.current === "seek") {
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const stageW = Math.max(stageSize.w || window.innerWidth || 360, 240);
      // 按视频时长自适应横向拖拽灵敏度：短视频全屏即全长，中长视频细腻可控
      const fullSpanSec =
        v.duration <= 30
          ? v.duration
          : v.duration <= 180
          ? Math.min(v.duration, Math.max(45, v.duration * 0.55))
          : Math.min(180, v.duration * 0.35);
      const deltaSec = ((e.clientX - seekStartXRef.current) / stageW) * fullSpanSec;
      const targetTime = Math.max(
        0,
        Math.min(v.duration, seekStartTimeRef.current + deltaSec)
      );
      const cancelled = Math.abs(targetTime - seekStartTimeRef.current) < 0.4;
      seekTargetTimeRef.current = targetTime;
      setGestureSeek({
        startTime: seekStartTimeRef.current,
        targetTime,
        duration: v.duration,
        cancelled,
      });
      scheduleLivePreviewSeek(targetTime);
      return;
    }

    if (gestureModeRef.current === "swipe_video") {
      // 橡皮筋阻尼跟手位移 + 速度感知阈值震动反馈
      const absDy = Math.abs(dy);
      const sign = dy < 0 ? -1 : 1;
      const damped =
        videos.length > 1
          ? sign * Math.min(132, Math.pow(absDy, 0.86) * 1.18)
          : sign * Math.min(48, Math.pow(absDy, 0.72) * 0.85);
      setDragOffsetY(damped);

      if (videos.length > 1) {
        const dt = Math.max(16, performance.now() - dragStartTimeRef.current);
        const vy = absDy / dt;
        const ready = absDy >= 58 || (absDy >= 28 && vy >= 0.38);
        const nextCue: "next" | "prev" | null = ready
          ? dy < 0
            ? "next"
            : "prev"
          : null;
        const nextCrossed = nextCue ?? "none";
        if (nextCrossed !== swipeCrossedRef.current) {
          swipeCrossedRef.current = nextCrossed;
          if (nextCrossed !== "none") triggerHapticTick();
          setSwipeEdgeCue(nextCue);
        }
      }
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if (isMobileLandscape && landscapeLocked) {
      const start = lockedTapStartRef.current;
      lockedTapStartRef.current = null;
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 18) {
        wakeLockBtn(2800);
      }
      return;
    }

    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // 忽略
    }

    const mode = gestureModeRef.current;
    const startY = dragStartYRef.current;
    const elapsedMs = Math.max(16, performance.now() - dragStartTimeRef.current);
    gestureModeRef.current = "idle";
    dragStartXRef.current = null;
    dragStartYRef.current = null;
    swipeCrossedRef.current = "none";
    setSwipeEdgeCue(null);

    if (mode === "hold_speed") {
      holdSpeedRateRef.current = null;
      setMouseHoldSpeedRate(null);
      setDragOffsetY(0);
      return;
    }

    if (mode === "seek") {
      if (liveSeekTimerRef.current) {
        window.clearTimeout(liveSeekTimerRef.current);
        liveSeekTimerRef.current = null;
      }
      const target = seekTargetTimeRef.current;
      const startTime = seekStartTimeRef.current;
      const shouldResume = wasPlayingBeforeGestureSeekRef.current;
      seekTargetTimeRef.current = null;
      wasPlayingBeforeGestureSeekRef.current = false;
      setGestureSeek(null);
      const v = videoRef.current;
      if (target !== null && v && Number.isFinite(v.duration) && v.duration > 0) {
        const finalTime =
          Math.abs(target - startTime) < 0.4 ? startTime : target;
        lockPendingSeek(finalTime);
        v.currentTime = finalTime;
        setCurrentTime(finalTime);
      }
      if (shouldResume && v && !userPausedRef.current && !isObstructed) {
        v.play().catch(() => {});
      }
      return;
    }

    if (mode === "swipe_video") {
      const dy = startY !== null ? e.clientY - startY : 0;
      const absDy = Math.abs(dy);
      const vy = absDy / elapsedMs;
      setDragOffsetY(0);
      if (videos.length > 1 && (absDy >= 58 || (absDy >= 24 && vy >= 0.36))) {
        if (dy < 0) goNext();
        else goPrev();
      }
      return;
    }

    if (mode === "ignored_drag") {
      setDragOffsetY(0);
      return;
    }

    setDragOffsetY(0);

    // 区分单击 vs 双击：
    // 横屏状态下双击才会暂停/播放，单击仅切换控栏显隐；竖屏下单击暂停、双击红心
    const now = Date.now();
    if (now - lastTapRef.current < 270) {
      lastTapRef.current = 0;
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (isMobileLandscape) {
        togglePlayPause();
      } else {
        spawnHeart(e.clientX, e.clientY);
      }
    } else {
      lastTapRef.current = now;
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      singleTapTimerRef.current = window.setTimeout(() => {
        singleTapTimerRef.current = null;
        if (isMobileLandscape) {
          setHudVisible((prev) => {
            const next = !prev;
            if (next) {
              wakeHud();
            } else if (hudTimerRef.current) {
              window.clearTimeout(hudTimerRef.current);
              hudTimerRef.current = null;
            }
            return next;
          });
        } else {
          togglePlayPause();
        }
      }, 240);
    }
  };

  const handleStagePointerCancel = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (liveSeekTimerRef.current) {
      window.clearTimeout(liveSeekTimerRef.current);
      liveSeekTimerRef.current = null;
    }
    const wasSeek = gestureModeRef.current === "seek";
    const shouldResume = wasPlayingBeforeGestureSeekRef.current;
    gestureModeRef.current = "idle";
    dragStartXRef.current = null;
    dragStartYRef.current = null;
    holdSpeedRateRef.current = null;
    seekTargetTimeRef.current = null;
    wasPlayingBeforeGestureSeekRef.current = false;
    swipeCrossedRef.current = "none";
    lockedTapStartRef.current = null;
    setMouseHoldSpeedRate(null);
    setGestureSeek(null);
    setSwipeEdgeCue(null);
    setDragOffsetY(0);
    if (wasSeek && shouldResume && videoRef.current && !userPausedRef.current && !isObstructed) {
      videoRef.current.play().catch(() => {});
    }
  };

  // 根据进度轨道精确像素位置计算百分比（剥离外层点击热区 padding，左右端点 100% 对齐）
  const computeScrubPoint = (clientX: number): { pct: number; time: number; width: number; totalDur: number } | null => {
    const track = scrubTrackRef.current;
    const v = videoRef.current;
    const totalDur =
      v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
    if (!track || !Number.isFinite(totalDur) || totalDur <= 0) return null;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return { pct, time: pct * totalDur, width: rect.width, totalDur };
  };

  // 拖动期间节流预览解码帧（每 ~115ms 最多 seek 一次，避免高频移动击穿解码器与代理）
  const scheduleLivePreviewSeek = (targetTime: number) => {
    const applyPreview = (t: number) => {
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const clamped = Math.max(0, Math.min(v.duration, t));
      lastLiveSeekMsRef.current = performance.now();
      try {
        if (typeof (v as HTMLVideoElement & { fastSeek?: (time: number) => void }).fastSeek === "function") {
          (v as HTMLVideoElement & { fastSeek: (time: number) => void }).fastSeek(clamped);
        } else {
          v.currentTime = clamped;
        }
      } catch {
        v.currentTime = clamped;
      }
    };

    const elapsed = performance.now() - lastLiveSeekMsRef.current;
    if (liveSeekTimerRef.current) {
      window.clearTimeout(liveSeekTimerRef.current);
      liveSeekTimerRef.current = null;
    }
    if (elapsed >= 115) {
      applyPreview(targetTime);
    } else {
      liveSeekTimerRef.current = window.setTimeout(() => {
        liveSeekTimerRef.current = null;
        const latest = scrubbingRef.current
          ? scrubLatestTargetRef.current
          : gestureModeRef.current === "seek"
          ? seekTargetTimeRef.current
          : null;
        if (latest !== null) {
          applyPreview(latest);
        }
      }, Math.max(40, 115 - elapsed));
    }
  };

  const finishScrub = (commitExact: boolean) => {
    if (liveSeekTimerRef.current) {
      window.clearTimeout(liveSeekTimerRef.current);
      liveSeekTimerRef.current = null;
    }
    const finalTarget = scrubLatestTargetRef.current;
    const shouldResume = wasPlayingBeforeScrubRef.current;
    scrubbingRef.current = false;
    scrubLatestTargetRef.current = null;
    wasPlayingBeforeScrubRef.current = false;
    scrubPrecisionRef.current = 1;
    scrubWasFineRef.current = false;
    scrubEdgeHapticRef.current = "none";
    setIsScrubbing(false);
    setScrubPreviewTime(null);
    setScrubDragDir(0);
    setScrubPrecision(1);
    setScrubIsTouch(false);
    setHoverScrubTime(null);

    const v = videoRef.current;
    if (commitExact && finalTarget !== null && v && Number.isFinite(v.duration) && v.duration > 0) {
      const clamped = Math.max(0, Math.min(v.duration, finalTarget));
      lockPendingSeek(clamped);
      v.currentTime = clamped;
      setCurrentTime(clamped);
    }
    if (shouldResume && v && !userPausedRef.current && !isObstructed) {
      v.play().catch(() => {});
    }
    wakeHud();
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略
    }
    const point = computeScrubPoint(e.clientX);
    if (!point) return;

    const v = videoRef.current;
    const isTouch = e.pointerType === "touch";
    scrubbingRef.current = true;
    scrubStartTimeRef.current = v ? v.currentTime : currentTime;
    scrubLastXRef.current = e.clientX;
    scrubPrevClientXRef.current = e.clientX;
    scrubAnchorYRef.current = e.clientY;
    scrubPrecisionRef.current = 1;
    scrubWasFineRef.current = false;
    scrubEdgeHapticRef.current = "none";
    scrubLatestTargetRef.current = point.time;
    wasPlayingBeforeScrubRef.current = Boolean(v && !v.paused);

    if (isTouch) {
      triggerHapticTick();
    }

    // 拖动期间静默暂停解码播放，避免声音断续爆音并与拖拽光标抢进度
    if (v && !v.paused) {
      v.pause();
    }

    setPendingSeekTime(null);
    setIsScrubbing(true);
    setScrubIsTouch(isTouch);
    setScrubPrecision(1);
    setScrubDragDir(0);
    setScrubPreviewTime(point.time);
    setHoverScrubPct(point.pct);
    setHoverScrubTime(point.time);
    scheduleLivePreviewSeek(point.time);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const point = computeScrubPoint(e.clientX);
    if (!point) return;

    if (!scrubbingRef.current) {
      setHoverScrubPct(point.pct);
      setHoverScrubTime(point.time);
      return;
    }

    // 拖动进度条时按住向上抬指即可无级切换 0.5x 精细 / 0.25x 逐帧微调（带滞回防抖）
    const liftPx = scrubAnchorYRef.current - e.clientY;
    const curPrec = scrubPrecisionRef.current;
    let nextPrec: 1 | 0.5 | 0.25 = curPrec;
    if (curPrec === 1) {
      if (liftPx >= 104) nextPrec = 0.25;
      else if (liftPx >= 46) nextPrec = 0.5;
    } else if (curPrec === 0.5) {
      if (liftPx >= 104) nextPrec = 0.25;
      else if (liftPx <= 32) nextPrec = 1;
    } else {
      if (liftPx <= 32) nextPrec = 1;
      else if (liftPx <= 88) nextPrec = 0.5;
    }

    if (nextPrec !== curPrec) {
      scrubPrecisionRef.current = nextPrec;
      if (nextPrec < 1) scrubWasFineRef.current = true;
      setScrubPrecision(nextPrec);
      triggerHapticTick();
    }

    const stepDx = e.clientX - scrubPrevClientXRef.current;
    scrubPrevClientXRef.current = e.clientX;

    let targetTime: number;
    if (nextPrec < 1 || scrubWasFineRef.current) {
      const baseTime = scrubLatestTargetRef.current ?? point.time;
      const deltaTime = (stepDx / point.width) * point.totalDur * nextPrec;
      targetTime = Math.max(0, Math.min(point.totalDur, baseTime + deltaTime));
    } else {
      targetTime = point.time;
    }

    // 碰触 00:00 或片尾边界时给予单次轻震动反馈
    if (targetTime <= 0.05) {
      if (scrubEdgeHapticRef.current !== "start") {
        scrubEdgeHapticRef.current = "start";
        triggerHapticTick();
      }
    } else if (targetTime >= point.totalDur - 0.05) {
      if (scrubEdgeHapticRef.current !== "end") {
        scrubEdgeHapticRef.current = "end";
        triggerHapticTick();
      }
    } else {
      scrubEdgeHapticRef.current = "none";
    }

    const dirDx = e.clientX - scrubLastXRef.current;
    if (Math.abs(dirDx) >= 2) {
      setScrubDragDir(dirDx > 0 ? 1 : -1);
      scrubLastXRef.current = e.clientX;
    }

    const targetPct = point.totalDur > 0 ? targetTime / point.totalDur : 0;
    scrubLatestTargetRef.current = targetTime;
    setHoverScrubPct(targetPct);
    setHoverScrubTime(targetTime);
    setScrubPreviewTime(targetTime);
    scheduleLivePreviewSeek(targetTime);
  };

  const handleScrubPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // 忽略
    }
    if (scrubbingRef.current) {
      if (!scrubWasFineRef.current && scrubPrecisionRef.current === 1) {
        const point = computeScrubPoint(e.clientX);
        if (point) scrubLatestTargetRef.current = point.time;
      }
      finishScrub(true);
    }
  };

  const handleScrubPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (scrubbingRef.current) {
      finishScrub(true);
    }
  };

  const handleVideoError = () => {
    if (!currentVideo) return;
    if (retryCountRef.current < 1) {
      retryCountRef.current += 1;
      loadMediaForCurrent(true);
      return;
    }
    const platName = getPlatformLabel(getVideoPlatform(currentVideo));
    setMediaError(`视频流播放失败，可能链接已过期或${platName}登录态失效，可点刷新或重新登录`);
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
  const currentPlatform = getVideoPlatform(currentVideo);
  const currentPlatformLabel = getPlatformLabel(currentPlatform);
  const displayTime =
    scrubPreviewTime !== null
      ? scrubPreviewTime
      : gestureSeek
      ? gestureSeek.targetTime
      : pendingSeekTime !== null
      ? pendingSeekTime
      : currentTime;
  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  const scrubDeltaSec =
    scrubPreviewTime !== null ? scrubPreviewTime - scrubStartTimeRef.current : 0;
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
          {/* 视频 / 图文主画布（常驻挂载以复用预解码的下一条 <video> 实例，上下刷实现零重建秒开） */}
          <div
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerCancel}
            onContextMenu={(e) => e.preventDefault()}
            className="dpf-touch-stage relative h-full w-full cursor-pointer overflow-hidden bg-black"
          >
            {/* 可旋转媒体承载层（仅旋转画面本身，保证所有操作控件始终正向） */}
            <div style={rotatedMediaStyle} className="relative bg-black">
              {/* 底层封面占位图：仅在视频首帧就绪前渲染，就绪后立即卸载，杜绝动画 fill-mode 锁定导致封面常驻遮挡画面 */}
              {coverSrc &&
                !(
                  videoReady &&
                  media?.media_type === "video" &&
                  media.aweme_id === currentVideo.aweme_id
                ) && (
                  <img
                    key={`cover-${currentVideo.aweme_id}`}
                    src={coverSrc}
                    alt={currentVideo.title}
                    referrerPolicy="no-referrer"
                    className={`pointer-events-none absolute inset-0 z-[2] h-full w-full ${
                      fillMode === "cover" ? "object-cover" : "object-contain"
                    } ${slideAnimClass}`}
                  />
                )}

              {/* 双槽位原生 HTML5 视频播放器（当前播放槽 + 下一条静默预解码槽，按 aweme_id 稳定复用 DOM） */}
              {(() => {
                const slots: Array<{ item: ResolvedMedia; active: boolean }> = [];
                if (
                  media?.media_type === "video" &&
                  media.stream_url &&
                  media.aweme_id === currentVideo.aweme_id
                ) {
                  slots.push({ item: media, active: true });
                }
                if (
                  onAndroid &&
                  nextPreloadMedia?.media_type === "video" &&
                  nextPreloadMedia.stream_url &&
                  nextPreloadMedia.aweme_id !== currentVideo.aweme_id &&
                  !slots.some((s) => s.item.aweme_id === nextPreloadMedia.aweme_id)
                ) {
                  slots.push({ item: nextPreloadMedia, active: false });
                }
                return slots.map(({ item, active }) => {
                  const slotIsHls = Boolean(
                    item.stream_url &&
                      (item.stream_format === "hls" ||
                        /\.m3u8(\?|$)/i.test(item.stream_url))
                  );
                  return (
                  <video
                    key={item.aweme_id}
                    data-aweme-id={item.aweme_id}
                    ref={(el) => {
                      if (active) {
                        videoRef.current = el;
                      } else if (videoRef.current === el) {
                        videoRef.current = null;
                      }
                    }}
                    src={slotIsHls ? undefined : item.stream_url || undefined}
                    autoPlay={active}
                    preload="auto"
                    playsInline
                    loop={active ? loopSingle : false}
                    muted={active ? muted : true}
                    onLoadedMetadata={(e) => {
                      if (!active) return;
                      const v = e.currentTarget;
                      setDuration(v.duration || 0);
                      v.volume = volume;
                      v.playbackRate = effectiveRate;
                      if (v.videoWidth > 0 && v.videoHeight > 0) {
                        fitWindowToMediaDims(v.videoWidth, v.videoHeight);
                      }
                    }}
                    onLoadedData={(e) => {
                      if (!active) {
                        e.currentTarget.pause();
                        return;
                      }
                      setVideoReady(true);
                    }}
                    onCanPlay={(e) => {
                      const v = e.currentTarget;
                      if (!active) {
                        if (!v.paused) v.pause();
                        return;
                      }
                      setVideoReady(true);
                      if (
                        !isObstructed &&
                        !userPausedRef.current &&
                        !scrubbingRef.current &&
                        v.paused
                      ) {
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
                      if (!active) {
                        e.currentTarget.muted = true;
                        e.currentTarget.pause();
                        return;
                      }
                      userPausedRef.current = false;
                      setIsPlaying(true);
                      if (e.currentTarget.readyState >= 2) {
                        setVideoReady(true);
                      }
                      e.currentTarget.playbackRate = effectiveRate;
                    }}
                    onPlaying={(e) => {
                      if (!active) {
                        e.currentTarget.muted = true;
                        e.currentTarget.pause();
                        return;
                      }
                      setIsPlaying(true);
                      setVideoReady(true);
                    }}
                    onPause={() => {
                      if (active && !scrubbingRef.current && gestureModeRef.current !== "seek") {
                        setIsPlaying(false);
                      }
                    }}
                    onSeeked={(e) => {
                      if (!active) return;
                      if (!scrubbingRef.current && gestureModeRef.current !== "seek") {
                        setCurrentTime(e.currentTarget.currentTime);
                        setPendingSeekTime(null);
                        if (pendingSeekTimerRef.current) {
                          window.clearTimeout(pendingSeekTimerRef.current);
                          pendingSeekTimerRef.current = null;
                        }
                      }
                    }}
                    onTimeUpdate={(e) => {
                      if (!active) return;
                      const v = e.currentTarget;
                      if (v.currentTime > 0 || v.readyState >= 2) {
                        setVideoReady((prev) => (prev ? prev : true));
                      }
                      if (!scrubbingRef.current && gestureModeRef.current !== "seek") {
                        setCurrentTime(v.currentTime);
                      }
                      if (v.buffered.length > 0 && v.duration > 0) {
                        const end = v.buffered.end(v.buffered.length - 1);
                        setBufferedRatio(Math.min(1, end / v.duration));
                      }
                    }}
                    onEnded={() => {
                      if (active && !loopSingle && videos.length > 1) {
                        goNext();
                      }
                    }}
                    onError={() => {
                      if (active && !slotIsHls) {
                        handleVideoError();
                      } else if (!active) {
                        setNextPreloadMedia((prev) =>
                          prev?.aweme_id === item.aweme_id ? null : prev
                        );
                      }
                    }}
                    className={`absolute inset-0 h-full w-full bg-black ${
                      fillMode === "cover" ? "object-cover" : "object-contain"
                    } ${
                      active
                        ? `z-[1] ${videoReady ? "opacity-100" : "opacity-0"}`
                        : "pointer-events-none z-0 opacity-0"
                    }`}
                  />
                  );
                });
              })()}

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
                  className={`relative z-[3] h-full w-full transition-all duration-150 ${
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

            {/* 解析中优雅浮标（延迟 180ms 展现，预热命中秒开时不闪烁） */}
            {showLoadingSpinner && (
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
                        onClick={() => {
                          exitLandscapeIfNeeded();
                          onOpenLogin(currentPlatform);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs text-white transition hover:bg-white/25"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        登录{currentPlatformLabel}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      exitLandscapeIfNeeded();
                      onOpenPlayerWindow(currentVideo);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs text-white transition hover:bg-white/25"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {onAndroid ? "内置浏览器打开" : "独立窗口打开"}
                  </button>
                </div>
              </div>
            )}

            {/* 暂停态居中半透明播放大图标（拖动进度条或横向滑动快进时不闪烁干扰画面） */}
            {!isPlaying && !isScrubbing && !gestureSeek && videoReady && !mediaError && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/45 text-white/90 shadow-2xl backdrop-blur-md">
                  <Play className="ml-1 h-8 w-8 fill-current" />
                </div>
              </div>
            )}

            {/* 竖向滑动切集达到阈值时的边缘微提示 */}
            {swipeEdgeCue && (
              <div
                style={
                  swipeEdgeCue === "prev"
                    ? { top: "calc(62px + var(--dpf-sat, 0px))" }
                    : { bottom: "calc(72px + var(--dpf-sab, 0px))" }
                }
                className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full border border-white/15 bg-black/65 px-3.5 py-1.5 text-[11px] font-medium text-white/95 shadow-lg backdrop-blur-md"
              >
                {swipeEdgeCue === "next" ? "↑ 松手看下一条" : "↓ 松手看上一条"}
              </div>
            )}

            {/* 长按加速左上角纯文字倍速提示（无背景色，松手即消失，自动避让顶部返回栏与挖孔区） */}
            {activeHoldRate !== null && (
              <div
                style={{
                  top: isMobileLandscape
                    ? hudVisible && !landscapeLocked
                      ? "54px"
                      : "16px"
                    : isTheater
                    ? hudVisible && !cleanMode
                      ? "54px"
                      : "16px"
                    : cleanMode
                    ? "calc(14px + var(--dpf-sat, 0px))"
                    : "calc(54px + var(--dpf-sat, 0px))",
                  left: isMobileLandscape
                    ? "calc(18px + var(--dpf-sal, 0px))"
                    : "16px",
                }}
                className="pointer-events-none absolute z-[35] bg-transparent font-mono text-sm font-semibold tracking-tight tabular-nums text-white/95 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]"
              >
                {activeHoldRate.toFixed(1)}x
              </div>
            )}

            {/* 横向拖拽画面实时快进 / 后退预览卡片（偏上布局避开拇指，支持滑回原点取消） */}
            {gestureSeek && (
              <div
                className={`pointer-events-none absolute inset-0 z-30 flex justify-center ${
                  isCinemaLayout ? "items-center" : "items-start pt-[26%]"
                }`}
              >
                <div className="flex min-w-[196px] flex-col items-center gap-2 rounded-2xl border border-white/15 bg-black/75 px-5 py-3.5 shadow-2xl backdrop-blur-xl">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {gestureSeek.cancelled ? (
                      <span className="text-[11px] font-medium text-white/75">
                        松手取消跳转
                      </span>
                    ) : (
                      <>
                        {gestureSeek.targetTime >= gestureSeek.startTime ? (
                          <FastForward
                            className={`h-4 w-4 ${
                              currentPlatform === "heybox"
                                ? "text-[#6E9BF2]"
                                : "text-dy-accent"
                            }`}
                          />
                        ) : (
                          <Rewind
                            className={`h-4 w-4 ${
                              currentPlatform === "heybox"
                                ? "text-[#6E9BF2]"
                                : "text-dy-accent"
                            }`}
                          />
                        )}
                        <span
                          className={`font-mono tabular-nums ${
                            currentPlatform === "heybox"
                              ? "text-[#8CB4FF]"
                              : "text-dy-accent"
                          }`}
                        >
                          {gestureSeek.targetTime >= gestureSeek.startTime
                            ? "+"
                            : "-"}
                          {formatTime(
                            Math.abs(
                              gestureSeek.targetTime - gestureSeek.startTime
                            )
                          )}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="font-mono text-base font-semibold tabular-nums text-white">
                    {formatTime(gestureSeek.targetTime)}
                    <span className="mx-1.5 text-white/35">/</span>
                    <span className="text-sm font-normal text-white/65">
                      {formatTime(gestureSeek.duration)}
                    </span>
                  </div>
                  <div className="h-1.5 w-40 overflow-hidden rounded-full bg-white/20">
                    <div
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(
                            0,
                            (gestureSeek.targetTime / gestureSeek.duration) * 100
                          )
                        )}%`,
                      }}
                      className={`h-full rounded-full ${
                        currentPlatform === "heybox"
                          ? "bg-gradient-to-r from-[#4A78D6] to-[#9BC0FF]"
                          : "bg-gradient-to-r from-[#FE2C55] to-[#FF96AC]"
                      }`}
                    />
                  </div>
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

          {/* 横屏左侧锁屏清屏按钮（安卓横屏专属：点击即直接清屏，锁定后无背景色，轻点画面唤醒锁图标解锁） */}
          {isMobileLandscape && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggleLandscapeLock();
              }}
              aria-label={landscapeLocked ? "解除横屏锁定" : "锁屏并清屏"}
              title={landscapeLocked ? "点击解锁" : "锁屏清屏"}
              style={{ left: "calc(18px + var(--dpf-sal, 0px))" }}
              className={`absolute top-1/2 z-30 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full transition-opacity duration-150 active:scale-90 ${
                landscapeLocked
                  ? lockBtnVisible
                    ? "bg-transparent text-white/95 opacity-100"
                    : "pointer-events-none bg-transparent text-white/95 opacity-0"
                  : hudVisible
                  ? "bg-black/45 text-white/95 opacity-100 ring-1 ring-white/20 backdrop-blur-sm hover:bg-black/65"
                  : "pointer-events-none bg-transparent text-white/95 opacity-0"
              }`}
            >
              {landscapeLocked ? (
                <Lock className="h-5 w-5 drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]" />
              ) : (
                <Unlock className="h-5 w-5" />
              )}
            </button>
          )}

          {/* 顶部状态栏：横屏影院模式（桌面影院 / 安卓横屏） vs 手机竖屏上下刷模式 */}
          {isCinemaLayout ? (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onMouseEnter={() => {
                if (isTheater) {
                  controlsHoveredRef.current = true;
                  setHudVisible(true);
                }
              }}
              onMouseLeave={() => {
                if (isTheater) {
                  controlsHoveredRef.current = false;
                  wakeHud();
                }
              }}
              style={
                isMobileLandscape
                  ? {
                      paddingLeft: "max(16px, var(--dpf-sal, 0px))",
                      paddingRight: "max(16px, var(--dpf-sar, 0px))",
                    }
                  : undefined
              }
              className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pb-8 pt-3.5 transition-opacity duration-200 ${
                cleanMode || landscapeLocked || !hudVisible
                  ? isTheater
                    ? "opacity-0 hover:opacity-100"
                    : "pointer-events-none opacity-0"
                  : "opacity-100"
              }`}
            >
              <div
                className={`flex min-w-0 items-center gap-2.5 ${
                  landscapeLocked || (!isTheater && !hudVisible)
                    ? "pointer-events-none"
                    : "pointer-events-auto"
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    isMobileLandscape
                      ? toggleMobileLandscape(false)
                      : onBackToGallery()
                  }
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-black/50 px-3 text-xs font-medium text-white backdrop-blur-md transition hover:bg-black/75 active:scale-95"
                  title={isMobileLandscape ? "退出横屏返回竖屏" : "返回画廊 (Esc)"}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{isMobileLandscape ? "竖屏" : "返回"}</span>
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

              <div
                className={`flex shrink-0 items-center gap-1.5 ${
                  landscapeLocked || (!isTheater && !hudVisible)
                    ? "pointer-events-none"
                    : "pointer-events-auto"
                }`}
              >
                {isMobileLandscape ? (
                  <button
                    type="button"
                    onClick={() => toggleMobileLandscape(false)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-black/50 px-3 text-[11px] font-medium text-white/90 backdrop-blur-md transition hover:bg-black/75 active:scale-95"
                    title="退出横屏返回竖屏上下刷"
                  >
                    <Smartphone className="h-3.5 w-3.5 text-dy-accent" />
                    <span>退出横屏</span>
                  </button>
                ) : (
                  <>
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
                  </>
                )}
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
                  className={`inline-flex items-center gap-1 rounded-full bg-black/45 px-3 text-xs font-medium text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95 ${
                    onAndroid ? "h-9" : "h-8"
                  }`}
                  title="返回画廊 (Esc)"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回</span>
                </button>

                <span className="max-w-[126px] truncate rounded-full bg-black/40 px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-white/90 backdrop-blur-md">
                  {activeCategoryName ? `${activeCategoryName} · ` : ""}
                  {currentIndex + 1}/{videos.length}
                </span>

                {!onAndroid && videos.length > 1 && (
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
                {onAndroid && (
                  <button
                    type="button"
                    onClick={() => toggleMobileLandscape(true)}
                    className="flex h-9 items-center justify-center gap-1 rounded-full bg-black/45 px-3 text-[11px] font-medium text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95"
                    title="切换横屏全屏播放"
                  >
                    <Monitor className="h-3.5 w-3.5 text-dy-accent" />
                    <span>横屏</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => rotateMedia(90)}
                  aria-label="旋转画面 90 度"
                  className={`flex items-center justify-center gap-1 rounded-full px-2.5 backdrop-blur-md transition active:scale-95 ${
                    onAndroid ? "h-9 min-w-[36px]" : "h-8"
                  } ${
                    rotation !== 0
                      ? "bg-dy-accent/30 text-white ring-1 ring-dy-accent/60"
                      : "bg-black/45 text-white hover:bg-black/65"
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
                  className={`flex items-center justify-center rounded-full bg-black/45 px-2.5 font-mono text-[11px] font-medium tabular-nums text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95 ${
                    onAndroid ? "h-9" : "h-8"
                  }`}
                  title="切换播放倍速（长按画面或 → 键临时 2x）"
                >
                  {playbackRate === 1 ? "1.0x" : `${playbackRate}x`}
                </button>

                {!onAndroid && (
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
                )}

                <button
                  type="button"
                  onClick={() => setCleanMode((v) => !v)}
                  aria-label={cleanMode ? "退出清屏" : "纯净清屏"}
                  className={`flex items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95 ${
                    onAndroid ? "h-9 w-9" : "h-8 w-8"
                  }`}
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

          {/* 手机端精简右侧悬浮操作栏（仅竖屏上下刷模式展示，固定保留分类/标签/更多 3 个图标） */}
          {!isCinemaLayout && !cleanMode && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{ bottom: "calc(86px + var(--dpf-sab, 0px))" }}
              className="absolute right-3 z-20 flex flex-col items-center gap-4"
            >
              {/* 分类分组 */}
              <button
                type="button"
                onClick={() =>
                  setActiveSheet((s) => (s === "categories" ? null : "categories"))
                }
                aria-label="编辑所属分类分组"
                className="group flex flex-col items-center gap-1 transition active:scale-90"
                title="编辑所属分类分组"
              >
                <div
                  className={`relative flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition ${
                    currentVideoCategoryBadges.length > 0
                      ? "bg-dy-accent/30 text-white ring-1 ring-dy-accent/60 shadow-lg"
                      : "bg-black/40 text-white ring-1 ring-white/10 group-hover:bg-black/60"
                  }`}
                >
                  <Folder className="h-5 w-5 drop-shadow" />
                  {currentVideoCategoryBadges.length > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-dy-accent px-1 text-[9px] font-bold text-white shadow">
                      {currentVideoCategoryBadges.length}
                    </span>
                  )}
                </div>
                <span className="text-[10.5px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                  分类
                </span>
              </button>

              {/* 标签与备注 */}
              <button
                type="button"
                onClick={() =>
                  setActiveSheet((s) => (s === "tags" ? null : "tags"))
                }
                aria-label="快捷打标签与写备注"
                className="group flex flex-col items-center gap-1 transition active:scale-90"
                title="快捷打标签与写备注"
              >
                <div
                  className={`relative flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition ${
                    currentVideo.tags.length > 0 || currentVideo.note
                      ? "bg-white/25 text-white ring-1 ring-white/40 shadow-lg"
                      : "bg-black/40 text-white ring-1 ring-white/10 group-hover:bg-black/60"
                  }`}
                >
                  <Tag className="h-5 w-5 drop-shadow" />
                  {currentVideo.tags.length > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[9px] font-bold text-dy-bg shadow">
                      {currentVideo.tags.length}
                    </span>
                  )}
                </div>
                <span className="text-[10.5px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                  标签
                </span>
              </button>

              {/* 更多操作（收纳循环/连播、顺序/随机、铺满/适应等快捷开关） */}
              <button
                type="button"
                onClick={() =>
                  setActiveSheet((s) => (s === "more" ? null : "more"))
                }
                aria-label="更多操作"
                className="group flex flex-col items-center gap-1 transition active:scale-90"
                title="更多操作"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40 text-white ring-1 ring-white/10 backdrop-blur-md transition group-hover:bg-black/60">
                  <MoreHorizontal className="h-5 w-5 drop-shadow" />
                </div>
                <span className="text-[10.5px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                  更多
                </span>
              </button>
            </div>
          )}

          {/* 手机端经典左下角文案、分类与标签浮层（仅竖屏上下刷模式展示，留足底部进度条操作空间） */}
          {!isCinemaLayout && !cleanMode && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{ paddingBottom: "calc(54px + var(--dpf-sab, 0px))" }}
              className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pt-16 pr-[72px]"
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
                <p className="mt-1.5 font-mono text-[10px] tabular-nums text-white/65">
                  {formatTime(displayTime)} / {formatTime(duration)}
                </p>
              )}
            </div>
          )}

          {/* 底部控制区：横屏影院控制栏（桌面影院 / 安卓横屏） vs 手机竖屏极简底部进度条 */}
          {isCinemaLayout ? (
            !cleanMode &&
            !landscapeLocked && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onMouseEnter={() => {
                  if (isTheater) {
                    controlsHoveredRef.current = true;
                    setHudVisible(true);
                  }
                }}
                onMouseLeave={() => {
                  if (isTheater) {
                    controlsHoveredRef.current = false;
                    wakeHud();
                  }
                }}
                style={
                  isMobileLandscape
                    ? {
                        paddingLeft: "max(16px, var(--dpf-sal, 0px))",
                        paddingRight: "max(16px, var(--dpf-sar, 0px))",
                        paddingBottom: "max(12px, var(--dpf-sab, 0px))",
                      }
                    : undefined
                }
                className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
                  hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
                }`}
              >
                {/* 影院横屏进度条（仿 B 站常驻小电视图案 + 上滑精细微调 + 顺滑无滞后拖拽） */}
                {media?.media_type === "video" && duration > 0 && (
                  <div
                    onPointerDown={handleScrubPointerDown}
                    onPointerMove={handleScrubPointerMove}
                    onPointerUp={handleScrubPointerUp}
                    onPointerCancel={handleScrubPointerCancel}
                    onPointerLeave={() => {
                      if (!scrubbingRef.current) setHoverScrubTime(null);
                    }}
                    style={{ touchAction: "none" }}
                    className={`group/scrub relative mb-2 flex items-center select-none ${
                      isMobileLandscape ? "h-10" : "h-7"
                    } ${isScrubbing ? "cursor-grabbing" : "cursor-pointer"}`}
                  >
                    {(isScrubbing || hoverScrubTime !== null) && (
                      <div
                        style={{
                          left: `${Math.max(
                            12,
                            Math.min(
                              88,
                              isScrubbing ? progressPct : hoverScrubPct * 100
                            )
                          )}%`,
                        }}
                        className={`pointer-events-none absolute flex -translate-x-1/2 flex-col items-center gap-0.5 whitespace-nowrap rounded-2xl border border-white/15 bg-black/85 px-3 py-1.5 font-mono text-white shadow-xl backdrop-blur-md ${
                          isScrubbing && scrubIsTouch ? "-top-14" : "-top-9"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold tabular-nums">
                          <span>
                            {formatTime(
                              isScrubbing
                                ? displayTime
                                : hoverScrubTime ?? displayTime
                            )}
                          </span>
                          <span className="text-white/40">/</span>
                          <span className="font-normal text-white/70">
                            {formatTime(duration)}
                          </span>
                          {isScrubbing && Math.abs(scrubDeltaSec) >= 0.5 && (
                            <span
                              className={`ml-0.5 text-[10.5px] font-semibold ${
                                scrubDeltaSec >= 0
                                  ? "text-emerald-300"
                                  : "text-amber-300"
                              }`}
                            >
                              {scrubDeltaSec >= 0 ? "+" : "-"}
                              {formatTime(Math.abs(scrubDeltaSec))}
                            </span>
                          )}
                        </div>
                        {isScrubbing && scrubIsTouch && (
                          <span
                            className={`font-sans text-[9.5px] font-medium ${
                              scrubPrecision === 0.25
                                ? "text-sky-300"
                                : scrubPrecision === 0.5
                                ? "text-amber-300"
                                : "text-white/55"
                            }`}
                          >
                            {scrubPrecision === 0.25
                              ? "0.25x 逐帧微调"
                              : scrubPrecision === 0.5
                              ? "0.5x 精细拖动"
                              : "上滑可精细调节"}
                          </span>
                        )}
                      </div>
                    )}

                    <div
                      ref={scrubTrackRef}
                      className={`relative w-full overflow-visible rounded-full bg-white/25 transition-[height] duration-150 ${
                        isScrubbing
                          ? "h-[7px]"
                          : "h-[4px] group-hover/scrub:h-[6px]"
                      }`}
                    >
                      {/* 缓冲进度 */}
                      <div
                        style={{ width: `${bufferedRatio * 100}%` }}
                        className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white/35"
                      />
                      {/* 悬停预览细标线（非拖动时提示点击将跳到的位置） */}
                      {!isScrubbing && hoverScrubTime !== null && (
                        <div
                          style={{ left: `${hoverScrubPct * 100}%` }}
                          className="pointer-events-none absolute -top-1 -bottom-1 w-[2px] -translate-x-1/2 rounded-full bg-white/80"
                        />
                      )}
                      {/* 当前已播进度 */}
                      <div
                        style={{ width: `${progressPct}%` }}
                        className={`pointer-events-none absolute inset-y-0 left-0 rounded-full ${
                          currentPlatform === "heybox"
                            ? "bg-gradient-to-r from-[#4A78D6] via-[#6E9BF2] to-[#9BC0FF]"
                            : "bg-gradient-to-r from-[#FE2C55] via-[#FF5E7E] to-[#FF96AC]"
                        }`}
                      />
                      {/* B 站风格常驻小电视进度图案（始终可见，拖动零延迟跟随） */}
                      <div
                        style={{ left: `${progressPct}%` }}
                        className="pointer-events-none absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
                      >
                        <ProgressHeadEmblem
                          active={isScrubbing}
                          dragDir={scrubDragDir}
                          accent={currentPlatform}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* 影院横向操作条 */}
                <div className="flex items-center justify-between gap-2 text-xs text-white">
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={togglePlayPause}
                      className={`flex items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 active:scale-95 ${
                        isMobileLandscape ? "h-9 w-9" : "h-8 w-8"
                      }`}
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
                          className={`flex items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white active:scale-95 ${
                            isMobileLandscape ? "h-9 w-9" : "h-8 w-8"
                          }`}
                          title="上一条 (↑ / W)"
                        >
                          <SkipBack className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={goNext}
                          className={`flex items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white active:scale-95 ${
                            isMobileLandscape ? "h-9 w-9" : "h-8 w-8"
                          }`}
                          title="下一条 (↓ / S)"
                        >
                          <SkipForward className="h-4 w-4" />
                        </button>
                      </>
                    )}

                    {duration > 0 && (
                      <span className="ml-1 whitespace-nowrap font-mono text-[11px] tabular-nums text-white/85">
                        {formatTime(displayTime)} / {formatTime(duration)}
                      </span>
                    )}

                    {!isMobileLandscape && (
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
                    )}
                  </div>

                  <div className="dpf-no-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto py-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setActiveSheet((s) =>
                          s === "categories" ? null : "categories"
                        )
                      }
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] transition active:scale-95 ${
                        isMobileLandscape ? "h-8" : "h-7"
                      } ${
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
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] text-white/85 transition hover:bg-white/20 active:scale-95 ${
                        isMobileLandscape ? "h-8" : "h-7"
                      }`}
                      title="标签与备注"
                    >
                      <Tag className="h-3 w-3" />
                      <span>标签</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => rotateMedia(90)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] transition active:scale-95 ${
                        isMobileLandscape ? "h-8" : "h-7"
                      } ${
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
                      className={`flex shrink-0 items-center rounded-full bg-white/10 px-2.5 font-mono text-[11px] text-white/90 transition hover:bg-white/20 active:scale-95 ${
                        isMobileLandscape ? "h-8" : "h-7"
                      }`}
                      title="播放倍速（长按画面或 → 键临时 2x）"
                    >
                      {playbackRate === 1 ? "1.0x" : `${playbackRate}x`}
                    </button>

                    <button
                      type="button"
                      onClick={() => setLoopSingle((v) => !v)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] transition active:scale-95 ${
                        isMobileLandscape ? "h-8" : "h-7"
                      } ${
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
                      aria-label={fillMode === "cover" ? "完整适应画面" : "铺满画面"}
                      className={`flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white/85 transition hover:bg-white/20 active:scale-95 ${
                        isMobileLandscape ? "h-8 w-8" : "h-7 w-7"
                      }`}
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
                      aria-label="更多操作"
                      className={`flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white/85 transition hover:bg-white/20 active:scale-95 ${
                        isMobileLandscape ? "h-8 w-8" : "h-7 w-7"
                      }`}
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
                onPointerDown={handleScrubPointerDown}
                onPointerMove={handleScrubPointerMove}
                onPointerUp={handleScrubPointerUp}
                onPointerCancel={handleScrubPointerCancel}
                onPointerLeave={() => {
                  if (!scrubbingRef.current) setHoverScrubTime(null);
                }}
                style={{
                  bottom: "calc(6px + var(--dpf-sab, 0px))",
                  touchAction: "none",
                }}
                className={`group/scrub absolute inset-x-0 z-30 flex h-11 items-end px-4 pb-3 select-none ${
                  isScrubbing ? "cursor-grabbing" : "cursor-pointer"
                }`}
              >
                {/* 悬停 / 拖拽时的时间、偏移与抬指微调精度气泡（触屏高抬避让拇指不遮挡） */}
                {(isScrubbing || hoverScrubTime !== null) && (
                  <div
                    style={{
                      left: `${Math.max(
                        18,
                        Math.min(
                          82,
                          isScrubbing ? progressPct : hoverScrubPct * 100
                        )
                      )}%`,
                    }}
                    className={`pointer-events-none absolute flex -translate-x-1/2 flex-col items-center gap-0.5 whitespace-nowrap rounded-2xl border border-white/15 bg-black/85 px-3 py-1.5 font-mono text-white shadow-2xl backdrop-blur-md ${
                      isScrubbing ? "-top-14" : "-top-8"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold tabular-nums">
                      <span>
                        {formatTime(
                          isScrubbing
                            ? displayTime
                            : hoverScrubTime ?? displayTime
                        )}
                      </span>
                      <span className="text-white/35">/</span>
                      <span className="font-normal text-white/70">
                        {formatTime(duration)}
                      </span>
                      {isScrubbing && Math.abs(scrubDeltaSec) >= 0.5 && (
                        <span
                          className={`text-[11px] font-semibold ${
                            scrubDeltaSec >= 0
                              ? "text-emerald-300"
                              : "text-amber-300"
                          }`}
                        >
                          {scrubDeltaSec >= 0 ? "+" : "-"}
                          {formatTime(Math.abs(scrubDeltaSec))}
                        </span>
                      )}
                    </div>
                    {isScrubbing && scrubIsTouch && (
                      <span
                        className={`font-sans text-[10px] font-medium ${
                          scrubPrecision === 0.25
                            ? "text-sky-300"
                            : scrubPrecision === 0.5
                            ? "text-amber-300"
                            : "text-white/55"
                        }`}
                      >
                        {scrubPrecision === 0.25
                          ? "0.25x 逐帧微调"
                          : scrubPrecision === 0.5
                          ? "0.5x 精细拖动"
                          : "按住上滑可精细调节"}
                      </span>
                    )}
                  </div>
                )}

                <div
                  ref={scrubTrackRef}
                  className={`relative w-full overflow-visible rounded-full bg-white/25 transition-[height] duration-150 ${
                    isScrubbing
                      ? "h-[6.5px]"
                      : "h-[3.5px] group-hover/scrub:h-[5.5px]"
                  }`}
                >
                  {/* 缓冲进度 */}
                  <div
                    style={{ width: `${bufferedRatio * 100}%` }}
                    className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white/35"
                  />
                  {/* 悬停预览细标线 */}
                  {!isScrubbing && hoverScrubTime !== null && (
                    <div
                      style={{ left: `${hoverScrubPct * 100}%` }}
                      className="pointer-events-none absolute -top-1 -bottom-1 w-[2px] -translate-x-1/2 rounded-full bg-white/80"
                    />
                  )}
                  {/* 播放进度 */}
                  <div
                    style={{ width: `${progressPct}%` }}
                    className={`pointer-events-none absolute inset-y-0 left-0 rounded-full ${
                      currentPlatform === "heybox"
                        ? "bg-gradient-to-r from-[#4A78D6] to-[#9BC0FF]"
                        : "bg-gradient-to-r from-[#FE2C55] to-[#FF96AC]"
                    }`}
                  />
                  {/* B 站风格常驻小电视进度图案（始终可见，拖动顺滑无回弹） */}
                  <div
                    style={{ left: `${progressPct}%` }}
                    className="pointer-events-none absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
                  >
                    <ProgressHeadEmblem
                      compact
                      active={isScrubbing}
                      dragDir={scrubDragDir}
                      accent={currentPlatform}
                    />
                  </div>
                </div>
              </div>
            )
          )}

          {/* 抽屉面板（影院/横屏模式靠右侧悬浮卡片，竖屏上下刷模式底部上滑抽屉） */}
          {activeSheet && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setActiveSheet(null)}
              className={`absolute inset-0 z-40 flex bg-black/50 backdrop-blur-[2px] ${
                isCinemaLayout
                  ? "items-end justify-end p-4"
                  : "flex-col justify-end"
              }`}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={
                  !isCinemaLayout
                    ? {
                        paddingBottom: "calc(18px + var(--dpf-sab, 0px))",
                        transform:
                          sheetDragY > 0
                            ? `translate3d(0, ${sheetDragY}px, 0)`
                            : undefined,
                      }
                    : undefined
                }
                className={`overflow-y-auto border border-white/15 bg-[#161823]/95 p-4 text-dy-text shadow-2xl backdrop-blur-xl ${
                  sheetDragY === 0 ? "transition-transform duration-150" : ""
                } ${
                  isCinemaLayout
                    ? "dpf-pop-in max-h-[82%] w-80 max-w-[92vw] rounded-2xl"
                    : "dpf-sheet-up max-h-[75%] rounded-t-3xl border-b-0 border-x-0"
                }`}
              >
                {!isCinemaLayout && (
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      sheetDragStartYRef.current = e.clientY;
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // 忽略
                      }
                    }}
                    onPointerMove={(e) => {
                      if (sheetDragStartYRef.current === null) return;
                      const dy = Math.max(0, e.clientY - sheetDragStartYRef.current);
                      setSheetDragY(dy);
                    }}
                    onPointerUp={(e) => {
                      if (sheetDragStartYRef.current === null) return;
                      const dy = e.clientY - sheetDragStartYRef.current;
                      sheetDragStartYRef.current = null;
                      setSheetDragY(0);
                      if (dy >= 56) setActiveSheet(null);
                    }}
                    onPointerCancel={() => {
                      sheetDragStartYRef.current = null;
                      setSheetDragY(0);
                    }}
                    style={{ touchAction: "none" }}
                    className="-mx-4 -mt-4 mb-2 flex cursor-grab justify-center pb-2 pt-3"
                  >
                    <div className="h-1 w-11 rounded-full bg-white/25" />
                  </div>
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
                          exitLandscapeIfNeeded();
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
                            exitLandscapeIfNeeded();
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
                        {currentPlatformLabel} · ID：{getRawSourceId(currentVideo.aweme_id)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveSheet(null)}
                        className="rounded-lg p-1 text-dy-muted hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mb-2 grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLoopSingle((v) => !v)}
                        className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[11px] font-medium whitespace-nowrap transition active:scale-95 ${
                          loopSingle
                            ? "bg-white/15 text-white ring-1 ring-white/25"
                            : "bg-dy-card/80 text-white/80 hover:bg-dy-card"
                        }`}
                      >
                        <Repeat className="h-3.5 w-3.5 shrink-0 text-dy-accent" />
                        <span>{loopSingle ? "单条循环" : "自动连播"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRandomNext((v) => !v)}
                        className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[11px] font-medium whitespace-nowrap transition active:scale-95 ${
                          randomNext
                            ? "bg-white/15 text-white ring-1 ring-white/25"
                            : "bg-dy-card/80 text-white/80 hover:bg-dy-card"
                        }`}
                      >
                        <Shuffle className="h-3.5 w-3.5 shrink-0 text-dy-accent" />
                        <span>{randomNext ? "随机播放" : "顺序播放"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFillMode((m) => (m === "contain" ? "cover" : "contain"))
                        }
                        className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[11px] font-medium whitespace-nowrap transition active:scale-95 ${
                          fillMode === "cover"
                            ? "bg-white/15 text-white ring-1 ring-white/25"
                            : "bg-dy-card/80 text-white/80 hover:bg-dy-card"
                        }`}
                      >
                        {fillMode === "cover" ? (
                          <Minimize2 className="h-3.5 w-3.5 shrink-0 text-dy-accent" />
                        ) : (
                          <Maximize2 className="h-3.5 w-3.5 shrink-0 text-dy-accent" />
                        )}
                        <span>{fillMode === "cover" ? "适应画面" : "铺满画面"}</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        rotateMedia(90);
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white transition active:scale-[0.98] hover:bg-dy-card"
                    >
                      <span className="flex items-center gap-2.5">
                        <RotateCw className="h-4 w-4 text-dy-accent" />
                        顺时针旋转画面 90° (R)
                      </span>
                      <span className="font-mono text-[11px] text-dy-muted">
                        {rotation}°
                      </span>
                    </button>
                    {onAndroid ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSheet(null);
                          toggleMobileLandscape();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white transition active:scale-[0.98] hover:bg-dy-card"
                      >
                        {isMobileLandscape ? (
                          <Smartphone className="h-4 w-4 text-dy-accent" />
                        ) : (
                          <Monitor className="h-4 w-4 text-dy-accent" />
                        )}
                        {isMobileLandscape
                          ? "退出横屏恢复竖屏上下刷"
                          : "切换横屏全屏播放"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSheet(null);
                          onChangePlayerMode(isTheater ? "feed" : "theater");
                        }}
                        className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white transition active:scale-[0.98] hover:bg-dy-card"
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
                      className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white transition active:scale-[0.98] hover:bg-dy-card"
                    >
                      <RefreshCw className="h-4 w-4 text-dy-accent" />
                      重新解析并刷新视频流
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        copyTextReliable(getVideoSourceUrl(currentVideo))
                          .then((ok) => {
                            if (ok) onNotify(`已复制${currentPlatformLabel}作品链接`);
                          })
                          .catch(() => {});
                        setActiveSheet(null);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white transition active:scale-[0.98] hover:bg-dy-card"
                    >
                      <Copy className="h-4 w-4 text-dy-muted" />
                      复制{currentPlatformLabel}作品链接
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSheet(null);
                        exitLandscapeIfNeeded();
                        onOpenPlayerWindow(currentVideo);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-dy-card/80 px-3.5 py-2.5 text-xs text-white transition active:scale-[0.98] hover:bg-dy-card"
                    >
                      <ExternalLink className="h-4 w-4 text-dy-muted" />
                      {onAndroid
                        ? "在内置浏览器打开原页"
                        : `在独立${currentPlatformLabel}窗口打开原页`}
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSheet(null);
                        exitLandscapeIfNeeded();
                        onRequestDeleteVideo(currentVideo.aweme_id);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-rose-500/12 px-3.5 py-2.5 text-xs font-medium text-rose-300 transition active:scale-[0.98] hover:bg-rose-500/20 hover:text-rose-200"
                    >
                      <Trash2 className="h-4 w-4" />
                      从本地库删除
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
