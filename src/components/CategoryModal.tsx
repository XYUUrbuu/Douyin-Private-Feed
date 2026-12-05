import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  Film,
  Folder,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { resolveCoverSrc } from "../lib/tauriBridge";
import {
  CATEGORY_COLOR_PRESETS,
  CategoryColorKey,
  CategoryItem,
  getCategoryColorStyle,
  VideoItem,
} from "../types/video";

interface CategoryModalProps {
  isOpen: boolean;
  initialCategoryId?: string | null;
  categories: CategoryItem[];
  videos: VideoItem[];
  dataDir?: string | null;
  onClose: () => void;
  onCreateCategory: (name: string, color: CategoryColorKey) => CategoryItem | null;
  onRenameCategory: (
    categoryId: string,
    name: string,
    color: CategoryColorKey
  ) => void;
  onDeleteCategory: (categoryId: string) => void;
  onSetCategoryVideos: (categoryId: string, videoIds: string[]) => void;
}

type VideoScope = "all" | "in_group" | "uncategorized";

const PickerCover: React.FC<{
  video: VideoItem;
  dataDir?: string | null;
}> = ({ video, dataDir }) => {
  const src = resolveCoverSrc(video, dataDir);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 text-dy-muted/40">
        <Film className="h-6 w-6" />
        <span className="mt-1 font-mono text-[9px]">
          {video.aweme_id.slice(-6)}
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
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  );
};

export const CategoryModal: React.FC<CategoryModalProps> = ({
  isOpen,
  initialCategoryId,
  categories,
  videos,
  dataDir,
  onClose,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onSetCategoryVideos,
}) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<CategoryColorKey>("rose");

  // 重命名状态
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [editingColor, setEditingColor] = useState<CategoryColorKey>("rose");

  // 右侧视频筛选状态
  const [videoSearch, setVideoSearch] = useState("");
  const [videoScope, setVideoScope] = useState<VideoScope>("all");

  // 打开弹窗时定位到指定分类或第一个分类
  useEffect(() => {
    if (!isOpen) return;
    if (
      initialCategoryId &&
      categories.some((c) => c.id === initialCategoryId)
    ) {
      setActiveId(initialCategoryId);
    } else if (categories.length > 0) {
      setActiveId((prev) =>
        prev && categories.some((c) => c.id === prev) ? prev : categories[0].id
      );
    } else {
      setActiveId(null);
    }
    setVideoSearch("");
    setVideoScope("all");
    setEditingId(null);
  }, [isOpen, initialCategoryId]);

  // 分类删除后自动切到相邻分类
  useEffect(() => {
    if (!isOpen) return;
    if (activeId && !categories.some((c) => c.id === activeId)) {
      setActiveId(categories[0]?.id || null);
    }
  }, [categories, activeId, isOpen]);

  const activeCategory = useMemo(
    () => categories.find((c) => c.id === activeId) || null,
    [categories, activeId]
  );

  const activeVideoSet = useMemo(
    () => new Set(activeCategory?.video_ids || []),
    [activeCategory]
  );

  // 所有已归入任意分组的视频 ID（供“仅看未归组”筛选使用）
  const anyCategorizedSet = useMemo(() => {
    const s = new Set<string>();
    categories.forEach((c) => c.video_ids.forEach((id) => s.add(id)));
    return s;
  }, [categories]);

  const validVideoIdSet = useMemo(
    () => new Set(videos.map((v) => v.aweme_id)),
    [videos]
  );

  const filteredVideos = useMemo(() => {
    const q = videoSearch.trim().toLowerCase();
    return videos.filter((v) => {
      if (videoScope === "in_group" && !activeVideoSet.has(v.aweme_id)) {
        return false;
      }
      if (videoScope === "uncategorized" && anyCategorizedSet.has(v.aweme_id)) {
        return false;
      }
      if (q) {
        const hitTitle = v.title.toLowerCase().includes(q);
        const hitTag = v.tags.some((t) => t.toLowerCase().includes(q));
        const hitNote = (v.note || "").toLowerCase().includes(q);
        const hitId = v.aweme_id.includes(q);
        if (!hitTitle && !hitTag && !hitNote && !hitId) return false;
      }
      return true;
    });
  }, [videos, videoScope, videoSearch, activeVideoSet, anyCategorizedSet]);

  if (!isOpen) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created = onCreateCategory(trimmed, newColor);
    if (created) {
      setActiveId(created.id);
      setNewName("");
      // 自动轮换下一个预设颜色
      const idx = CATEGORY_COLOR_PRESETS.findIndex((c) => c.key === newColor);
      setNewColor(
        CATEGORY_COLOR_PRESETS[(idx + 1) % CATEGORY_COLOR_PRESETS.length].key
      );
    }
  };

  const startEdit = (cat: CategoryItem) => {
    setEditingId(cat.id);
    setEditingName(cat.name);
    setEditingColor(
      (CATEGORY_COLOR_PRESETS.find((c) => c.key === cat.color)?.key ||
        "rose") as CategoryColorKey
    );
  };

  const saveEdit = () => {
    if (!editingId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameCategory(editingId, trimmed, editingColor);
    }
    setEditingId(null);
  };

  const toggleVideoInActive = (awemeId: string) => {
    if (!activeCategory) return;
    const next = new Set(activeCategory.video_ids);
    if (next.has(awemeId)) {
      next.delete(awemeId);
    } else {
      next.add(awemeId);
    }
    onSetCategoryVideos(activeCategory.id, Array.from(next));
  };

  const selectAllFiltered = () => {
    if (!activeCategory) return;
    const next = new Set(activeCategory.video_ids);
    filteredVideos.forEach((v) => next.add(v.aweme_id));
    onSetCategoryVideos(activeCategory.id, Array.from(next));
  };

  const unselectAllFiltered = () => {
    if (!activeCategory) return;
    const removeSet = new Set(filteredVideos.map((v) => v.aweme_id));
    const next = activeCategory.video_ids.filter((id) => !removeSet.has(id));
    onSetCategoryVideos(activeCategory.id, next);
  };

  const uncategorizedTotal = videos.filter(
    (v) => !anyCategorizedSet.has(v.aweme_id)
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-dy-border bg-dy-surface shadow-2xl">
        {/* 弹窗标题栏 */}
        <div className="flex shrink-0 items-center justify-between border-b border-dy-border/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-dy-accent/15 text-dy-accent">
              <Folder className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-dy-text">
                分类分组管理
              </h2>
              <p className="text-[11px] text-dy-muted">
                左侧创建与管理分类，右侧直接点击封面勾选该分组包含的视频（支持一条视频属于多个分组，实时自动保存）
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-dy-muted transition hover:bg-dy-card hover:text-dy-text"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 主体：左分类列表 + 右视频勾选网格 */}
        <div className="flex flex-1 overflow-hidden">
          {/* 左侧：分类列表与新建 */}
          <aside className="flex w-64 shrink-0 flex-col border-r border-dy-border/70 bg-dy-bg/50">
            <form
              onSubmit={handleCreate}
              className="border-b border-dy-border/60 p-3.5"
            >
              <label className="mb-1.5 block text-[11px] font-medium text-dy-muted">
                新建分类分组
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="输入分组名（如 精选）"
                  className="min-w-0 flex-1 rounded-lg border border-dy-border bg-dy-bg px-2.5 py-1.5 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newName.trim()}
                  className="inline-flex shrink-0 items-center justify-center rounded-lg bg-dy-accent px-2.5 text-white transition hover:bg-dy-accent/90 disabled:opacity-40"
                  title="新建分类"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              {/* 颜色点选 */}
              <div className="mt-2.5 flex items-center gap-1.5">
                {CATEGORY_COLOR_PRESETS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setNewColor(c.key)}
                    title={c.label}
                    className={`h-4 w-4 rounded-full transition ${c.dot} ${
                      newColor === c.key
                        ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-dy-bg"
                        : "opacity-60 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </form>

            <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
              {categories.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-3 py-10 text-center text-dy-muted">
                  <FolderPlus className="mb-2 h-7 w-7 opacity-40" />
                  <p className="text-xs">还没有分类分组</p>
                  <p className="mt-1 text-[11px] opacity-75">
                    在上方输入名称即可创建第一个分组
                  </p>
                </div>
              ) : (
                categories.map((cat) => {
                  const isActive = cat.id === activeId;
                  const style = getCategoryColorStyle(cat.color);
                  const count = cat.video_ids.filter((id) =>
                    validVideoIdSet.has(id)
                  ).length;

                  if (editingId === cat.id) {
                    return (
                      <div
                        key={cat.id}
                        className="rounded-xl border border-dy-accent/60 bg-dy-card p-2.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveEdit();
                            if (e.key === "Escape") setEditingId(null);
                          }}
                          className="w-full rounded-md border border-dy-border bg-dy-bg px-2 py-1 text-xs text-dy-text focus:border-dy-accent focus:outline-none"
                        />
                        <div className="mt-2 flex items-center justify-between">
                          <div className="flex gap-1">
                            {CATEGORY_COLOR_PRESETS.map((c) => (
                              <button
                                key={c.key}
                                type="button"
                                onClick={() => setEditingColor(c.key)}
                                className={`h-3.5 w-3.5 rounded-full ${c.dot} ${
                                  editingColor === c.key
                                    ? "ring-2 ring-white"
                                    : "opacity-55 hover:opacity-100"
                                }`}
                              />
                            ))}
                          </div>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded px-1.5 py-0.5 text-[11px] text-dy-muted hover:text-dy-text"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={saveEdit}
                              className="rounded bg-dy-accent px-2 py-0.5 text-[11px] font-medium text-white"
                            >
                              保存
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={cat.id}
                      onClick={() => setActiveId(cat.id)}
                      className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 transition ${
                        isActive
                          ? "bg-dy-card text-white ring-1 ring-white/15"
                          : "text-dy-muted hover:bg-dy-card/50 hover:text-dy-text"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`}
                        />
                        <span className="truncate text-xs font-medium">
                          {cat.name}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-dy-text">
                          {count}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startEdit(cat);
                          }}
                          className="rounded p-1 text-dy-muted opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
                          title="重命名 / 换色"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteCategory(cat.id);
                          }}
                          className="rounded p-1 text-dy-muted opacity-0 transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100"
                          title="删除分组（不会删除视频本身）"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* 右侧：当前分组内的视频可视化勾选器 */}
          <section className="flex flex-1 flex-col overflow-hidden bg-dy-bg/20">
            {!activeCategory ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-dy-muted">
                <FolderPlus className="mb-3 h-10 w-10 opacity-30" />
                <p className="text-sm font-medium text-dy-text">
                  请先在左侧创建或选择一个分组
                </p>
                <p className="mt-1 text-xs">
                  创建后可在这里通过封面网格快速勾选属于该分组的视频
                </p>
              </div>
            ) : (
              <>
                {/* 右侧顶部工具栏 */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-dy-border/60 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        getCategoryColorStyle(activeCategory.color).dot
                      }`}
                    />
                    <span className="text-sm font-semibold text-white">
                      {activeCategory.name}
                    </span>
                    <span className="rounded-full bg-dy-accent/15 px-2.5 py-0.5 text-[11px] font-medium text-dy-accent">
                      已选{" "}
                      {
                        activeCategory.video_ids.filter((id) =>
                          validVideoIdSet.has(id)
                        ).length
                      }{" "}
                      / {videos.length} 条
                    </span>
                  </div>

                  <div className="relative w-60">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dy-muted" />
                    <input
                      type="text"
                      value={videoSearch}
                      onChange={(e) => setVideoSearch(e.target.value)}
                      placeholder="搜标题 / ID / 标签快速找..."
                      className="w-full rounded-full border border-dy-border bg-dy-bg py-1.5 pl-8 pr-3 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                    />
                  </div>
                </div>

                {/* 筛选视图 + 批量勾选条 */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-dy-border/40 px-4 py-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: "all", label: `全部视频 (${videos.length})` },
                        {
                          id: "in_group",
                          label: `仅看组内 (${
                            activeCategory.video_ids.filter((id) =>
                              validVideoIdSet.has(id)
                            ).length
                          })`,
                        },
                        {
                          id: "uncategorized",
                          label: `仅看未归组 (${uncategorizedTotal})`,
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setVideoScope(tab.id)}
                        className={`rounded-full px-2.5 py-1 transition ${
                          videoScope === tab.id
                            ? "bg-dy-text font-medium text-dy-bg"
                            : "bg-dy-card/70 text-dy-muted hover:text-dy-text"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={selectAllFiltered}
                      disabled={filteredVideos.length === 0}
                      className="inline-flex items-center gap-1 rounded-md bg-dy-card px-2.5 py-1 text-dy-text transition hover:bg-dy-accent disabled:opacity-40"
                    >
                      <CheckSquare className="h-3 w-3" />
                      全选当前筛选 ({filteredVideos.length})
                    </button>
                    <button
                      type="button"
                      onClick={unselectAllFiltered}
                      disabled={filteredVideos.length === 0}
                      className="inline-flex items-center gap-1 rounded-md bg-dy-card px-2.5 py-1 text-dy-muted transition hover:text-dy-text disabled:opacity-40"
                    >
                      <Square className="h-3 w-3" />
                      移出当前筛选
                    </button>
                  </div>
                </div>

                {/* 4 列可视化封面勾选网格 */}
                <div className="flex-1 overflow-y-auto p-4">
                  {filteredVideos.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center text-xs text-dy-muted">
                      没有符合条件的视频
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
                      {filteredVideos.map((video) => {
                        const checked = activeVideoSet.has(video.aweme_id);
                        return (
                          <button
                            key={video.aweme_id}
                            type="button"
                            onClick={() => toggleVideoInActive(video.aweme_id)}
                            className={`group flex flex-col text-left transition ${
                              checked ? "opacity-100" : "opacity-75 hover:opacity-100"
                            }`}
                          >
                            <div
                              className={`relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-dy-card transition ${
                                checked
                                  ? "ring-2 ring-dy-accent shadow-lg shadow-dy-accent/20"
                                  : "ring-1 ring-white/10 group-hover:ring-white/30"
                              }`}
                            >
                              <PickerCover video={video} dataDir={dataDir} />

                              {/* 右上角勾选状态角标 */}
                              <div
                                className={`absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full transition ${
                                  checked
                                    ? "bg-dy-accent text-white shadow"
                                    : "border border-white/40 bg-black/55 text-transparent group-hover:border-white"
                                }`}
                              >
                                <Check className="h-3.5 w-3.5 stroke-[3]" />
                              </div>

                              {/* 底部渐变确保状态清晰 */}
                              {checked && (
                                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 py-1.5">
                                  <span className="text-[10px] font-medium text-rose-200">
                                    已加入
                                  </span>
                                </div>
                              )}
                            </div>

                            <p
                              className="mt-1.5 line-clamp-1 text-[11px] text-dy-text/90"
                              title={video.title}
                            >
                              {video.title}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>

        {/* 底部完成栏 */}
        <div className="flex shrink-0 items-center justify-between border-t border-dy-border/80 bg-dy-bg/50 px-5 py-3 text-xs text-dy-muted">
          <span>所有分组与勾选修改已自动保存到本地 categories.json</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-dy-accent px-5 py-1.5 text-xs font-medium text-white transition hover:bg-dy-accent/90"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
