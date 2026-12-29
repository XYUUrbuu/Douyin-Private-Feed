import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckSquare,
  ChevronRight,
  CornerDownRight,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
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
  getVideoCategoryBadges,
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

  // 内联新建一级分类（按需展开，平时不占左侧空间）
  const [creatingRoot, setCreatingRoot] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<CategoryColorKey>("rose");

  // 内联新建二级子分类（仅一级下允许，最多两级）
  const [creatingSubParentId, setCreatingSubParentId] = useState<string | null>(
    null
  );
  const [newSubName, setNewSubName] = useState("");
  const [newSubColor, setNewSubColor] = useState<CategoryColorKey>("sky");

  // 重命名 / 换色
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [editingColor, setEditingColor] = useState<CategoryColorKey>("rose");

  // 右侧视频筛选
  const [videoSearch, setVideoSearch] = useState("");
  const [videoScope, setVideoScope] = useState<VideoScope>("all");

  // 左侧卡片「···」操作菜单
  const [actionMenu, setActionMenu] = useState<{
    catId: string;
    openUp: boolean;
  } | null>(null);

  // 窄屏手机端在「分类列表」与「勾选视频」两页之间切换
  const [mobilePane, setMobilePane] = useState<"categories" | "videos">(
    "categories"
  );

  const subCreateFormRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (!actionMenu) return;
    const close = () => setActionMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [actionMenu]);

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

  // Esc 逐层退出：内联编辑/新建 -> 关闭弹窗
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editingId) setEditingId(null);
      else if (creatingSubParentId) setCreatingSubParentId(null);
      else if (creatingRoot) setCreatingRoot(false);
      else onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, editingId, creatingSubParentId, creatingRoot, onClose]);

  const rootCategories = useMemo(
    () => getRootCategories(categories),
    [categories]
  );

  const validVideoIdSet = useMemo(
    () => new Set(videos.map((v) => v.aweme_id)),
    [videos]
  );

  // 打开弹窗时定位到指定分类或第一个一级分类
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
    setCreatingRoot(rootCategories.length === 0);
    setMobilePane(
      initialCategoryId && !initialCreateParentId ? "videos" : "categories"
    );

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

  const anyCategorizedSet = useMemo(() => {
    const s = new Set<string>();
    categories.forEach((c) =>
      c.video_ids.forEach((id) => {
        if (validVideoIdSet.has(id)) s.add(id);
      })
    );
    return s;
  }, [categories, validVideoIdSet]);

  // 预计算每条视频已归属分类标签，便于筛选时一眼看出哪些已整理/未整理
  const videoBadgesMap = useMemo(() => {
    const map = new Map<
      string,
      Array<{ id: string; label: string; color: string }>
    >();
    for (const v of videos) {
      const badges = getVideoCategoryBadges(categories, v.aweme_id);
      if (badges.length > 0) map.set(v.aweme_id, badges);
    }
    return map;
  }, [categories, videos]);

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
      setCreatingRoot(false);
      const idx = CATEGORY_COLOR_PRESETS.findIndex((c) => c.key === newColor);
      setNewColor(
        CATEGORY_COLOR_PRESETS[(idx + 1) % CATEGORY_COLOR_PRESETS.length].key
      );
    }
  };

  const openCreateSubForm = (root: CategoryItem) => {
    setEditingId(null);
    setCreatingRoot(false);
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
    setCreatingRoot(false);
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
    if (next.has(awemeId)) next.delete(awemeId);
    else next.add(awemeId);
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
      className="my-1 rounded-xl border border-dy-accent/50 bg-[#1B1E2D] p-2.5 shadow-lg"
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
        className="w-full rounded-lg border border-white/15 bg-black/35 px-2.5 py-1 text-xs text-white focus:border-dy-accent focus:outline-none"
      />
      <div className="mt-2 flex items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_COLOR_PRESETS.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setEditingColor(c.key)}
              title={c.label}
              className={`h-3 w-3 shrink-0 rounded-full transition ${c.dot} ${
                editingColor === c.key
                  ? "scale-110 ring-2 ring-white"
                  : "opacity-50 hover:opacity-100"
              }`}
            />
          ))}
        </div>
        <span className="shrink-0 text-[10px] text-dy-muted">
          {getCategoryColorStyle(editingColor).label}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] text-dy-muted hover:bg-white/[0.06] hover:text-white"
        >
          取消
        </button>
        <button
          type="button"
          onClick={saveEdit}
          disabled={!editingName.trim()}
          className="whitespace-nowrap rounded-md bg-dy-accent px-2.5 py-0.5 text-[11px] font-medium text-white disabled:opacity-35"
        >
          保存
        </button>
      </div>
    </div>
  );

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: "var(--dpf-sab, 0px)" }}
        className="dpf-sheet-up flex h-[94dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-3xl border border-b-0 border-white/[0.1] bg-[#141621] shadow-2xl sm:h-[88vh] sm:rounded-2xl sm:border-b"
      >
        {/* 精简顶栏（单行，零噪音） */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.07] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-dy-accent" />
            <h2 className="truncate text-sm font-semibold text-white">
              管理分类与视频
            </h2>
            <span className="hidden rounded bg-white/[0.06] px-2 py-0.5 text-[10px] text-dy-muted sm:inline-block">
              最多两级 · 自动保存
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-dy-accent px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-dy-accent/90 sm:px-4"
            >
              完成
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭分类管理"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-dy-muted transition hover:bg-white/[0.07] hover:text-white"
              title="关闭 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 手机端双视图切换条（桌面端 md+ 自动隐藏并排展示） */}
        <div className="grid shrink-0 grid-cols-2 gap-1.5 border-b border-white/[0.06] bg-[#10121D] p-2 md:hidden">
          <button
            type="button"
            onClick={() => setMobilePane("categories")}
            className={`rounded-xl py-2 text-xs font-medium transition ${
              mobilePane === "categories"
                ? "bg-dy-accent text-white shadow"
                : "bg-white/[0.04] text-dy-muted"
            }`}
          >
            分类列表 ({rootCategories.length})
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("videos")}
            className={`truncate rounded-xl px-2 py-2 text-xs font-medium transition ${
              mobilePane === "videos"
                ? "bg-dy-accent text-white shadow"
                : "bg-white/[0.04] text-dy-muted"
            }`}
          >
            {activeCategory
              ? `勾选「${activeCategory.name}」(${activeVideoSet.size})`
              : "勾选分类视频"}
          </button>
        </div>

        {/* 主体：左侧暗曜集合卡片栏 + 右侧大视野封面勾选网格 */}
        <div className="flex flex-1 overflow-hidden">
          <aside
            className={`${
              mobilePane === "categories" ? "flex" : "hidden"
            } w-full shrink-0 flex-col border-r border-white/[0.07] bg-gradient-to-b from-[#131623] via-[#10121D] to-[#0D0F18] md:flex md:w-[276px]`}
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold tracking-wider text-white/50">
                  我的分类
                </span>
                <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/50">
                  {rootCategories.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setCreatingSubParentId(null);
                  setCreatingRoot((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white/85 ring-1 ring-white/[0.08] transition hover:bg-dy-accent hover:text-white hover:ring-dy-accent/60 active:scale-95"
              >
                <Plus className="h-3 w-3" />
                新建一级
              </button>
            </div>

            <div className="dpf-thin-scrollbar flex-1 space-y-2.5 overflow-y-auto p-3">
              {/* 按需展开的新建一级分类表单 */}
              {creatingRoot && (
                <form
                  onSubmit={handleCreateRoot}
                  className="dpf-pop-in rounded-2xl border border-dy-accent/50 bg-[#1B1E2D] p-3 shadow-xl"
                >
                  <div className="mb-2 text-[11px] font-medium text-dy-accent">
                    新建一级分类
                  </div>
                  <input
                    type="text"
                    autoFocus
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="输入分类名称..."
                    className="w-full rounded-xl border border-white/15 bg-black/35 px-3 py-1.5 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                  />
                  <div className="mt-2.5 flex items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {CATEGORY_COLOR_PRESETS.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => setNewColor(c.key)}
                          title={c.label}
                          className={`h-3.5 w-3.5 shrink-0 rounded-full transition ${c.dot} ${
                            newColor === c.key
                              ? `scale-110 ring-2 ring-white ${c.dotGlow}`
                              : "opacity-50 hover:opacity-100"
                          }`}
                        />
                      ))}
                    </div>
                    <span className="shrink-0 text-[10px] text-dy-muted">
                      {getCategoryColorStyle(newColor).label}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
                    <button
                      type="button"
                      onClick={() => setCreatingRoot(false)}
                      className="whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] text-dy-muted hover:bg-white/[0.06] hover:text-white"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={!newName.trim()}
                      className="whitespace-nowrap rounded-lg bg-dy-accent px-3 py-1 text-[11px] font-medium text-white disabled:opacity-35"
                    >
                      创建
                    </button>
                  </div>
                </form>
              )}

              {rootCategories.length === 0 && !creatingRoot ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.12] px-4 py-10 text-center text-dy-muted">
                  <FolderPlus className="mb-2 h-7 w-7 opacity-40" />
                  <p className="text-xs text-dy-text">还没有分类</p>
                  <button
                    type="button"
                    onClick={() => setCreatingRoot(true)}
                    className="mt-3 inline-flex items-center gap-1 rounded-lg bg-dy-accent px-3 py-1.5 text-xs font-medium text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建第一个分类
                  </button>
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
                  const isBranchActive =
                    isActive ||
                    children.some((sub) => sub.id === activeId) ||
                    creatingSubParentId === root.id;
                  const hasMenuOpen =
                    actionMenu?.catId === root.id ||
                    children.some((c) => actionMenu?.catId === c.id);

                  return (
                    <div
                      key={root.id}
                      style={
                        isBranchActive
                          ? {
                              backgroundImage: `linear-gradient(145deg, ${style.hex}18 0%, rgba(255, 255, 255, 0.035) 58%, rgba(16, 18, 29, 0.6) 100%)`,
                              borderColor: `${style.hex}44`,
                              boxShadow: `0 12px 26px -18px ${style.hex}80, inset 0 1px 0 rgba(255, 255, 255, 0.1)`,
                            }
                          : undefined
                      }
                      className={`group/card relative rounded-2xl border transition-all duration-200 ${
                        hasMenuOpen ? "z-30" : ""
                      } ${
                        isBranchActive
                          ? ""
                          : "border-white/[0.06] bg-white/[0.028] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:border-white/[0.12] hover:bg-white/[0.045]"
                      }`}
                    >
                      {editingId === root.id ? (
                        <div className="p-2">{renderEditCard(root)}</div>
                      ) : (
                        <div className="flex min-h-[46px] items-center gap-1.5 px-2.5 py-2">
                          <button
                            type="button"
                            onClick={() => selectCategory(root)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl transition ${
                                isActive ? style.iconTileActive : style.iconTile
                              }`}
                            >
                              {children.length > 0 ? (
                                <FolderOpen className="h-3.5 w-3.5" />
                              ) : (
                                <Folder className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <span
                              className={`truncate text-[13px] font-semibold ${
                                isBranchActive ? "text-white" : "text-white/85"
                              }`}
                            >
                              {root.name}
                            </span>
                          </button>

                          <div className="relative flex shrink-0 items-center gap-1">
                            <span
                              className={`rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                                isActive
                                  ? "bg-white/20 text-white"
                                  : "bg-white/[0.06] text-white/55"
                              }`}
                            >
                              {count}
                            </span>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (actionMenu?.catId === root.id) {
                                  setActionMenu(null);
                                  return;
                                }
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                setActionMenu({
                                  catId: root.id,
                                  openUp:
                                    window.innerHeight - rect.bottom < 160,
                                });
                              }}
                              className={`flex h-6 w-6 items-center justify-center rounded-lg text-white/50 transition hover:bg-white/[0.12] hover:text-white ${
                                actionMenu?.catId === root.id || isActive
                                  ? "opacity-100"
                                  : "opacity-75 md:opacity-0 md:group-hover/card:opacity-100 focus-visible:opacity-100"
                              }`}
                              title={`管理「${root.name}」`}
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>

                            {actionMenu?.catId === root.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className={`dpf-pop-in absolute right-0 z-40 w-36 rounded-xl border border-white/[0.12] bg-[#181B2A]/95 p-1.5 text-xs shadow-2xl backdrop-blur-xl ${
                                  actionMenu.openUp ? "bottom-7" : "top-7"
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionMenu(null);
                                    openCreateSubForm(root);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/90 hover:bg-white/[0.08]"
                                >
                                  <Plus className="h-3.5 w-3.5 text-dy-accent" />
                                  <span>新建二级分类</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionMenu(null);
                                    startEdit(root);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 hover:bg-white/[0.08]"
                                >
                                  <Pencil className="h-3.5 w-3.5 text-white/60" />
                                  <span>重命名 / 换色</span>
                                </button>
                                <div className="my-1 border-t border-white/[0.07]" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionMenu(null);
                                    onDeleteCategory(root.id);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/20"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>删除分类</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {(children.length > 0 ||
                        creatingSubParentId === root.id ||
                        isActive) && (
                        <div className="px-2 pb-2">
                          <div className="mb-2 border-t border-white/[0.06]" />
                          {children.length > 0 && (
                            <div className="space-y-1">
                              {children.map((sub) => {
                                const isSubActive = sub.id === activeId;
                                const subStyle = getCategoryColorStyle(
                                  sub.color
                                );
                                const subCount = sub.video_ids.filter((id) =>
                                  validVideoIdSet.has(id)
                                ).length;

                                if (editingId === sub.id) {
                                  return renderEditCard(sub);
                                }

                                return (
                                  <div
                                    key={sub.id}
                                    className={`group/sub relative flex min-h-[34px] items-center gap-1 rounded-xl px-2.5 py-1.5 transition ${
                                      actionMenu?.catId === sub.id ? "z-30" : ""
                                    } ${
                                      isSubActive
                                        ? subStyle.subPillSoft
                                        : "bg-white/[0.025] text-white/75 hover:bg-white/[0.075] hover:text-white"
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => selectCategory(sub)}
                                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                    >
                                      <span
                                        className={`h-2 w-2 shrink-0 rounded-full ${subStyle.dot} ${
                                          isSubActive ? subStyle.dotGlow : ""
                                        }`}
                                      />
                                      <span className="truncate text-xs font-medium">
                                        {sub.name}
                                      </span>
                                    </button>

                                    <div className="relative flex shrink-0 items-center gap-1">
                                      <span
                                        className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                                          isSubActive
                                            ? "bg-white/20 text-white"
                                            : "bg-white/[0.05] text-white/50"
                                        }`}
                                      >
                                        {subCount}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (actionMenu?.catId === sub.id) {
                                            setActionMenu(null);
                                            return;
                                          }
                                          const rect =
                                            e.currentTarget.getBoundingClientRect();
                                          setActionMenu({
                                            catId: sub.id,
                                            openUp:
                                              window.innerHeight - rect.bottom <
                                              130,
                                          });
                                        }}
                                        className={`flex h-5 w-5 items-center justify-center rounded-md text-white/50 transition hover:bg-white/[0.12] hover:text-white ${
                                          actionMenu?.catId === sub.id ||
                                          isSubActive
                                            ? "opacity-100"
                                            : "opacity-75 md:opacity-0 md:group-hover/sub:opacity-100 focus-visible:opacity-100"
                                        }`}
                                        title={`管理「${sub.name}」`}
                                      >
                                        <MoreHorizontal className="h-3.5 w-3.5" />
                                      </button>

                                      {actionMenu?.catId === sub.id && (
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          className={`dpf-pop-in absolute right-0 z-40 w-32 rounded-xl border border-white/[0.12] bg-[#181B2A]/95 p-1.5 text-xs shadow-2xl backdrop-blur-xl ${
                                            actionMenu.openUp
                                              ? "bottom-6"
                                              : "top-6"
                                          }`}
                                        >
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setActionMenu(null);
                                              startEdit(sub);
                                            }}
                                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-white/85 hover:bg-white/[0.08]"
                                          >
                                            <Pencil className="h-3 w-3 text-white/60" />
                                            <span>重命名</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setActionMenu(null);
                                              onDeleteCategory(sub.id);
                                            }}
                                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-rose-300 hover:bg-rose-500/20"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                            <span>删除</span>
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {creatingSubParentId === root.id ? (
                            <form
                              ref={subCreateFormRef}
                              onSubmit={handleCreateSub}
                              className="dpf-pop-in mt-1.5 rounded-xl border border-dy-accent/50 bg-[#1B1E2D] p-2.5 shadow-lg"
                            >
                              <div className="mb-1.5 flex items-center gap-1 text-[10px] font-medium text-dy-accent">
                                <CornerDownRight className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  新建「{root.name}」二级分类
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
                                placeholder="输入二级分类名..."
                                className="w-full rounded-lg border border-white/15 bg-black/35 px-2.5 py-1.5 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
                              />
                              <div className="mt-2 flex items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {CATEGORY_COLOR_PRESETS.map((c) => (
                                    <button
                                      key={c.key}
                                      type="button"
                                      onClick={() => setNewSubColor(c.key)}
                                      title={c.label}
                                      className={`h-3.5 w-3.5 shrink-0 rounded-full transition ${c.dot} ${
                                        newSubColor === c.key
                                          ? `scale-110 ring-2 ring-white ${c.dotGlow}`
                                          : "opacity-50 hover:opacity-100"
                                      }`}
                                    />
                                  ))}
                                </div>
                                <span className="shrink-0 text-[10px] text-dy-muted">
                                  {getCategoryColorStyle(newSubColor).label}
                                </span>
                              </div>
                              <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
                                <button
                                  type="button"
                                  onClick={() => setCreatingSubParentId(null)}
                                  className="whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] text-dy-muted hover:bg-white/[0.06] hover:text-white"
                                >
                                  取消
                                </button>
                                <button
                                  type="submit"
                                  disabled={!newSubName.trim()}
                                  className="whitespace-nowrap rounded-lg bg-dy-accent px-3 py-1 text-[11px] font-medium text-white disabled:opacity-35"
                                >
                                  创建
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openCreateSubForm(root)}
                              className="mt-1.5 inline-flex h-7 w-full items-center justify-center gap-1 rounded-lg border border-dashed border-white/[0.12] bg-white/[0.02] text-[11px] font-medium text-white/55 transition hover:border-dy-accent/65 hover:bg-dy-accent/15 hover:text-white"
                            >
                              <Plus className="h-3 w-3 text-dy-accent" />
                              <span>添加二级分类</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* 右侧：干净大视野封面勾选区 */}
          <section
            className={`${
              mobilePane === "videos" ? "flex" : "hidden"
            } flex-1 flex-col overflow-hidden bg-dy-bg md:flex`}
          >
            {!activeCategory ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-dy-muted">
                <FolderPlus className="mb-2.5 h-8 w-8 opacity-35" />
                <p className="text-sm font-medium text-white">
                  请在左侧选择或新建一个分类
                </p>
                <p className="mt-1 text-xs">
                  选中后直接点击右侧视频封面即可快速编排所属视频
                </p>
              </div>
            ) : (
              <>
                {/* 精简合一控制栏 */}
                <div className="shrink-0 space-y-2.5 border-b border-white/[0.06] px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {activeParent && (
                        <>
                          <span className="text-xs text-dy-muted">
                            {activeParent.name}
                          </span>
                          <ChevronRight className="h-3.5 w-3.5 text-dy-muted/50" />
                        </>
                      )}
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          getCategoryColorStyle(activeCategory.color).dot
                        }`}
                      />
                      <span className="text-sm font-semibold text-white">
                        {activeCategory.name}
                      </span>
                      <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-dy-text">
                        已选 {activeVideoSet.size} / {videos.length}
                      </span>

                      {!activeParent ? (
                        <button
                          type="button"
                          onClick={() => openCreateSubForm(activeCategory)}
                          className="inline-flex items-center gap-1 rounded-md border border-dashed border-white/15 px-2 py-0.5 text-[11px] text-dy-muted transition hover:border-dy-accent/60 hover:text-white"
                        >
                          <Plus className="h-3 w-3 text-dy-accent" />
                          添加二级分类
                        </button>
                      ) : (
                        <span className="text-[11px] text-dy-muted/75">
                          二级分类（勾选会同步归入「{activeParent.name}」）
                        </span>
                      )}
                    </div>

                    <div className="relative w-52">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dy-muted" />
                      <input
                        type="text"
                        value={videoSearch}
                        onChange={(e) => setVideoSearch(e.target.value)}
                        placeholder="搜索标题 / ID..."
                        className="w-full rounded-lg border border-white/[0.08] bg-white/[0.04] py-1 pl-8 pr-3 text-xs text-white placeholder:text-dy-muted/60 focus:border-dy-accent/60 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-0.5 rounded-lg bg-white/[0.04] p-0.5">
                      {(activeParent
                        ? ([
                            {
                              id: "in_parent",
                              label: `「${activeParent.name}」内 (${activeParentVideoSet.size})`,
                            },
                            {
                              id: "in_group",
                              label: `本子分类 (${activeVideoSet.size})`,
                            },
                            { id: "all", label: `全部 (${videos.length})` },
                          ] as const)
                        : ([
                            { id: "all", label: `全部 (${videos.length})` },
                            {
                              id: "in_group",
                              label: `本分类 (${activeVideoSet.size})`,
                            },
                            {
                              id: "uncategorized",
                              label: `未分类 (${uncategorizedTotal})`,
                            },
                          ] as const)
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setVideoScope(tab.id)}
                          className={`rounded-md px-2.5 py-1 transition ${
                            videoScope === tab.id
                              ? "bg-white/[0.14] font-medium text-white"
                              : "text-dy-muted hover:text-white"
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
                        className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2.5 py-1 text-dy-text transition hover:bg-dy-accent hover:text-white disabled:opacity-35"
                      >
                        <CheckSquare className="h-3 w-3" />
                        全选当前 ({filteredVideos.length})
                      </button>
                      <button
                        type="button"
                        onClick={unselectAllFiltered}
                        disabled={filteredVideos.length === 0}
                        className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-2.5 py-1 text-dy-muted transition hover:text-white disabled:opacity-35"
                      >
                        <Square className="h-3 w-3" />
                        移出当前
                      </button>
                    </div>
                  </div>
                </div>

                {/* 封面网格（每张封面底部标出当前已归属分类，整理更省心） */}
                <div className="flex-1 overflow-y-auto p-5">
                  {filteredVideos.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-dy-muted">
                      <span>没有符合条件的视频</span>
                      {videoScope === "in_parent" && activeParent && (
                        <button
                          type="button"
                          onClick={() => setVideoScope("all")}
                          className="rounded-lg bg-white/[0.08] px-3 py-1.5 text-xs text-white hover:bg-dy-accent"
                        >
                          切换到「全部」挑选
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-3.5 sm:grid-cols-4 lg:grid-cols-5">
                      {filteredVideos.map((video) => {
                        const checked = activeVideoSet.has(video.aweme_id);
                        const existingBadges =
                          videoBadgesMap.get(video.aweme_id) || [];
                        return (
                          <button
                            key={video.aweme_id}
                            type="button"
                            onClick={() => toggleVideoInActive(video.aweme_id)}
                            className={`group flex flex-col text-left transition ${
                              checked
                                ? "opacity-100"
                                : "opacity-80 hover:opacity-100"
                            }`}
                          >
                            <div
                              className={`relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-dy-card transition ${
                                checked
                                  ? "ring-2 ring-dy-accent shadow-lg shadow-dy-accent/20"
                                  : "ring-1 ring-white/[0.08] group-hover:ring-white/25"
                              }`}
                            >
                              <PickerCover video={video} dataDir={dataDir} />

                              <div
                                className={`absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full transition ${
                                  checked
                                    ? "bg-dy-accent text-white shadow"
                                    : "border border-white/45 bg-black/50 text-transparent group-hover:border-white"
                                }`}
                              >
                                <Check className="h-3.5 w-3.5 stroke-[3]" />
                              </div>

                              {/* 底部展示当前已归属分类（或未分类），一眼掌握整理状态 */}
                              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 pb-1.5 pt-5">
                                {existingBadges.length > 0 ? (
                                  <span className="inline-flex max-w-full items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white/90">
                                    <span
                                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                        getCategoryColorStyle(
                                          existingBadges[0].color
                                        ).dot
                                      }`}
                                    />
                                    <span className="truncate">
                                      {existingBadges[0].label}
                                    </span>
                                    {existingBadges.length > 1 && (
                                      <span className="shrink-0 opacity-75">
                                        +{existingBadges.length - 1}
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-white/45">
                                    未分类
                                  </span>
                                )}
                              </div>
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
      </div>
    </div>
  );
};
