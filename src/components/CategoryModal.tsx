import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckSquare,
  ChevronRight,
  CornerDownRight,
  Film,
  FolderPlus,
  Layers,
  Pencil,
  Plus,
  Search,
  Sparkles,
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

  const subCreateFormRef = useRef<HTMLFormElement | null>(null);

  // 打开内联新建二级分类表单时确保滚动到可视区
  useEffect(() => {
    if (isOpen && creatingSubParentId) {
      window.requestAnimationFrame(() => {
        subCreateFormRef.current?.scrollIntoView({
          block: "nearest",
          behavior: "smooth",
        });
      });
    }
  }, [isOpen, creatingSubParentId]);

  // Esc 快捷键：优先退出内联编辑/新建，否则关闭弹窗
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editingId) {
        setEditingId(null);
      } else if (creatingSubParentId) {
        setCreatingSubParentId(null);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, editingId, creatingSubParentId, onClose]);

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

  const activeStyle = activeCategory
    ? getCategoryColorStyle(activeCategory.color)
    : null;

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
      className="dpf-pop-in rounded-xl border border-dy-accent/50 bg-[#1B1E2E] p-2.5 shadow-lg"
    >
      <input
        type="text"
        autoFocus
        value={editingName}
        onChange={(e) => setEditingName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") saveEdit();
          if (e.key === "Escape") {
            e.stopPropagation();
            setEditingId(null);
          }
        }}
        className="w-full rounded-lg border border-white/15 bg-black/35 px-2.5 py-1.5 text-xs text-white focus:border-dy-accent focus:outline-none"
      />
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_COLOR_PRESETS.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setEditingColor(c.key)}
              title={c.label}
              className={`h-3.5 w-3.5 shrink-0 rounded-full transition-transform ${c.dot} ${
                editingColor === c.key
                  ? `scale-110 ring-2 ring-white ${c.dotGlow}`
                  : "opacity-50 hover:scale-110 hover:opacity-100"
              }`}
            />
          ))}
        </div>
        <span className="shrink-0 text-[10px] text-dy-muted">
          {getCategoryColorStyle(editingColor).label}
        </span>
      </div>
      <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] text-dy-muted transition hover:bg-white/[0.06] hover:text-white"
        >
          取消
        </button>
        <button
          type="button"
          onClick={saveEdit}
          disabled={!editingName.trim()}
          className="whitespace-nowrap rounded-md bg-dy-accent px-3 py-1 text-[11px] font-medium text-white shadow-sm transition hover:brightness-110 disabled:opacity-35"
        >
          保存
        </button>
      </div>
    </div>
  );

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="dpf-pop-in relative flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-white/[0.1] bg-[#131520] shadow-[0_28px_90px_rgba(0,0,0,0.8)]"
      >
        {/* 顶部环境微光（随当前选中分类色彩变化） */}
        {activeStyle && (
          <div
            className="pointer-events-none absolute -top-24 right-12 h-56 w-96 rounded-full opacity-20 blur-3xl transition-colors duration-500"
            style={{ backgroundColor: activeStyle.hex }}
          />
        )}

        {/* 弹窗标题栏 */}
        <div className="relative flex shrink-0 items-center justify-between border-b border-white/[0.07] bg-white/[0.02] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-dy-accent to-rose-600 text-white shadow-lg shadow-dy-accent/25">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-wide text-white">
                  分类工作台
                </h2>
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-dy-muted">
                  一级 / 二级 · 最多两级
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-dy-muted">
                左侧管理两级分类结构，右侧直接点选封面编排视频，所有改动实时自动保存
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-dy-muted transition hover:border-white/20 hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体：左两级分类树 + 右视频勾选网格 */}
        <div className="relative flex flex-1 overflow-hidden">
          {/* 左侧：分类树与新建 */}
          <aside className="flex w-80 shrink-0 flex-col border-r border-white/[0.07] bg-[#10121B]/90">
            {/* 新建一级分类卡片 */}
            <form
              onSubmit={handleCreateRoot}
              className="border-b border-white/[0.06] p-3.5"
            >
              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-3">
                <label className="mb-2 flex items-center justify-between text-[11px] font-medium text-dy-muted">
                  <span>新建一级分类</span>
                  <span className="text-[10px] opacity-65">
                    {rootCategories.length} 个一级分类
                  </span>
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="输入名称（如 漫画 / 穿搭）"
                    className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-black/30 px-3 py-1.5 text-xs text-white placeholder:text-dy-muted/60 transition focus:border-dy-accent/70 focus:bg-black/45 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!newName.trim()}
                    className="inline-flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-dy-accent to-rose-500 px-3 text-white shadow-md shadow-dy-accent/20 transition hover:brightness-110 active:scale-95 disabled:opacity-35"
                    title="新建一级分类"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                {/* 颜色点选 */}
                <div className="mt-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {CATEGORY_COLOR_PRESETS.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => setNewColor(c.key)}
                        title={c.label}
                        className={`h-4 w-4 rounded-full transition-all duration-150 ${c.dot} ${
                          newColor === c.key
                            ? `scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#151824] ${c.dotGlow}`
                            : "opacity-55 hover:scale-110 hover:opacity-100"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </form>

            {/* 两级树形列表 */}
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {rootCategories.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] bg-white/[0.015] px-4 py-12 text-center text-dy-muted">
                  <FolderPlus className="mb-2.5 h-8 w-8 text-dy-accent/50" />
                  <p className="text-xs font-medium text-dy-text">
                    还没有任何分类
                  </p>
                  <p className="mt-1 text-[11px] opacity-70">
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
                  const hasActiveChild = children.some(
                    (sub) => sub.id === activeId
                  );
                  const isGroupFocused =
                    isActive ||
                    hasActiveChild ||
                    creatingSubParentId === root.id;

                  return (
                    <div
                      key={root.id}
                      className={`rounded-2xl border p-1.5 transition-all duration-200 ${
                        isGroupFocused
                          ? "border-white/[0.12] bg-white/[0.04] shadow-md"
                          : "border-white/[0.05] bg-white/[0.02] hover:border-white/[0.09]"
                      }`}
                    >
                      {/* 一级分类行 */}
                      {editingId === root.id ? (
                        renderEditCard(root)
                      ) : (
                        <div
                          onClick={() => selectCategory(root)}
                          className={`group relative flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-all ${
                            isActive
                              ? style.treeActive
                              : "text-dy-muted hover:bg-white/[0.05] hover:text-white"
                          }`}
                        >
                          {isActive && (
                            <span
                              className={`absolute left-0 top-1/2 h-4 w-1 -translate-y-1/2 rounded-r-full ${style.dot} ${style.dotGlow}`}
                            />
                          )}
                          <div className="flex min-w-0 items-center gap-2 pl-1">
                            <span
                              className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.dot} ${
                                isActive ? style.dotGlow : "opacity-85"
                              }`}
                            />
                            <span className="truncate text-xs font-semibold tracking-wide">
                              {root.name}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <span
                              className={`mr-0.5 rounded-full px-2 py-0.5 font-mono text-[10px] ${
                                isActive
                                  ? "bg-white/15 text-white"
                                  : "bg-white/[0.06] text-dy-muted"
                              }`}
                            >
                              {count}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openCreateSubForm(root);
                              }}
                              className={`rounded-lg p-1 text-dy-muted transition hover:bg-dy-accent/20 hover:text-dy-accent group-hover:opacity-100 group-focus-within:opacity-100 ${
                                isActive ? "opacity-75" : "opacity-0"
                              }`}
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
                              className={`rounded-lg p-1 text-dy-muted transition hover:bg-white/10 hover:text-white group-hover:opacity-100 group-focus-within:opacity-100 ${
                                isActive ? "opacity-75" : "opacity-0"
                              }`}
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
                              className={`rounded-lg p-1 text-dy-muted transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100 group-focus-within:opacity-100 ${
                                isActive ? "opacity-75" : "opacity-0"
                              }`}
                              title="删除一级分类及其二级子分类（不会删除视频本身）"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 该一级分类下的二级子分类区域（最多两级） */}
                      {(children.length > 0 ||
                        creatingSubParentId === root.id) && (
                        <div className="ml-3.5 mt-1.5 space-y-1 border-l border-white/[0.1] pl-2.5 pb-0.5">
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
                                className={`group relative flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 transition-all ${
                                  isSubActive
                                    ? subStyle.treeActive
                                    : "text-dy-muted hover:bg-white/[0.04] hover:text-white"
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <CornerDownRight className="h-3 w-3 shrink-0 opacity-40" />
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${subStyle.dot} ${
                                      isSubActive ? subStyle.dotGlow : "opacity-80"
                                    }`}
                                  />
                                  <span className="truncate text-[11px] font-medium">
                                    {sub.name}
                                  </span>
                                </div>

                                <div className="flex shrink-0 items-center gap-0.5">
                                  <span
                                    className={`mr-0.5 rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                                      isSubActive
                                        ? "bg-white/15 text-white"
                                        : "bg-white/[0.06] text-dy-muted"
                                    }`}
                                  >
                                    {subCount}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      startEdit(sub);
                                    }}
                                    className={`rounded-lg p-1 text-dy-muted transition hover:bg-white/10 hover:text-white group-hover:opacity-100 group-focus-within:opacity-100 ${
                                      isSubActive ? "opacity-75" : "opacity-0"
                                    }`}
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
                                    className={`rounded-lg p-1 text-dy-muted transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100 group-focus-within:opacity-100 ${
                                      isSubActive ? "opacity-75" : "opacity-0"
                                    }`}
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
                              ref={subCreateFormRef}
                              onSubmit={handleCreateSub}
                              className="dpf-pop-in rounded-xl border border-dy-accent/50 bg-[#1B1E2E] p-2.5 shadow-lg"
                            >
                              <div className="mb-1.5 flex items-center gap-1 text-[10px] font-medium text-dy-accent">
                                <CornerDownRight className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  在「{root.name}」下新建二级分类
                                </span>
                              </div>
                              <input
                                type="text"
                                autoFocus
                                value={newSubName}
                                onChange={(e) => setNewSubName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    e.stopPropagation();
                                    setCreatingSubParentId(null);
                                  }
                                }}
                                placeholder="输入二级分类名（如 热血）"
                                className="w-full rounded-lg border border-white/15 bg-black/35 px-2.5 py-1.5 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                              />
                              <div className="mt-2.5 flex items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {CATEGORY_COLOR_PRESETS.map((c) => (
                                    <button
                                      key={c.key}
                                      type="button"
                                      onClick={() => setNewSubColor(c.key)}
                                      title={c.label}
                                      className={`h-3.5 w-3.5 shrink-0 rounded-full transition-transform ${c.dot} ${
                                        newSubColor === c.key
                                          ? `scale-110 ring-2 ring-white ${c.dotGlow}`
                                          : "opacity-50 hover:scale-110 hover:opacity-100"
                                      }`}
                                    />
                                  ))}
                                </div>
                                <span className="shrink-0 text-[10px] text-dy-muted">
                                  {getCategoryColorStyle(newSubColor).label}
                                </span>
                              </div>
                              <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
                                <button
                                  type="button"
                                  onClick={() => setCreatingSubParentId(null)}
                                  className="whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] text-dy-muted transition hover:bg-white/[0.06] hover:text-white"
                                >
                                  取消
                                </button>
                                <button
                                  type="submit"
                                  disabled={!newSubName.trim()}
                                  className="whitespace-nowrap rounded-md bg-dy-accent px-3 py-1 text-[11px] font-medium text-white shadow-sm transition hover:brightness-110 disabled:opacity-35"
                                >
                                  创建
                                </button>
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
          <section className="flex flex-1 flex-col overflow-hidden bg-[#141724]/60">
            {!activeCategory || !activeStyle ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-dy-muted">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03]">
                  <FolderPlus className="h-6 w-6 text-dy-accent/60" />
                </div>
                <p className="text-sm font-medium text-white">
                  请先在左侧创建或选择一个分类
                </p>
                <p className="mt-1 text-xs text-dy-muted">
                  支持一级分类和二级子分类（最多两级），选中后可在此通过封面网格勾选视频
                </p>
              </div>
            ) : (
              <>
                {/* 右侧 Hero 工具栏 */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {activeParent ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-dy-muted">
                          {activeParent.name}
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 text-white/30" />
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${activeStyle.dot} ${activeStyle.dotGlow}`}
                        />
                        <span className="text-sm font-semibold text-white">
                          {activeCategory.name}
                        </span>
                        <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] text-dy-muted">
                          二级分类
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${activeStyle.dot} ${activeStyle.dotGlow}`}
                        />
                        <span className="text-sm font-semibold text-white">
                          {activeCategory.name}
                        </span>
                        <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] text-dy-muted">
                          一级分类
                        </span>
                      </div>
                    )}

                    <span
                      className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium"
                      style={{
                        backgroundColor: `${activeStyle.hex}22`,
                        color: "#FFFFFF",
                        boxShadow: `inset 0 0 0 1px ${activeStyle.hex}55`,
                      }}
                    >
                      已选 {activeVideoSet.size} / {videos.length}
                    </span>

                    {/* 仅一级分类允许继续新建二级子分类 */}
                    {!activeParent && (
                      <button
                        type="button"
                        onClick={() => openCreateSubForm(activeCategory)}
                        className="inline-flex items-center gap-1 rounded-full border border-dashed border-dy-accent/60 bg-dy-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-dy-accent transition hover:bg-dy-accent hover:text-white active:scale-95"
                      >
                        <Plus className="h-3 w-3" />
                        添加二级分类
                      </button>
                    )}
                  </div>

                  <div className="relative w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dy-muted" />
                    <input
                      type="text"
                      value={videoSearch}
                      onChange={(e) => setVideoSearch(e.target.value)}
                      placeholder="搜标题 / ID / 标签快速找..."
                      className="w-full rounded-full border border-white/[0.08] bg-black/30 py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-dy-muted/60 transition focus:border-dy-accent/60 focus:bg-black/45 focus:outline-none"
                    />
                  </div>
                </div>

                {/* 分段筛选器 + 批量勾选条 */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.05] bg-white/[0.015] px-5 py-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center gap-0.5 rounded-xl border border-white/[0.07] bg-black/25 p-0.5">
                    {activeParent ? (
                      <>
                        {(
                          [
                            {
                              id: "in_parent",
                              label: `「${activeParent.name}」内 (${activeParentVideoSet.size})`,
                            },
                            {
                              id: "in_group",
                              label: `本子分类 (${activeVideoSet.size})`,
                            },
                            {
                              id: "all",
                              label: `全部 (${videos.length})`,
                            },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setVideoScope(tab.id)}
                            className={`rounded-lg px-3 py-1 transition ${
                              videoScope === tab.id
                                ? "bg-white font-medium text-[#12141E] shadow-sm"
                                : "text-dy-muted hover:text-white"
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
                            { id: "all", label: `全部 (${videos.length})` },
                            {
                              id: "in_group",
                              label: `本分类 (${activeVideoSet.size})`,
                            },
                            {
                              id: "uncategorized",
                              label: `未分类 (${uncategorizedTotal})`,
                            },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setVideoScope(tab.id)}
                            className={`rounded-lg px-3 py-1 transition ${
                              videoScope === tab.id
                                ? "bg-white font-medium text-[#12141E] shadow-sm"
                                : "text-dy-muted hover:text-white"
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.05] px-2.5 py-1 text-white/90 transition hover:border-dy-accent/60 hover:bg-dy-accent hover:text-white disabled:opacity-35"
                    >
                      <CheckSquare className="h-3 w-3" />
                      全选当前 ({filteredVideos.length})
                    </button>
                    <button
                      type="button"
                      onClick={unselectAllFiltered}
                      disabled={filteredVideos.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2.5 py-1 text-dy-muted transition hover:border-white/15 hover:text-white disabled:opacity-35"
                    >
                      <Square className="h-3 w-3" />
                      移出当前
                    </button>
                  </div>
                </div>

                {/* 二级分类提示条 */}
                {activeParent && (
                  <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.05] bg-white/[0.02] px-5 py-1.5 text-[11px] text-dy-muted">
                    <Sparkles className="h-3 w-3 shrink-0 text-dy-accent/80" />
                    <span>
                      勾选的视频会自动保留在上级分类「{activeParent.name}」中；二级分类为最底层，不支持继续向下拆分。
                    </span>
                  </div>
                )}

                {/* 可视化封面勾选网格 */}
                <div className="flex-1 overflow-y-auto p-5">
                  {filteredVideos.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2.5 text-xs text-dy-muted">
                      <span>没有符合条件的视频</span>
                      {videoScope === "in_parent" && activeParent && (
                        <button
                          type="button"
                          onClick={() => setVideoScope("all")}
                          className="rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-dy-accent"
                        >
                          切换到「全部视频」挑选
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-3.5 sm:grid-cols-4 md:grid-cols-5">
                      {filteredVideos.map((video) => {
                        const checked = activeVideoSet.has(video.aweme_id);
                        return (
                          <button
                            key={video.aweme_id}
                            type="button"
                            onClick={() => toggleVideoInActive(video.aweme_id)}
                            className={`group flex flex-col text-left transition-all duration-150 ${
                              checked
                                ? "opacity-100"
                                : "opacity-75 hover:-translate-y-0.5 hover:opacity-100"
                            }`}
                          >
                            <div
                              className={`relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-dy-card transition-all duration-150 ${
                                checked
                                  ? "ring-2 ring-dy-accent shadow-[0_8px_24px_-6px_rgba(254,44,85,0.45)]"
                                  : "ring-1 ring-white/[0.08] group-hover:ring-white/25"
                              }`}
                            >
                              <PickerCover video={video} dataDir={dataDir} />

                              {/* 右上角勾选状态角标 */}
                              <div
                                className={`absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full backdrop-blur-md transition-all ${
                                  checked
                                    ? "scale-100 bg-dy-accent text-white shadow-md shadow-dy-accent/40"
                                    : "scale-95 border border-white/40 bg-black/50 text-transparent group-hover:scale-100 group-hover:border-white"
                                }`}
                              >
                                <Check className="h-3.5 w-3.5 stroke-[3]" />
                              </div>

                              {/* 底部渐变确保状态清晰 */}
                              {checked && (
                                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2 py-1.5">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-dy-accent/25 px-2 py-0.5 text-[10px] font-medium text-rose-100 ring-1 ring-dy-accent/40">
                                    已加入
                                  </span>
                                </div>
                              )}
                            </div>

                            <p
                              className="mt-1.5 line-clamp-1 text-[11px] text-dy-text/90 transition group-hover:text-white"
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
        <div className="relative flex shrink-0 items-center justify-between border-t border-white/[0.07] bg-white/[0.02] px-6 py-3 text-xs text-dy-muted">
          <span className="text-[11px]">
            所有一级 / 二级分类改动均已实时保存到本地 categories.json
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-gradient-to-r from-dy-accent to-rose-500 px-5 py-1.5 text-xs font-medium text-white shadow-md shadow-dy-accent/25 transition hover:brightness-110 active:scale-[0.98]"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
