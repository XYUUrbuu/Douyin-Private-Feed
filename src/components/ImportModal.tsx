import React, { useMemo, useState } from "react";
import {
  CheckSquare,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Square,
  X,
  AlertTriangle,
} from "lucide-react";
import {
  extractVideosFromLoginWindow,
  isTauriRuntime,
  openDouyinPrivatePage,
} from "../lib/tauriBridge";
import {
  extractAwemeId,
  ExtractedVideo,
  ExtractResult,
  VideoItem,
} from "../types/video";

interface ImportModalProps {
  isOpen: boolean;
  existingIds: Set<string>;
  onClose: () => void;
  onImport: (newItems: VideoItem[], autoCacheCovers?: boolean) => void;
}

type ImportTab = "sync" | "manual";

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  existingIds,
  onClose,
  onImport,
}) => {
  const [activeTab, setActiveTab] = useState<ImportTab>(
    isTauriRuntime() ? "sync" : "manual"
  );

  // 手动粘贴状态
  const [rawText, setRawText] = useState("");
  const [defaultTag, setDefaultTag] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  // 半自动同步状态
  const [syncTag, setSyncTag] = useState("");
  const [isOpeningPage, setIsOpeningPage] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [extractResult, setExtractResult] = useState<ExtractResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const newOnlyCount = useMemo(() => {
    if (!extractResult) return 0;
    return extractResult.items.filter((i) => !existingIds.has(i.aweme_id))
      .length;
  }, [extractResult, existingIds]);

  if (!isOpen) return null;

  const parseTags = (raw: string) =>
    raw
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

  const handleOpenPrivatePage = async () => {
    setSyncError(null);
    setIsOpeningPage(true);
    try {
      await openDouyinPrivatePage();
    } catch (err) {
      setSyncError(`打开抖音私密页失败：${String(err)}`);
    } finally {
      setIsOpeningPage(false);
    }
  };

  const handleExtract = async () => {
    setSyncError(null);
    setIsExtracting(true);
    try {
      const res = await extractVideosFromLoginWindow();
      setExtractResult(res);
      if (res.items.length === 0) {
        setSyncError(
          "当前页面未检测到作品卡片。请先确认在抖音窗口已登录并打开了「我的 → 私密」，稍微向下滚动加载后再点提取。"
        );
        setSelectedIds(new Set());
      } else {
        // 默认选中全部提取出的条目（已存在的导入时会自动保留原有标签/收藏并刷新缺失封面）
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
    const videoItems: VideoItem[] = chosen.map((item) => ({
      aweme_id: item.aweme_id,
      title: item.title || `私密作品 ${item.aweme_id.slice(-6)}`,
      cover_url: item.cover_url || undefined,
      tags,
      is_favorite: false,
      view_count: 0,
      created_at: item.created_at || nowIso,
    }));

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
      const id = extractAwemeId(line);
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const cleanedTitle = line
        .replace(/https?:\/\/\S+/g, "")
        .replace(id, "")
        .trim();

      parsed.push({
        aweme_id: id,
        title: cleanedTitle || `私密作品 ${id.slice(-6)}`,
        tags,
        is_favorite: false,
        view_count: 0,
        created_at: new Date().toISOString(),
      });
    }

    if (parsed.length === 0) {
      setManualError(
        "未识别到有效的抖音视频 ID 或链接（请粘贴含 video/数字ID 或纯数字 ID 的内容）"
      );
      return;
    }

    onImport(parsed, false);
    setRawText("");
    setDefaultTag("");
    setManualError(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-dy-border bg-dy-surface shadow-2xl">
        {/* 头部与 Tab 切换 */}
        <div className="flex shrink-0 items-center justify-between border-b border-dy-border/80 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-dy-text">
              同步 / 导入抖音私密作品
            </h2>
            <p className="mt-0.5 text-xs text-dy-muted">
              本地仅保存轻索引和封面缩略图，绝不下载视频本体
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-dy-muted transition hover:bg-dy-card hover:text-dy-text"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab 栏 */}
        <div className="flex shrink-0 gap-2 border-b border-dy-border/60 bg-dy-bg/40 px-5 py-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("sync")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              activeTab === "sync"
                ? "bg-dy-accent text-white shadow-sm"
                : "bg-dy-card/70 text-dy-muted hover:text-dy-text"
            }`}
          >
            从抖音私密页同步（推荐）
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("manual")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              activeTab === "manual"
                ? "bg-dy-accent text-white shadow-sm"
                : "bg-dy-card/70 text-dy-muted hover:text-dy-text"
            }`}
          >
            手动粘贴链接 / ID
          </button>
        </div>

        {activeTab === "sync" ? (
          <div className="flex flex-1 flex-col overflow-hidden p-5">
            {/* 两步操作条 */}
            <div className="rounded-xl border border-dy-border/80 bg-dy-bg/70 p-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleOpenPrivatePage}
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
              </div>

              <ol className="mt-3 space-y-1 text-[11px] leading-relaxed text-dy-muted">
                <li>
                  • 点「打开抖音私密页」后会自动尝试切到
                  <span className="text-dy-text">「我的 → 作品 → 私密作品 🔒」</span>
                  （如未自动切换，请手动点一下「私密作品」子标签）。
                </li>
                <li>
                  • 手动向下滚动直到加载完你的 200+ 条私密作品（后台会自动被动记录滚过的私密列表，不受虚拟滚动影响，也不发额外爬虫请求）。
                </li>
                <li>
                  • 滚完后回到这里点击「提取当前已加载作品」，确认无误后一键入库并自动缓存本地封面图。
                </li>
              </ol>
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
                    {!extractResult.is_private_page && (
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                        当前似乎不在「私密」页，请确认内容
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px]">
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
                            {item.title || `私密作品 ${item.aweme_id.slice(-6)}`}
                          </p>
                          <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-dy-muted">
                            <span>{item.aweme_id}</span>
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

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <input
                    type="text"
                    value={syncTag}
                    onChange={(e) => setSyncTag(e.target.value)}
                    placeholder="可选：为新增作品统一打标签（空格分隔）"
                    className="min-w-[220px] flex-1 rounded-lg border border-dy-border bg-dy-bg px-3 py-2 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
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
        ) : (
          <form onSubmit={handleManualSubmit} className="space-y-3.5 p-5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-dy-text">
                视频链接 / 作品 ID（每行一条）
              </label>
              <textarea
                rows={7}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  setManualError(null);
                }}
                placeholder={
                  "例如：\nhttps://www.douyin.com/video/7321098765432109876\n7321098765432109877 我的自定义标题"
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
