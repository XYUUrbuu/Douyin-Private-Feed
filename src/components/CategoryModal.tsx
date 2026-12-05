import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  CornerDownRight,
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
  getChildCategories,
  getEffectiveCategoryVideoSet,
  getRootCategories,
  VideoItem,
} from "../types/video";

interface CategoryModalProps {
  isOpen: boolean;
  initialCategoryId?: string | null;
  initialCreateParentId?: string | null;
  categories: CategoryItem[];
  videos: VideoItem[];
  dataDir?: string | null;
  onClose: () => void;
  onCreateCategory: (
    name: string,
    color: CategoryColorKey,
    parentId?: string | null
  ) => CategoryItem | null;
  onRenameCategory: (
    categoryId: string,
    name: string,
    color: CategoryColorKey
  ) => void;
  onDeleteCategory: (categoryId: string) => void;
  onSetCategoryVideos: (categoryId: string, videoIds: string[]) => void;
}

type VideoScope = "all" | "in_group" | "uncategorized" | "in_parent";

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
  initialCreateParentId,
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

  // 二级子分类内联新建状态（仅允许挂在一级分类下，最多两级）
  const [creatingSubParentId, setCreatingSubParentId] = useState<string | null>(
    null
  );
  const [newSubName, setNewSubName] = useState("");
  const [newSubColor, setNewSubColor] = useState<CategoryColorKey>("sky");

  // 重命名状态
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [editingColor, setEditingColor] = useState<CategoryColorKey>("rose");

  // 右侧视频筛选状态
  const [videoSearch, setVideoSearch] = useState("");
  const [videoScope, setVideoScope] = useState<VideoScope>("all");

  const rootCategories = useMemo(
    () => getRootCategories(categories),
    [categories]
  );

  const validVideoIdSet = useMemo(
    () => new Set(videos.map((v) => v.aweme_id)),
    [videos]
  );

  // 打开弹窗时定位到指定分类或第一个一级分类；若带 initialCreateParentId 则直接展开二级新建框
  useEffect(() => {
    if (!isOpen) return;
    let nextActive: string | null = null;
    if (
      initialCategoryId &&
      categories.some((c) => c.id === initialCategoryId)
    ) {
      nextActive = initialCategoryId;
    } else if (rootCategories.length > 0) {
      nextActive =
        activeId && categories.some((c) => c.id === activeId)
          ? activeId
          : rootCategories[0].id;
    }
    setActiveId(nextActive);
    setVideoSearch("");
    setEditingId(null);

    if (
      initialCreateParentId &&
      categories.some((c) => c.id === initialCreateParentId && !c.parent_id)
    ) {
      setCreatingSubParentId(initialCreateParentId);
      setNewSubName("");
      const parent = categories.find((c) => c.id === initialCreateParentId);
      const idx = CATEGORY_COLOR_PRESETS.findIndex(
        (c) => c.key === parent?.color
      );
      setNewSubColor(
        CATEGORY_COLOR_PRESETS[
          ((idx >= 0 ? idx : 0) + 1) % CATEGORY_COLOR_PRESETS.length
        ].key
      );
    } else {
      setCreatingSubParentId(null);
      setNewSubName("");
    }

    const activeCat = nextActive
      ? categories.find((c) => c.id === nextActive)
      : null;
    if (activeCat?.parent_id) {
      const parentSet = getEffectiveCategoryVideoSet(
        categories,
        activeCat.parent_id,
        validVideoIdSet
      );
      setVideoScope(parentSet.size > 0 ? "in_parent" : "all");
    } else {
      setVideoScope("all");
    }
  }, [isOpen, initialCategoryId, initialCreateParentId]);

  // 分类删除后自动切到相邻分类
  useEffect(() => {
    if (!isOpen) return;
    if (activeId && !categories.some((c) => c.id === activeId)) {
      setActiveId(rootCategories[0]?.id || categories[0]?.id || null);
      setVideoScope("all");
    }
    if (
      creatingSubParentId &&
      !categories.some((c) => c.id === creatingSubParentId && !c.parent_id)
    ) {
      setCreatingSubParentId(null);
    }
  }, [categories, rootCategories, activeId, creatingSubParentId, isOpen]);

  const activeCategory = useMemo(
    () => categories.find((c) => c.id === activeId) || null,
    [categories, activeId]
  );

  const activeParent = useMemo(
    () =>
      activeCategory?.parent_id
        ? categories.find((c) => c.id === activeCategory.parent_id) || null
        : null,
    [categories, activeCategory]
  );

  const activeVideoSet = useMemo(() => {
    if (!activeCategory) return new Set<string>();
    return getEffectiveCategoryVideoSet(
      categories,
      activeCategory.id,
      validVideoIdSet
    );
  }, [categories, activeCategory, validVideoIdSet]);

  const activeParentVideoSet = useMemo(() => {
    if (!activeParent) return new Set<string>();
    return getEffectiveCategoryVideoSet(
      categories,
      activeParent.id,
      validVideoIdSet
    );
  }, [categories, activeParent, validVideoIdSet]);

  // 所有已归入任意分类的视频 ID（供“仅看未分类”筛选使用）
  const anyCategorizedSet = useMemo(() => {
    const s = new Set<string>();
    categories.forEach((c) =>
      c.video_ids.forEach((id) => {
        if (validVideoIdSet.has(id)) s.add(id);
      })
    );
    return s;
  }, [categories, validVideoIdSet]);

  const selectCategory = (cat: CategoryItem) => {
    setActiveId(cat.id);
    if (cat.parent_id) {
      const parentSet = getEffectiveCategoryVideoSet(
        categories,
        cat.parent_id,
        validVideoIdSet
      );
      setVideoScope(parentSet.size > 0 ? "in_parent" : "all");
    } else {
      setVideoScope((prev) => (prev === "in_parent" ? "all" : prev));
    }
  };

  const filteredVideos = useMemo(() => {
    const q = videoSearch.trim().toLowerCase();
    return videos.filter((v) => {
      if (videoScope === "in_parent" && activeParent) {
        if (!activeParentVideoSet.has(v.aweme_id)) return false;
      } else if (videoScope === "in_group") {
        if (!activeVideoSet.has(v.aweme_id)) return false;
      } else if (videoScope === "uncategorized") {
        if (anyCategorizedSet.has(v.aweme_id)) return false;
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
  }, [
    videos,
    videoScope,
    videoSearch,
    activeParent,
    activeParentVideoSet,
    activeVideoSet,
    anyCategorizedSet,
  ]);

  if (!isOpen) return null;

  const handleCreateRoot = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created = onCreateCategory(trimmed, newColor, null);
    if (created) {
      setActiveId(created.id);
      setVideoScope("all");
      setNewName("");
      const idx = CATEGORY_COLOR_PRESETS.findIndex((c) => c.key === newColor);
      setNewColor(
        CATEGORY_COLOR_PRESETS[(idx + 1) % CATEGORY_COLOR_PRESETS.length].key
      );
    }
  };

  const openCreateSubForm = (root: CategoryItem) => {
    setEditingId(null);
    setCreatingSubParentId(root.id);
    setNewSubName("");
    const idx = CATEGORY_COLOR_PRESETS.findIndex((c) => c.key === root.color);
    setNewSubColor(
      CATEGORY_COLOR_PRESETS[
        ((idx >= 0 ? idx : 0) + 1) % CATEGORY_COLOR_PRESETS.length
      ].key
    );
  };

  const handleCreateSub = (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingSubParentId) return;
    const trimmed = newSubName.trim();
    if (!trimmed) return;
    const created = onCreateCategory(trimmed, newSubColor, creatingSubParentId);
    if (created) {
      setActiveId(created.id);
      const parentSet = getEffectiveCategoryVideoSet(
        categories,
        creatingSubParentId,
        validVideoIdSet
      );
      setVideoScope(parentSet.size > 0 ? "in_parent" : "all");
      setCreatingSubParentId(null);
      setNewSubName("");
    }
  };

  const startEdit = (cat: CategoryItem) => {
    setCreatingSubParentId(null);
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
    const next = new Set(activeVideoSet);
    if (next.has(awemeId)) {
      next.delete(awemeId);
    } else {
      next.add(awemeId);
    }
    onSetCategoryVideos(activeCategory.id, Array.from(next));
  };

  const selectAllFiltered = () => {
    if (!activeCategory) return;
    const next = new Set(activeVideoSet);
    filteredVideos.forEach((v) => next.add(v.aweme_id));
    onSetCategoryVideos(activeCategory.id, Array.from(next));
  };

  const unselectAllFiltered = () => {
    if (!activeCategory) return;
    const removeSet = new Set(filteredVideos.map((v) => v.aweme_id));
    const next = Array.from(activeVideoSet).filter((id) => !removeSet.has(id));
    onSetCategoryVideos(activeCategory.id, next);
  };

  const uncategorizedTotal = videos.filter(
    (v) => !anyCategorizedSet.has(v.aweme_id)
  ).length;

  const renderEditCard = (cat: CategoryItem) => (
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
                分类管理（支持一级 / 二级分类，最多两级）
              </h2>
              <p className="text-[11px] text-dy-muted">
                左侧管理一级分类及其二级子分类，右侧直接点击封面勾选该分类包含的视频（实时自动保存）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-dy-muted transition hover:bg-dy-card hover:text-dy-text"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 主体：左两级分类树 + 右视频勾选网格 */}
        <div className="flex flex-1 overflow-hidden">
          {/* 左侧：分类树与新建 */}
          <aside className="flex w-72 shrink-0 flex-col border-r border-dy-border/70 bg-dy-bg/50">
            <form
              onSubmit={handleCreateRoot}
              className="border-b border-dy-border/60 p-3.5"
            >
              <label className="mb-1.5 block text-[11px] font-medium text-dy-muted">
                新建一级分类
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="输入一级分类名（如 漫画）"
                  className="min-w-0 flex-1 rounded-lg border border-dy-border bg-dy-bg px-2.5 py-1.5 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newName.trim()}
                  className="inline-flex shrink-0 items-center justify-center rounded-lg bg-dy-accent px-2.5 text-white transition hover:bg-dy-accent/90 disabled:opacity-40"
                  title="新建一级分类"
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

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {rootCategories.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-3 py-10 text-center text-dy-muted">
                  <FolderPlus className="mb-2 h-7 w-7 opacity-40" />
                  <p className="text-xs">还没有分类</p>
                  <p className="mt-1 text-[11px] opacity-75">
                    在上方输入名称即可创建第一个一级分类
                  </p>
                </div>
              ) : (
                rootCategories.map((root) => {
                  const isActive = root.id === activeId;
                  const style = getCategoryColorStyle(root.color);
                  const count = getEffectiveCategoryVideoSet(
                    categories,
                    root.id,
                    validVideoIdSet
                  ).size;
                  const children = getChildCategories(categories, root.id);

                  return (
                    <div key={root.id} className="space-y-1">
                      {/* 一级分类行 */}
                      {editingId === root.id ? (
                        renderEditCard(root)
                      ) : (
                        <div
                          onClick={() => selectCategory(root)}
                          className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 transition ${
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
                              {root.name}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <span className="mr-0.5 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-dy-text">
                              {count}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openCreateSubForm(root);
                              }}
                              className="rounded p-1 text-dy-muted opacity-0 transition hover:bg-dy-accent/20 hover:text-dy-accent group-hover:opacity-100"
                              title={`在「${root.name}」下新建二级分类`}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                startEdit(root);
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
                                onDeleteCategory(root.id);
                              }}
                              className="rounded p-1 text-dy-muted opacity-0 transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100"
                              title="删除一级分类及其二级子分类（不会删除视频本身）"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 该一级分类下的二级子分类区域（最多两级，子分类不提供继续新建下级按钮） */}
                      {(children.length > 0 ||
                        creatingSubParentId === root.id) && (
                        <div className="ml-3.5 space-y-1 border-l border-dy-border/60 pl-2.5">
                          {children.map((sub) => {
                            const isSubActive = sub.id === activeId;
                            const subStyle = getCategoryColorStyle(sub.color);
                            const subCount = sub.video_ids.filter((id) =>
                              validVideoIdSet.has(id)
                            ).length;

                            if (editingId === sub.id) {
                              return renderEditCard(sub);
                            }

                            return (
                              <div
                                key={sub.id}
                                onClick={() => selectCategory(sub)}
                                className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition ${
                                  isSubActive
                                    ? "bg-dy-card text-white ring-1 ring-white/15"
                                    : "text-dy-muted hover:bg-dy-card/40 hover:text-dy-text"
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <CornerDownRight className="h-3 w-3 shrink-0 opacity-45" />
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${subStyle.dot}`}
                                  />
                                  <span className="truncate text-[11px] font-medium">
                                    {sub.name}
                                  </span>
                                </div>

                                <div className="flex shrink-0 items-center gap-0.5">
                                  <span className="mr-0.5 rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-dy-text">
                                    {subCount}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      startEdit(sub);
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
                                      onDeleteCategory(sub.id);
                                    }}
                                    className="rounded p-1 text-dy-muted opacity-0 transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100"
                                    title="删除二级分类（视频仍保留在上级分类中）"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}

                          {/* 内联新建二级分类表单 */}
                          {creatingSubParentId === root.id && (
                            <form
                              onSubmit={handleCreateSub}
                              className="rounded-xl border border-dy-accent/55 bg-dy-card/90 p-2.5"
                            >
                              <div className="mb-1.5 flex items-center gap-1 text-[10px] font-medium text-dy-accent">
                                <CornerDownRight className="h-3 w-3" />
                                <span>在「{root.name}」下新建二级分类</span>
                              </div>
                              <input
                                type="text"
                                autoFocus
                                value={newSubName}
                                onChange={(e) => setNewSubName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    setCreatingSubParentId(null);
                                  }
                                }}
                                placeholder="输入二级分类名（如 热血）"
                                className="w-full rounded-md border border-dy-border bg-dy-bg px-2 py-1 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                              />
                              <div className="mt-2 flex items-center justify-between gap-1">
                                <div className="flex gap-1">
                                  {CATEGORY_COLOR_PRESETS.map((c) => (
                                    <button
                                      key={c.key}
                                      type="button"
                                      onClick={() => setNewSubColor(c.key)}
                                      title={c.label}
                                      className={`h-3.5 w-3.5 rounded-full ${c.dot} ${
                                        newSubColor === c.key
                                          ? "ring-2 ring-white"
                                          : "opacity-55 hover:opacity-100"
                                      }`}
                                    />
                                  ))}
                                </div>
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setCreatingSubParentId(null)}
                                    className="rounded px-1.5 py-0.5 text-[11px] text-dy-muted hover:text-dy-text"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="submit"
                                    disabled={!newSubName.trim()}
                                    className="rounded bg-dy-accent px-2 py-0.5 text-[11px] font-medium text-white disabled:opacity-40"
                                  >
                                    创建
                                  </button>
                                </div>
                              </div>
                            </form>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* 右侧：当前分类内的视频可视化勾选器 */}
          <section className="flex flex-1 flex-col overflow-hidden bg-dy-bg/20">
            {!activeCategory ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-dy-muted">
                <FolderPlus className="mb-3 h-10 w-10 opacity-30" />
                <p className="text-sm font-medium text-dy-text">
                  请先在左侧创建或选择一个分类
                </p>
                <p className="mt-1 text-xs">
                  支持一级分类和二级子分类（最多两级），选中后可在此通过封面网格勾选视频
                </p>
              </div>
            ) : (
              <>
                {/* 右侧顶部工具栏 */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-dy-border/60 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {activeParent ? (
                      <>
                        <span className="text-xs text-dy-muted">
                          {activeParent.name} /
                        </span>
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            getCategoryColorStyle(activeCategory.color).dot
                          }`}
                        />
                        <span className="text-sm font-semibold text-white">
                          {activeCategory.name}
                        </span>
                        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-dy-muted">
                          二级分类 · 最多两级
                        </span>
                      </>
                    ) : (
                      <>
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            getCategoryColorStyle(activeCategory.color).dot
                          }`}
                        />
                        <span className="text-sm font-semibold text-white">
                          {activeCategory.name}
                        </span>
                        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-dy-muted">
                          一级分类
                        </span>
                      </>
                    )}

                    <span className="rounded-full bg-dy-accent/15 px-2.5 py-0.5 text-[11px] font-medium text-dy-accent">
                      已选 {activeVideoSet.size} / {videos.length} 条
                    </span>

                    {/* 仅一级分类允许继续新建二级子分类 */}
                    {!activeParent && (
                      <button
                        type="button"
                        onClick={() => openCreateSubForm(activeCategory)}
                        className="inline-flex items-center gap-1 rounded-full border border-dashed border-dy-accent/60 bg-dy-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-dy-accent transition hover:bg-dy-accent hover:text-white"
                      >
                        <Plus className="h-3 w-3" />
                        添加二级分类
                      </button>
                    )}
                  </div>

                  <div className="relative w-56">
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeParent ? (
                      <>
                        {(
                          [
                            {
                              id: "in_parent",
                              label: `「${activeParent.name}」内视频 (${activeParentVideoSet.size})`,
                            },
                            {
                              id: "in_group",
                              label: `仅看本子分类 (${activeVideoSet.size})`,
                            },
                            {
                              id: "all",
                              label: `全部视频 (${videos.length})`,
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
                      </>
                    ) : (
                      <>
                        {(
                          [
                            { id: "all", label: `全部视频 (${videos.length})` },
                            {
                              id: "in_group",
                              label: `仅看本分类 (${activeVideoSet.size})`,
                            },
                            {
                              id: "uncategorized",
                              label: `仅看未分类 (${uncategorizedTotal})`,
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
                      </>
                    )}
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

                {/* 二级分类提示条 */}
                {activeParent && (
                  <div className="shrink-0 border-b border-dy-border/30 bg-dy-bg/40 px-4 py-1.5 text-[11px] text-dy-muted">
                    提示：在此勾选的视频会自动同步保留在上级分类「{activeParent.name}」中；二级分类为最底层，不能再继续向下拆分。
                  </div>
                )}

                {/* 可视化封面勾选网格 */}
                <div className="flex-1 overflow-y-auto p-4">
                  {filteredVideos.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-dy-muted">
                      <span>没有符合条件的视频</span>
                      {videoScope === "in_parent" && activeParent && (
                        <button
                          type="button"
                          onClick={() => setVideoScope("all")}
                          className="rounded-lg bg-dy-card px-3 py-1.5 text-xs text-dy-text hover:bg-dy-accent"
                        >
                          切换到「全部视频」挑选
                        </button>
                      )}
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
                              checked
                                ? "opacity-100"
                                : "opacity-75 hover:opacity-100"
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
          <span>所有一级 / 二级分类修改已自动保存到本地 categories.json</span>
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
