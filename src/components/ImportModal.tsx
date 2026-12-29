import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckSquare,
  Download,
  ExternalLink,
  FileJson,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Square,
  Upload,
  X,
} from "lucide-react";
import {
  extractHeyboxVideosFromLoginWindow,
  extractVideosFromLoginWindow,
  isAndroidApp,
  isTauriRuntime,
  openDouyinPrivatePage,
  openHeyboxPrivatePage,
} from "../lib/tauriBridge";
import {
  CategoryItem,
  ExtractedVideo,
  ExtractResult,
  extractVideoReference,
  getRawSourceId,
  VideoItem,
  VideoPlatform,
} from "../types/video";

interface ImportModalProps {
  isOpen: boolean;
  existingIds: Set<string>;
  totalVideosCount?: number;
  totalCategoriesCount?: number;
  externalExtractResult?: ExtractResult | null;
  onConsumeExternalExtract?: () => void;
  onClose: () => void;
  onImport: (newItems: VideoItem[], autoCacheCovers?: boolean) => void;
  onExportBackup?: () => Promise<void> | void;
  onImportBackup?: (
    videos: VideoItem[] | null,
    categories: CategoryItem[] | null,
    replaceCategories?: boolean
  ) => void;
}

type ImportTab = "sync" | "backup" | "manual";

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  existingIds,
  totalVideosCount = 0,
  totalCategoriesCount = 0,
  externalExtractResult,
  onConsumeExternalExtract,
  onClose,
  onImport,
  onExportBackup,
  onImportBackup,
}) => {
  const [activeTab, setActiveTab] = useState<ImportTab>(
    isTauriRuntime() ? "sync" : "manual"
  );

  // 手动粘贴状态
  const [rawText, setRawText] = useState("");
  const [defaultTag, setDefaultTag] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  // 半自动同步状态
  const [syncPlatform, setSyncPlatform] = useState<VideoPlatform>("douyin");
  const [syncTag, setSyncTag] = useState("");
  const [isOpeningPage, setIsOpeningPage] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [extractResult, setExtractResult] = useState<ExtractResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // 跨设备备份迁移状态
  const [backupPasteText, setBackupPasteText] = useState("");
  const [backupError, setBackupError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 接收来自 Android 内置浏览器底部「一键提取导入」的直接推送（自动识别抖音 / 小黑盒）
  useEffect(() => {
    if (!isOpen || !externalExtractResult) return;
    const isHeyboxPayload =
      externalExtractResult.platform === "heybox" ||
      externalExtractResult.url?.toLowerCase().includes("xiaoheihe.cn") ||
      externalExtractResult.items.some(
        (i) => i.platform === "heybox" || i.aweme_id.startsWith("heybox_")
      );
    setActiveTab("sync");
    setSyncPlatform(isHeyboxPayload ? "heybox" : "douyin");
    setExtractResult(externalExtractResult);
    if (externalExtractResult.items.length === 0) {
      setSyncError(
        isHeyboxPayload
          ? "当前页面未检测到小黑盒作品。请在内置小黑盒页登录并切到「创作者中心 / 个人主页」向下滚动加载后再点底部提取。"
          : "当前页面未检测到作品卡片。请在内置抖音页登录并切换到「我的 → 作品 → 私密作品」，向下滑动加载后再点底部提取。"
      );
      setSelectedIds(new Set());
    } else {
      setSyncError(null);
      if (isHeyboxPayload) {
        const privates = externalExtractResult.items.filter((i) =>
          Boolean(i.is_private)
        );
        const pick = privates.length > 0 ? privates : externalExtractResult.items;
        setSelectedIds(new Set(pick.map((i) => i.aweme_id)));
      } else {
        setSelectedIds(
          new Set(externalExtractResult.items.map((i) => i.aweme_id))
        );
      }
    }
    onConsumeExternalExtract?.();
  }, [isOpen, externalExtractResult, onConsumeExternalExtract]);

  const newOnlyCount = useMemo(() => {
    if (!extractResult) return 0;
    return extractResult.items.filter((i) => !existingIds.has(i.aweme_id))
      .length;
  }, [extractResult, existingIds]);

  const privateOnlyCount = useMemo(() => {
    if (!extractResult) return 0;
    return extractResult.items.filter((i) => Boolean(i.is_private)).length;
  }, [extractResult]);

  if (!isOpen) return null;

  const parseTags = (raw: string) =>
    raw
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

  const switchSyncPlatform = (next: VideoPlatform) => {
    if (next === syncPlatform) return;
    setSyncPlatform(next);
    setSyncError(null);
    setExtractResult(null);
    setSelectedIds(new Set());
  };

  const handleOpenPrivatePage = async (heyboxEntry: "creator" | "profile" = "creator") => {
    setSyncError(null);
    setIsOpeningPage(true);
    try {
      if (syncPlatform === "heybox") {
        await openHeyboxPrivatePage(heyboxEntry);
      } else {
        await openDouyinPrivatePage();
      }
    } catch (err) {
      setSyncError(
        `打开${syncPlatform === "heybox" ? "小黑盒" : "抖音"}页面失败：${String(err)}`
      );
    } finally {
      setIsOpeningPage(false);
    }
  };

  const handleExtract = async () => {
    setSyncError(null);
    setIsExtracting(true);
    try {
      const res =
        syncPlatform === "heybox"
          ? await extractHeyboxVideosFromLoginWindow()
          : await extractVideosFromLoginWindow();
      setExtractResult(res);
      if (res.items.length === 0) {
        setSyncError(
          syncPlatform === "heybox"
            ? "当前页面未检测到小黑盒作品。请先在小黑盒窗口中登录账号，进入「创作者中心 / 个人主页」并向下滚动加载你的仅自己可见视频后再提取。"
            : "当前页面未检测到作品卡片。请先确认在抖音窗口已登录并打开了「我的 → 私密」，稍微向下滚动加载后再点提取。"
        );
        setSelectedIds(new Set());
      } else if (syncPlatform === "heybox") {
        const privates = res.items.filter((i) => Boolean(i.is_private));
        const defaultPick = privates.length > 0 ? privates : res.items;
        setSelectedIds(new Set(defaultPick.map((i) => i.aweme_id)));
      } else {
        setSelectedIds(new Set(res.items.map((i) => i.aweme_id)));
      }
    } catch (err) {
      setSyncError(String(err));
    } finally {
      setIsExtracting(false);
    }
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (!extractResult) return;
    setSelectedIds(new Set(extractResult.items.map((i) => i.aweme_id)));
  };

  const selectPrivateOnly = () => {
    if (!extractResult) return;
    setSelectedIds(
      new Set(
        extractResult.items
          .filter((i) => Boolean(i.is_private))
          .map((i) => i.aweme_id)
      )
    );
  };

  const selectNewOnly = () => {
    if (!extractResult) return;
    setSelectedIds(
      new Set(
        extractResult.items
          .filter((i) => !existingIds.has(i.aweme_id))
          .map((i) => i.aweme_id)
      )
    );
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleConfirmSync = () => {
    if (!extractResult) return;
    const chosen: ExtractedVideo[] = extractResult.items.filter((item) =>
      selectedIds.has(item.aweme_id)
    );
    if (chosen.length === 0) {
      setSyncError("请至少勾选 1 条作品");
      return;
    }

    const tags = parseTags(syncTag);
    const nowIso = new Date().toISOString();
    const videoItems: VideoItem[] = chosen.map((item) => {
      const plat: VideoPlatform =
        item.platform === "heybox" ||
        item.aweme_id.startsWith("heybox_") ||
        syncPlatform === "heybox"
          ? "heybox"
          : "douyin";
      const rawId = getRawSourceId(item.aweme_id);
      return {
        aweme_id: item.aweme_id,
        platform: plat,
        ...(item.source_url ? { source_url: item.source_url } : {}),
        title:
          item.title ||
          (plat === "heybox"
            ? `小黑盒视频 ${rawId.slice(-6)}`
            : `私密作品 ${rawId.slice(-6)}`),
        cover_url: item.cover_url || undefined,
        ...(item.cover_wide_url ? { cover_wide_url: item.cover_wide_url } : {}),
        tags,
        is_favorite: false,
        view_count: 0,
        created_at: item.created_at || nowIso,
      };
    });

    onImport(videoItems, true);
    setSyncError(null);
    onClose();
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsed: VideoItem[] = [];
    const seen = new Set<string>();
    const tags = parseTags(defaultTag);

    for (const line of lines) {
      const ref = extractVideoReference(line);
      if (!ref || seen.has(ref.aweme_id)) continue;
      seen.add(ref.aweme_id);

      const cleanedTitle = line
        .replace(/https?:\/\/\S+/g, "")
        .replace(ref.aweme_id, "")
        .replace(ref.raw_id, "")
        .trim();

      parsed.push({
        aweme_id: ref.aweme_id,
        platform: ref.platform,
        ...(ref.source_url ? { source_url: ref.source_url } : {}),
        title:
          cleanedTitle ||
          (ref.platform === "heybox"
            ? `小黑盒视频 ${ref.raw_id.slice(-6)}`
            : `私密作品 ${ref.raw_id.slice(-6)}`),
        tags,
        is_favorite: false,
        view_count: 0,
        created_at: new Date().toISOString(),
      });
    }

    if (parsed.length === 0) {
      setManualError(
        "未识别到有效的抖音或小黑盒链接 / 作品 ID（支持抖音 video/数字ID、小黑盒帖子分享链接或 heybox_ID）"
      );
      return;
    }

    onImport(parsed, false);
    setRawText("");
    setDefaultTag("");
    setManualError(null);
    onClose();
  };

  const applyBackupJsonText = (rawJson: string) => {
    setBackupError(null);
    if (!onImportBackup) return;
    try {
      const parsed = JSON.parse(rawJson.trim());
      if (Array.isArray(parsed)) {
        if (parsed.length === 0) {
          setBackupError("JSON 数组为空，未找到可导入的数据");
          return;
        }
        const first = parsed[0];
        if (first && typeof first === "object" && "aweme_id" in first) {
          onImportBackup(parsed as VideoItem[], null, false);
          setBackupPasteText("");
          onClose();
          return;
        }
        if (first && typeof first === "object" && "video_ids" in first) {
          onImportBackup(null, parsed as CategoryItem[], false);
          setBackupPasteText("");
          onClose();
          return;
        }
        setBackupError("无法识别数组格式：请导入备份文件、videos.json 或 categories.json");
        return;
      }

      if (parsed && typeof parsed === "object") {
        const vids = Array.isArray(parsed.videos)
          ? (parsed.videos as VideoItem[])
          : null;
        const cats = Array.isArray(parsed.categories)
          ? (parsed.categories as CategoryItem[])
          : null;
        if ((!vids || vids.length === 0) && (!cats || cats.length === 0)) {
          setBackupError("备份文件中未包含有效的 videos 或 categories 字段");
          return;
        }
        onImportBackup(vids, cats, false);
        setBackupPasteText("");
        onClose();
        return;
      }

      setBackupError("JSON 格式无效");
    } catch (err) {
      setBackupError(`解析 JSON 失败：${String(err)}`);
    }
  };

  const handleBackupFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      applyBackupJsonText(String(reader.result || ""));
    };
    reader.onerror = () => {
      setBackupError("读取所选文件失败");
    };
    reader.readAsText(file, "utf-8");
  };

  const handleExportClick = async () => {
    if (!onExportBackup) return;
    setBackupError(null);
    setIsExporting(true);
    try {
      await onExportBackup();
    } finally {
      setIsExporting(false);
    }
  };

  const android = isAndroidApp();

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: "var(--dpf-sab, 0px)" }}
        className="dpf-sheet-up flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-b-0 border-dy-border bg-dy-surface shadow-2xl sm:rounded-2xl sm:border-b"
      >
        {/* 头部与 Tab 切换 */}
        <div className="flex shrink-0 items-center justify-between border-b border-dy-border/80 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0 pr-2">
            <h2 className="text-sm font-semibold text-dy-text sm:text-base">
              同步 / 导入作品
            </h2>
            <p className="mt-0.5 text-[11px] text-dy-muted sm:text-xs">
              支持抖音私密作品与小黑盒仅自己可见视频 · 仅存轻索引与封面，绝不下载视频本体
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导入弹窗"
            className="rounded-lg p-1.5 text-dy-muted transition hover:bg-dy-card hover:text-dy-text"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab 栏（手机端三等分零裁切，桌面端自适应横向胶囊） */}
        <div className="grid shrink-0 grid-cols-3 gap-1.5 border-b border-dy-border/60 bg-dy-bg/40 px-3.5 py-2.5 sm:flex sm:gap-2 sm:px-5">
          <button
            type="button"
            onClick={() => setActiveTab("sync")}
            className={`rounded-lg px-2.5 py-1.5 text-center text-xs font-medium transition sm:px-3.5 ${
              activeTab === "sync"
                ? "bg-dy-accent text-white shadow-sm"
                : "bg-dy-card/70 text-dy-muted hover:text-dy-text"
            }`}
          >
            同步作品
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("backup")}
            className={`inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition sm:px-3.5 ${
              activeTab === "backup"
                ? "bg-dy-accent text-white shadow-sm"
                : "bg-dy-card/70 text-dy-muted hover:text-dy-text"
            }`}
          >
            <FileJson className="h-3.5 w-3.5 shrink-0" />
            <span>备份迁移</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("manual")}
            className={`rounded-lg px-2.5 py-1.5 text-center text-xs font-medium transition sm:px-3.5 ${
              activeTab === "manual"
                ? "bg-dy-accent text-white shadow-sm"
                : "bg-dy-card/70 text-dy-muted hover:text-dy-text"
            }`}
          >
            手动导入
          </button>
        </div>

        {activeTab === "sync" ? (
          <div className="flex flex-1 flex-col overflow-hidden p-4 sm:p-5">
            {/* 双平台切换胶囊（抖音 / 小黑盒，桌面端与安卓客户端均支持） */}
            {isTauriRuntime() && (
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-dy-bg/80 p-1">
                  <button
                    type="button"
                    onClick={() => switchSyncPlatform("douyin")}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                      syncPlatform === "douyin"
                        ? "bg-white/[0.14] text-white shadow-sm"
                        : "text-dy-muted hover:text-white"
                    }`}
                  >
                    抖音私密页
                  </button>
                  <button
                    type="button"
                    onClick={() => switchSyncPlatform("heybox")}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                      syncPlatform === "heybox"
                        ? "bg-[#4A78D6] text-white shadow-sm"
                        : "text-dy-muted hover:text-white"
                    }`}
                  >
                    小黑盒仅自己可见
                  </button>
                </div>
                <span className="hidden text-[11px] text-dy-muted sm:inline">
                  {syncPlatform === "heybox"
                    ? "登录态与抖音完全隔离，支持 MP4 / HLS"
                    : "仅被动记录你滚动浏览的私密作品"}
                </span>
              </div>
            )}

            {/* 两步操作条 */}
            <div className="rounded-xl border border-dy-border/80 bg-dy-bg/70 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center gap-2">
                {syncPlatform === "heybox" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleOpenPrivatePage("creator")}
                      disabled={isOpeningPage}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-dy-border bg-dy-card px-3.5 py-2 text-xs font-medium text-dy-text transition hover:border-[#4A78D6]/70 hover:bg-dy-surface disabled:opacity-50"
                    >
                      {isOpeningPage ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ExternalLink className="h-3.5 w-3.5 text-[#6E9BF2]" />
                      )}
                      1. 打开小黑盒创作者中心
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenPrivatePage("profile")}
                      disabled={isOpeningPage}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-2 text-xs text-dy-muted transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
                      title="如果在个人主页查看仅自己可见帖子，可点此打开"
                    >
                      个人主页
                    </button>

                    <button
                      type="button"
                      onClick={handleExtract}
                      disabled={isExtracting}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#4A78D6] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#5785E3] disabled:opacity-50"
                    >
                      {isExtracting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      2. 提取当前已加载作品
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleOpenPrivatePage("creator")}
                      disabled={isOpeningPage}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-dy-border bg-dy-card px-3.5 py-2 text-xs font-medium text-dy-text transition hover:border-dy-accent/60 hover:bg-dy-surface disabled:opacity-50"
                    >
                      {isOpeningPage ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ExternalLink className="h-3.5 w-3.5 text-dy-accent" />
                      )}
                      1. 打开抖音私密页
                    </button>

                    <button
                      type="button"
                      onClick={handleExtract}
                      disabled={isExtracting}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-dy-accent px-3.5 py-2 text-xs font-medium text-white transition hover:bg-dy-accent/90 disabled:opacity-50"
                    >
                      {isExtracting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      2. 提取当前已加载作品
                    </button>
                  </>
                )}
              </div>

              {syncPlatform === "heybox" ? (
                <ol className="mt-3 space-y-1 text-[11px] leading-relaxed text-dy-muted">
                  <li>
                    • 点「打开小黑盒创作者中心」（或「个人主页」），使用手机号验证码 / 密码或小黑盒 App 扫码登录你的账号（官网首页中间的二维码为 App 下载码，请点右上角「登录」）。
                  </li>
                  <li>
                    • 切换到你的<span className="text-dy-text">「内容管理 / 我的视频」</span>并向下滚动加载出带有「仅自己可见」标记的视频（后台仅被动记录页面数据）。
                  </li>
                  <li>
                    •{" "}
                    {android
                      ? "滚完后直接点击内置页面底部的「一键提取导入」即可回到这里勾选入库；若网页端未列出某条帖子，也可去「手动导入」粘贴分享链接。"
                      : "回到这里点「提取当前已加载作品」勾选入库；若网页端未列出某条帖子，也可直接去「手动导入」粘贴帖子分享链接。"}
                  </li>
                </ol>
              ) : (
                <ol className="mt-3 space-y-1 text-[11px] leading-relaxed text-dy-muted">
                  <li>
                    • 点「打开抖音私密页」后会自动尝试切到
                    <span className="text-dy-text">「我的 → 作品 → 私密作品 🔒」</span>
                    （如未登录可先在内置页面用验证码/密码登录）。
                  </li>
                  <li>
                    • 手动向下滚动直到加载完你的私密作品（后台会自动被动记录滚过的私密列表，不发额外爬虫请求）。
                  </li>
                  <li>
                    •{" "}
                    {android
                      ? "滚完后直接点击内置页面底部的「提取并导入」，即可回到这里确认入库并自动缓存封面。"
                      : "滚完后回到这里点击「提取当前已加载作品」，确认无误后一键入库并自动缓存本地封面图。"}
                  </li>
                </ol>
              )}
            </div>

            {syncError && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{syncError}</span>
              </div>
            )}

            {/* 提取预览列表 */}
            {extractResult && extractResult.items.length > 0 && (
              <div className="mt-3.5 flex flex-1 flex-col overflow-hidden">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-dy-text">
                      共识别 {extractResult.items.length} 条
                    </span>
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                      新增 {newOnlyCount} 条
                    </span>
                    {syncPlatform === "heybox" && privateOnlyCount > 0 && (
                      <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[11px] text-violet-300">
                        仅自己可见 {privateOnlyCount} 条
                      </span>
                    )}
                    {!extractResult.is_private_page && (
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                        {syncPlatform === "heybox"
                          ? "请确认当前在自己的内容管理/主页"
                          : "当前似乎不在「私密」页，请确认内容"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px]">
                    {syncPlatform === "heybox" && privateOnlyCount > 0 && (
                      <button
                        type="button"
                        onClick={selectPrivateOnly}
                        className="rounded bg-violet-500/15 px-2 py-1 text-violet-200 hover:bg-violet-500/25"
                      >
                        仅选私密
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={selectAll}
                      className="rounded bg-dy-card px-2 py-1 text-dy-muted hover:text-dy-text"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={selectNewOnly}
                      className="rounded bg-dy-card px-2 py-1 text-dy-muted hover:text-dy-text"
                    >
                      仅选新增
                    </button>
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="rounded bg-dy-card px-2 py-1 text-dy-muted hover:text-dy-text"
                    >
                      清空
                    </button>
                  </div>
                </div>

                <div className="flex-1 space-y-1.5 overflow-y-auto rounded-xl border border-dy-border/70 bg-dy-bg/60 p-2">
                  {extractResult.items.map((item) => {
                    const checked = selectedIds.has(item.aweme_id);
                    const existed = existingIds.has(item.aweme_id);
                    return (
                      <button
                        key={item.aweme_id}
                        type="button"
                        onClick={() => toggleSelectId(item.aweme_id)}
                        className={`flex w-full items-center gap-3 rounded-lg border px-2.5 py-2 text-left transition ${
                          checked
                            ? "border-dy-accent/40 bg-dy-card/90"
                            : "border-transparent bg-dy-surface/50 opacity-60 hover:opacity-90"
                        }`}
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4 shrink-0 text-dy-accent" />
                        ) : (
                          <Square className="h-4 w-4 shrink-0 text-dy-muted" />
                        )}

                        <div className="h-12 w-9 shrink-0 overflow-hidden rounded bg-dy-bg">
                          {item.cover_url ? (
                            <img
                              src={item.cover_url}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-dy-muted/40">
                              <Film className="h-4 w-4" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-dy-text">
                            {item.title ||
                              (syncPlatform === "heybox"
                                ? `小黑盒视频 ${getRawSourceId(item.aweme_id).slice(-6)}`
                                : `私密作品 ${item.aweme_id.slice(-6)}`)}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-dy-muted">
                            <span>{getRawSourceId(item.aweme_id)}</span>
                            {item.is_private && (
                              <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-sans text-[10px] text-violet-200">
                                仅自己可见
                              </span>
                            )}
                            {syncPlatform === "heybox" && item.has_video && (
                              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-sans text-[10px] text-sky-200">
                                视频
                              </span>
                            )}
                            {existed && (
                              <span className="rounded bg-white/10 px-1.5 py-0.5 font-sans text-[10px] text-dy-muted">
                                已在库中（可刷新封面）
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
                  <input
                    type="text"
                    value={syncTag}
                    onChange={(e) => setSyncTag(e.target.value)}
                    placeholder="可选：为新增作品统一打标签（空格分隔）"
                    className="min-w-[180px] flex-1 rounded-lg border border-dy-border bg-dy-bg px-3 py-2 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                  />

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg bg-dy-card px-3.5 py-2 text-xs text-dy-muted hover:text-dy-text"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmSync}
                      disabled={selectedIds.size === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-dy-accent px-4 py-2 text-xs font-medium text-white transition hover:bg-dy-accent/90 disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      导入 {selectedIds.size} 条并缓存封面
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : activeTab === "backup" ? (
          <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
            <div className="rounded-xl border border-dy-border/80 bg-dy-bg/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-white">
                    导出完整数据备份（含两级分类、标签、备注与旋转角度）
                  </h3>
                  <p className="mt-1 text-[11px] text-dy-muted">
                    当前库：{totalVideosCount} 条视频 · {totalCategoriesCount} 个分类。导出单个
                    JSON 文件后，发到手机或电脑即可一键恢复全部整理成果。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportClick}
                  disabled={isExporting || (totalVideosCount === 0 && totalCategoriesCount === 0)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-dy-card px-3.5 py-2 text-xs font-medium text-white transition hover:border-dy-accent/60 hover:bg-dy-accent/15 disabled:opacity-40"
                >
                  {isExporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-dy-accent" />
                  )}
                  导出 JSON 备份
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-dy-border/80 bg-dy-bg/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-white">
                    从 JSON 备份文件导入 / 恢复
                  </h3>
                  <p className="mt-1 text-[11px] text-dy-muted">
                    支持本应用导出的完整备份文件，也直接兼容电脑端{" "}
                    <code className="text-white/80">videos.json</code> 或{" "}
                    <code className="text-white/80">categories.json</code>。
                  </p>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json,text/plain"
                  onChange={handleBackupFilePicked}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-dy-accent px-4 py-2 text-xs font-medium text-white transition hover:bg-dy-accent/90 active:scale-95"
                >
                  <Upload className="h-3.5 w-3.5" />
                  选择 JSON 文件导入
                </button>
              </div>

              <div className="border-t border-white/[0.06] pt-3">
                <label className="mb-1.5 block text-[11px] text-dy-muted">
                  或直接粘贴备份 JSON 内容：
                </label>
                <textarea
                  rows={4}
                  value={backupPasteText}
                  onChange={(e) => {
                    setBackupPasteText(e.target.value);
                    setBackupError(null);
                  }}
                  placeholder='{"videos": [...], "categories": [...]}'
                  className="w-full rounded-xl border border-dy-border bg-dy-surface p-2.5 font-mono text-[11px] text-dy-text placeholder:text-dy-muted/50 focus:border-dy-accent focus:outline-none"
                />
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    disabled={!backupPasteText.trim()}
                    onClick={() => applyBackupJsonText(backupPasteText)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-dy-accent disabled:opacity-35"
                  >
                    解析并恢复粘贴内容
                  </button>
                </div>
              </div>
            </div>

            {backupError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{backupError}</span>
              </div>
            )}
          </div>
        ) : (
          <form
            onSubmit={handleManualSubmit}
            className="flex-1 space-y-3.5 overflow-y-auto p-4 sm:p-5"
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-dy-text">
                抖音 / 小黑盒链接或作品 ID（每行一条，自动识别来源）
              </label>
              <textarea
                rows={7}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  setManualError(null);
                }}
                placeholder={
                  "支持混贴抖音与小黑盒链接，例如：\nhttps://www.douyin.com/video/7321098765432109876\nhttps://www.xiaoheihe.cn/app/bbs/link/123456789 我的小黑盒视频\nheybox_123456789 自定义标题"
                }
                className="w-full rounded-xl border border-dy-border bg-dy-bg p-3 font-mono text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-dy-text">
                批量附加标签（可选，空格或逗号分隔）
              </label>
              <input
                type="text"
                value={defaultTag}
                onChange={(e) => setDefaultTag(e.target.value)}
                placeholder="例如：日常 穿搭 2026"
                className="w-full rounded-xl border border-dy-border bg-dy-bg px-3 py-2 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
              />
            </div>

            {manualError && <p className="text-xs text-rose-400">{manualError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-dy-card px-4 py-2 text-xs text-dy-muted hover:text-dy-text"
              >
                取消
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-dy-accent px-4 py-2 text-xs font-medium text-white hover:bg-dy-accent/90"
              >
                <Plus className="h-3.5 w-3.5" />
                添加到作品库
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
