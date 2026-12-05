export interface VideoItem {
  /** 抖音视频唯一 ID，用于拼出 https://www.douyin.com/video/{aweme_id} */
  aweme_id: string;
  /** 视频标题/文案 */
  title: string;
  /** 远程封面图 URL（可能随时间过期，仅作首次抓取来源） */
  cover_url?: string;
  /** 本地缓存的封面相对路径，例如 covers/{aweme_id}.jpg */
  cover_local?: string;
  /** 左上角自定义角标（例如：穿搭 / 剪辑 / 合集） */
  badge?: string;
  /** 自定义标签列表 */
  tags: string[];
  /** 是否星标收藏 */
  is_favorite: boolean;
  /** 本地记录的观看次数 */
  view_count: number;
  /** 创建或导入时间戳（ISO 字符串） */
  created_at: string;
  /** 个人备注 */
  note?: string;
}

export type ViewMode = "gallery" | "feed";

export type SortMode = "newest" | "oldest" | "views" | "shuffle";

export type CategoryColorKey =
  | "rose"
  | "sky"
  | "emerald"
  | "amber"
  | "violet"
  | "pink"
  | "teal"
  | "orange";

export interface CategoryItem {
  id: string;
  name: string;
  color: CategoryColorKey | string;
  video_ids: string[];
  created_at: string;
  /** 父分类 ID：null / undefined 表示一级分类；有值表示二级子分类（最多支持两级） */
  parent_id?: string | null;
}

/** null = 全部，UNCATEGORIZED_ID = 仅看未归入任何分组的作品，其余为具体 category.id 或一级分类下的未细分 */
export const UNCATEGORIZED_ID = "__uncategorized__";
export const SUB_UNCATEGORIZED_PREFIX = "__sub_uncat__:";

export function makeSubUncategorizedId(parentId: string): string {
  return `${SUB_UNCATEGORIZED_PREFIX}${parentId}`;
}

export function parseSubUncategorizedParentId(id: string | null): string | null {
  if (!id || !id.startsWith(SUB_UNCATEGORIZED_PREFIX)) return null;
  return id.slice(SUB_UNCATEGORIZED_PREFIX.length) || null;
}

export function isRootCategory(cat: CategoryItem): boolean {
  return !cat.parent_id;
}

export function getRootCategories(categories: CategoryItem[]): CategoryItem[] {
  return categories.filter((c) => !c.parent_id);
}

export function getChildCategories(
  categories: CategoryItem[],
  parentId: string
): CategoryItem[] {
  return categories.filter((c) => c.parent_id === parentId);
}

/** 计算分类的有效视频集合：一级分类包含自身及所有二级子分类视频并集；二级分类为自身 */
export function getEffectiveCategoryVideoSet(
  categories: CategoryItem[],
  categoryId: string,
  validVideoIds?: Set<string>
): Set<string> {
  const target = categories.find((c) => c.id === categoryId);
  const result = new Set<string>();
  if (!target) return result;
  const addIds = (ids: string[]) => {
    for (const id of ids) {
      if (!validVideoIds || validVideoIds.has(id)) {
        result.add(id);
      }
    }
  };
  addIds(target.video_ids);
  if (!target.parent_id) {
    for (const child of categories) {
      if (child.parent_id === target.id) {
        addIds(child.video_ids);
      }
    }
  }
  return result;
}

/** 获取某个一级分类下、尚未归入任何二级子分类的视频集合 */
export function getDirectOnlyCategoryVideoSet(
  categories: CategoryItem[],
  parentId: string,
  validVideoIds?: Set<string>
): Set<string> {
  const parent = categories.find((c) => c.id === parentId && !c.parent_id);
  const result = new Set<string>();
  if (!parent) return result;
  const childVideoSet = new Set<string>();
  for (const child of categories) {
    if (child.parent_id === parentId) {
      for (const id of child.video_ids) childVideoSet.add(id);
    }
  }
  for (const id of parent.video_ids) {
    if ((!validVideoIds || validVideoIds.has(id)) && !childVideoSet.has(id)) {
      result.add(id);
    }
  }
  return result;
}

/** 获取分类完整路径显示名（一级：`漫画`；二级：`漫画 / 热血`；未细分：`漫画 / 未细分`） */
export function getCategoryDisplayName(
  categories: CategoryItem[],
  categoryId: string
): string {
  if (categoryId === UNCATEGORIZED_ID) return "未分类";
  const subParentId = parseSubUncategorizedParentId(categoryId);
  if (subParentId) {
    const parent = categories.find((c) => c.id === subParentId);
    return parent ? `${parent.name} / 未细分` : "未细分";
  }
  const cat = categories.find((c) => c.id === categoryId);
  if (!cat) return "";
  if (cat.parent_id) {
    const parent = categories.find((c) => c.id === cat.parent_id);
    return parent ? `${parent.name} / ${cat.name}` : cat.name;
  }
  return cat.name;
}

/** 构造单条视频的去重分类徽章（同时属于父分类与子分类时合并展示为 `父 / 子`） */
export function getVideoCategoryBadges(
  categories: CategoryItem[],
  awemeId: string
): Array<{ id: string; label: string; color: string }> {
  const roots = getRootCategories(categories);
  const badges: Array<{ id: string; label: string; color: string }> = [];
  for (const root of roots) {
    const matchedChildren = categories.filter(
      (c) => c.parent_id === root.id && c.video_ids.includes(awemeId)
    );
    if (matchedChildren.length > 0) {
      for (const child of matchedChildren) {
        badges.push({
          id: child.id,
          label: `${root.name} / ${child.name}`,
          color: child.color,
        });
      }
    } else if (root.video_ids.includes(awemeId)) {
      badges.push({
        id: root.id,
        label: root.name,
        color: root.color,
      });
    }
  }
  return badges;
}

export const CATEGORY_COLOR_PRESETS: Array<{
  key: CategoryColorKey;
  label: string;
  dot: string;
  pillActive: string;
  badge: string;
}> = [
  {
    key: "rose",
    label: "玫红",
    dot: "bg-rose-500",
    pillActive: "bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/60",
    badge: "bg-rose-500/80 text-white",
  },
  {
    key: "sky",
    label: "天蓝",
    dot: "bg-sky-400",
    pillActive: "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/60",
    badge: "bg-sky-500/80 text-white",
  },
  {
    key: "emerald",
    label: "翠绿",
    dot: "bg-emerald-400",
    pillActive: "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/60",
    badge: "bg-emerald-500/80 text-white",
  },
  {
    key: "amber",
    label: "琥珀",
    dot: "bg-amber-400",
    pillActive: "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/60",
    badge: "bg-amber-500/80 text-white",
  },
  {
    key: "violet",
    label: "紫罗兰",
    dot: "bg-violet-400",
    pillActive: "bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/60",
    badge: "bg-violet-500/80 text-white",
  },
  {
    key: "pink",
    label: "樱粉",
    dot: "bg-pink-400",
    pillActive: "bg-pink-500/20 text-pink-200 ring-1 ring-pink-400/60",
    badge: "bg-pink-500/80 text-white",
  },
  {
    key: "teal",
    label: "青绿",
    dot: "bg-teal-400",
    pillActive: "bg-teal-500/20 text-teal-200 ring-1 ring-teal-400/60",
    badge: "bg-teal-500/80 text-white",
  },
  {
    key: "orange",
    label: "橘橙",
    dot: "bg-orange-400",
    pillActive: "bg-orange-500/20 text-orange-200 ring-1 ring-orange-400/60",
    badge: "bg-orange-500/80 text-white",
  },
];

export function getCategoryColorStyle(color?: string) {
  return (
    CATEGORY_COLOR_PRESETS.find((c) => c.key === color) ||
    CATEGORY_COLOR_PRESETS[0]
  );
}

export interface DataPaths {
  data_dir: string;
  videos_file: string;
  covers_dir: string;
  webview_profile_dir: string;
}

export interface ExtractedVideo {
  aweme_id: string;
  title: string;
  cover_url?: string | null;
  created_at?: string | null;
  source?: string | null;
}

export interface ExtractResult {
  ok: boolean;
  error?: string | null;
  url: string;
  page_title: string;
  is_private_page: boolean;
  dom_count: number;
  captured_count: number;
  items: ExtractedVideo[];
}

export interface CoverTask {
  aweme_id: string;
  cover_url: string;
}

export interface CoverDownloaded {
  aweme_id: string;
  cover_local: string;
}

export interface CoverBatchResult {
  downloaded: CoverDownloaded[];
  failed: string[];
  skipped: number;
}

export interface CoverProgressEvent {
  completed: number;
  total: number;
  aweme_id: string;
  ok: boolean;
}

/** 从抖音分享文案或链接中提取 15-22 位数字视频 ID */
export function extractAwemeId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{15,22}$/.test(trimmed)) {
    return trimmed;
  }
  const match =
    trimmed.match(/video\/(\d{15,22})/) ||
    trimmed.match(/modal_id=(\d{15,22})/) ||
    trimmed.match(/note\/(\d{15,22})/) ||
    trimmed.match(/(?:^|\s)(\d{15,22})(?:\s|$)/);
  return match ? match[1] : null;
}

export function getDouyinVideoUrl(awemeId: string): string {
  return `https://www.douyin.com/video/${awemeId}`;
}
