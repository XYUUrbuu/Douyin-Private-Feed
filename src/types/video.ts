export type VideoPlatform = "douyin" | "heybox";

export type PlatformFilter = "all" | VideoPlatform;

export interface VideoItem {
  /** 作品唯一主键：抖音为 15-22 位数字 aweme_id；小黑盒为 heybox_{link_id} */
  aweme_id: string;
  /** 来源平台（缺省按 douyin 处理，完全兼容历史数据） */
  platform?: VideoPlatform;
  /** 原帖链接（可选，小黑盒等来源优先用于打开原页） */
  source_url?: string;
  /** 视频标题/文案 */
  title: string;
  /** 远程封面图 URL（竖截/默认封面） */
  cover_url?: string;
  /** 本地缓存的竖截/默认封面相对路径，例如 covers/{aweme_id}.jpg */
  cover_local?: string;
  /** 远程横屏/原图封面 URL（抖音 origin_cover 等未裁切原比例封面，供紧凑模式展示） */
  cover_wide_url?: string;
  /** 本地缓存的横屏/原图封面相对路径，例如 covers/{aweme_id}_wide.jpg */
  cover_wide_local?: string;
  /** 左上角自定义角标（例如：穿搭 / 剪辑 / 合集） */
  badge?: string;
  /** 自定义标签列表 */
  tags: string[];
  /** 历史兼容字段（点赞功能已取消，保留仅用于兼容旧备份文件） */
  is_favorite?: boolean;
  /** 本地记录的观看次数 */
  view_count: number;
  /** 创建或导入时间戳（ISO 字符串） */
  created_at: string;
  /** 个人备注 */
  note?: string;
  /** 画面旋转角度（0 | 90 | 180 | 270） */
  rotation?: number;
}

export type ViewMode = "gallery" | "feed";

export type PlayerMode = "feed" | "theater";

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

export interface CategoryColorPreset {
  key: CategoryColorKey;
  label: string;
  hex: string;
  dot: string;
  dotGlow: string;
  iconTile: string;
  iconTileActive: string;
  subPillSoft: string;
  pillActive: string;
  subPillActive: string;
  treeActive: string;
  badge: string;
}

export const CATEGORY_COLOR_PRESETS: CategoryColorPreset[] = [
  {
    key: "rose",
    label: "玫红",
    hex: "#F43F5E",
    dot: "bg-rose-500",
    dotGlow: "shadow-[0_0_8px_rgba(244,63,94,0.85)]",
    iconTile: "bg-rose-500/[0.14] text-rose-300 ring-1 ring-rose-400/25",
    iconTileActive:
      "bg-gradient-to-br from-rose-500 to-pink-600 text-white shadow-[0_4px_14px_-2px_rgba(244,63,94,0.65)]",
    subPillSoft:
      "bg-rose-500/[0.17] text-rose-50 ring-1 ring-rose-400/45 shadow-[0_4px_14px_-6px_rgba(244,63,94,0.5)]",
    pillActive:
      "bg-gradient-to-r from-rose-500/25 via-rose-500/15 to-pink-500/10 text-rose-50 ring-1 ring-rose-400/55 shadow-[0_0_18px_-4px_rgba(244,63,94,0.55)]",
    subPillActive:
      "bg-gradient-to-r from-rose-500/30 to-rose-400/15 text-rose-50 ring-1 ring-rose-400/60 shadow-[0_0_14px_-3px_rgba(244,63,94,0.5)]",
    treeActive:
      "bg-gradient-to-r from-rose-500/20 via-rose-500/10 to-transparent text-white ring-1 ring-rose-400/40",
    badge: "bg-rose-500/80 text-white",
  },
  {
    key: "sky",
    label: "天蓝",
    hex: "#38BDF8",
    dot: "bg-sky-400",
    dotGlow: "shadow-[0_0_8px_rgba(56,189,248,0.85)]",
    iconTile: "bg-sky-500/[0.14] text-sky-300 ring-1 ring-sky-400/25",
    iconTileActive:
      "bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-[0_4px_14px_-2px_rgba(56,189,248,0.65)]",
    subPillSoft:
      "bg-sky-500/[0.17] text-sky-50 ring-1 ring-sky-400/45 shadow-[0_4px_14px_-6px_rgba(56,189,248,0.5)]",
    pillActive:
      "bg-gradient-to-r from-sky-500/25 via-sky-500/15 to-cyan-500/10 text-sky-50 ring-1 ring-sky-400/55 shadow-[0_0_18px_-4px_rgba(56,189,248,0.55)]",
    subPillActive:
      "bg-gradient-to-r from-sky-500/30 to-sky-400/15 text-sky-50 ring-1 ring-sky-400/60 shadow-[0_0_14px_-3px_rgba(56,189,248,0.5)]",
    treeActive:
      "bg-gradient-to-r from-sky-500/20 via-sky-500/10 to-transparent text-white ring-1 ring-sky-400/40",
    badge: "bg-sky-500/80 text-white",
  },
  {
    key: "emerald",
    label: "翠绿",
    hex: "#34D399",
    dot: "bg-emerald-400",
    dotGlow: "shadow-[0_0_8px_rgba(52,211,153,0.85)]",
    iconTile: "bg-emerald-500/[0.14] text-emerald-300 ring-1 ring-emerald-400/25",
    iconTileActive:
      "bg-gradient-to-br from-emerald-400 to-teal-600 text-white shadow-[0_4px_14px_-2px_rgba(52,211,153,0.6)]",
    subPillSoft:
      "bg-emerald-500/[0.17] text-emerald-50 ring-1 ring-emerald-400/45 shadow-[0_4px_14px_-6px_rgba(52,211,153,0.45)]",
    pillActive:
      "bg-gradient-to-r from-emerald-500/25 via-emerald-500/15 to-teal-500/10 text-emerald-50 ring-1 ring-emerald-400/55 shadow-[0_0_18px_-4px_rgba(52,211,153,0.5)]",
    subPillActive:
      "bg-gradient-to-r from-emerald-500/30 to-emerald-400/15 text-emerald-50 ring-1 ring-emerald-400/60 shadow-[0_0_14px_-3px_rgba(52,211,153,0.45)]",
    treeActive:
      "bg-gradient-to-r from-emerald-500/20 via-emerald-500/10 to-transparent text-white ring-1 ring-emerald-400/40",
    badge: "bg-emerald-500/80 text-white",
  },
  {
    key: "amber",
    label: "琥珀",
    hex: "#FBBF24",
    dot: "bg-amber-400",
    dotGlow: "shadow-[0_0_8px_rgba(251,191,36,0.85)]",
    iconTile: "bg-amber-500/[0.14] text-amber-300 ring-1 ring-amber-400/25",
    iconTileActive:
      "bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-[0_4px_14px_-2px_rgba(251,191,36,0.6)]",
    subPillSoft:
      "bg-amber-500/[0.17] text-amber-50 ring-1 ring-amber-400/45 shadow-[0_4px_14px_-6px_rgba(251,191,36,0.45)]",
    pillActive:
      "bg-gradient-to-r from-amber-500/25 via-amber-500/15 to-yellow-500/10 text-amber-50 ring-1 ring-amber-400/55 shadow-[0_0_18px_-4px_rgba(251,191,36,0.48)]",
    subPillActive:
      "bg-gradient-to-r from-amber-500/30 to-amber-400/15 text-amber-50 ring-1 ring-amber-400/60 shadow-[0_0_14px_-3px_rgba(251,191,36,0.45)]",
    treeActive:
      "bg-gradient-to-r from-amber-500/20 via-amber-500/10 to-transparent text-white ring-1 ring-amber-400/40",
    badge: "bg-amber-500/80 text-white",
  },
  {
    key: "violet",
    label: "紫罗兰",
    hex: "#A78BFA",
    dot: "bg-violet-400",
    dotGlow: "shadow-[0_0_8px_rgba(167,139,250,0.85)]",
    iconTile: "bg-violet-500/[0.15] text-violet-300 ring-1 ring-violet-400/25",
    iconTileActive:
      "bg-gradient-to-br from-violet-400 to-purple-600 text-white shadow-[0_4px_14px_-2px_rgba(167,139,250,0.65)]",
    subPillSoft:
      "bg-violet-500/[0.18] text-violet-50 ring-1 ring-violet-400/45 shadow-[0_4px_14px_-6px_rgba(167,139,250,0.5)]",
    pillActive:
      "bg-gradient-to-r from-violet-500/25 via-violet-500/15 to-purple-500/10 text-violet-50 ring-1 ring-violet-400/55 shadow-[0_0_18px_-4px_rgba(167,139,250,0.55)]",
    subPillActive:
      "bg-gradient-to-r from-violet-500/30 to-violet-400/15 text-violet-50 ring-1 ring-violet-400/60 shadow-[0_0_14px_-3px_rgba(167,139,250,0.5)]",
    treeActive:
      "bg-gradient-to-r from-violet-500/20 via-violet-500/10 to-transparent text-white ring-1 ring-violet-400/40",
    badge: "bg-violet-500/80 text-white",
  },
  {
    key: "pink",
    label: "樱粉",
    hex: "#F472B6",
    dot: "bg-pink-400",
    dotGlow: "shadow-[0_0_8px_rgba(244,114,182,0.85)]",
    iconTile: "bg-pink-500/[0.15] text-pink-300 ring-1 ring-pink-400/25",
    iconTileActive:
      "bg-gradient-to-br from-pink-400 to-fuchsia-600 text-white shadow-[0_4px_14px_-2px_rgba(244,114,182,0.65)]",
    subPillSoft:
      "bg-pink-500/[0.18] text-pink-50 ring-1 ring-pink-400/45 shadow-[0_4px_14px_-6px_rgba(244,114,182,0.5)]",
    pillActive:
      "bg-gradient-to-r from-pink-500/25 via-pink-500/15 to-fuchsia-500/10 text-pink-50 ring-1 ring-pink-400/55 shadow-[0_0_18px_-4px_rgba(244,114,182,0.55)]",
    subPillActive:
      "bg-gradient-to-r from-pink-500/30 to-pink-400/15 text-pink-50 ring-1 ring-pink-400/60 shadow-[0_0_14px_-3px_rgba(244,114,182,0.5)]",
    treeActive:
      "bg-gradient-to-r from-pink-500/20 via-pink-500/10 to-transparent text-white ring-1 ring-pink-400/40",
    badge: "bg-pink-500/80 text-white",
  },
  {
    key: "teal",
    label: "青绿",
    hex: "#2DD4BF",
    dot: "bg-teal-400",
    dotGlow: "shadow-[0_0_8px_rgba(45,212,191,0.85)]",
    iconTile: "bg-teal-500/[0.14] text-teal-300 ring-1 ring-teal-400/25",
    iconTileActive:
      "bg-gradient-to-br from-teal-400 to-cyan-600 text-white shadow-[0_4px_14px_-2px_rgba(45,212,191,0.6)]",
    subPillSoft:
      "bg-teal-500/[0.17] text-teal-50 ring-1 ring-teal-400/45 shadow-[0_4px_14px_-6px_rgba(45,212,191,0.45)]",
    pillActive:
      "bg-gradient-to-r from-teal-500/25 via-teal-500/15 to-cyan-500/10 text-teal-50 ring-1 ring-teal-400/55 shadow-[0_0_18px_-4px_rgba(45,212,191,0.5)]",
    subPillActive:
      "bg-gradient-to-r from-teal-500/30 to-teal-400/15 text-teal-50 ring-1 ring-teal-400/60 shadow-[0_0_14px_-3px_rgba(45,212,191,0.45)]",
    treeActive:
      "bg-gradient-to-r from-teal-500/20 via-teal-500/10 to-transparent text-white ring-1 ring-teal-400/40",
    badge: "bg-teal-500/80 text-white",
  },
  {
    key: "orange",
    label: "橘橙",
    hex: "#FB923C",
    dot: "bg-orange-400",
    dotGlow: "shadow-[0_0_8px_rgba(251,146,60,0.85)]",
    iconTile: "bg-orange-500/[0.14] text-orange-300 ring-1 ring-orange-400/25",
    iconTileActive:
      "bg-gradient-to-br from-orange-400 to-amber-600 text-white shadow-[0_4px_14px_-2px_rgba(251,146,60,0.6)]",
    subPillSoft:
      "bg-orange-500/[0.17] text-orange-50 ring-1 ring-orange-400/45 shadow-[0_4px_14px_-6px_rgba(251,146,60,0.45)]",
    pillActive:
      "bg-gradient-to-r from-orange-500/25 via-orange-500/15 to-amber-500/10 text-orange-50 ring-1 ring-orange-400/55 shadow-[0_0_18px_-4px_rgba(251,146,60,0.5)]",
    subPillActive:
      "bg-gradient-to-r from-orange-500/30 to-orange-400/15 text-orange-50 ring-1 ring-orange-400/60 shadow-[0_0_14px_-3px_rgba(251,146,60,0.45)]",
    treeActive:
      "bg-gradient-to-r from-orange-500/20 via-orange-500/10 to-transparent text-white ring-1 ring-orange-400/40",
    badge: "bg-orange-500/80 text-white",
  },
];

export function getCategoryColorStyle(color?: string): CategoryColorPreset {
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
  platform?: VideoPlatform;
  title: string;
  cover_url?: string | null;
  cover_wide_url?: string | null;
  created_at?: string | null;
  source?: string | null;
  is_private?: boolean | null;
  has_video?: boolean | null;
  source_url?: string | null;
}

export interface ExtractResult {
  ok: boolean;
  error?: string | null;
  platform?: VideoPlatform;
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
  variant?: "default" | "wide";
}

export interface CoverDownloaded {
  aweme_id: string;
  cover_local: string;
  variant?: "default" | "wide";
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

export function getVideoPlatform(
  video: Pick<VideoItem, "aweme_id" | "platform">
): VideoPlatform {
  if (video.platform === "heybox" || video.aweme_id.startsWith("heybox_")) {
    return "heybox";
  }
  return "douyin";
}

export function getRawSourceId(awemeId: string): string {
  return awemeId.startsWith("heybox_") ? awemeId.slice("heybox_".length) : awemeId;
}

export function getPlatformLabel(platform: VideoPlatform): string {
  return platform === "heybox" ? "小黑盒" : "抖音";
}

export function isValidVideoId(id: string): boolean {
  return /^\d{15,22}$/.test(id) || /^heybox_[0-9a-zA-Z]{4,32}$/.test(id);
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

export interface ParsedVideoReference {
  platform: VideoPlatform;
  aweme_id: string;
  raw_id: string;
  source_url?: string;
}

/** 智能识别单行文本中的抖音或小黑盒作品链接/ID */
export function extractVideoReference(input: string): ParsedVideoReference | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // 1. 直接粘贴的 heybox_{id}
  const directHeybox = trimmed.match(/^heybox_([0-9a-zA-Z]{4,32})$/);
  if (directHeybox) {
    const rawId = directHeybox[1];
    return {
      platform: "heybox",
      aweme_id: `heybox_${rawId}`,
      raw_id: rawId,
      source_url: `https://www.xiaoheihe.cn/app/bbs/link/${rawId}`,
    };
  }

  // 2. 小黑盒网页/App 分享链接（含 link_id= 或 /link/{id}）
  const looksHeybox =
    /xiaoheihe\.cn|heybox|小黑盒/i.test(trimmed) || /[?&]link_id=\d{5,18}/.test(trimmed);
  if (looksHeybox) {
    const m =
      trimmed.match(/\/bbs\/(?:web\/)?link\/(\d{5,18})/) ||
      trimmed.match(/\/app\/bbs\/link\/(\d{5,18})/) ||
      trimmed.match(/[?&]link_id=(\d{5,18})/) ||
      trimmed.match(/\/link\/(\d{5,18})/);
    if (m) {
      const rawId = m[1];
      const urlMatch = trimmed.match(/https?:\/\/[^\s]+/);
      return {
        platform: "heybox",
        aweme_id: `heybox_${rawId}`,
        raw_id: rawId,
        source_url: urlMatch ? urlMatch[0] : `https://www.xiaoheihe.cn/app/bbs/link/${rawId}`,
      };
    }
  }

  // 3. 抖音链接或 15-22 位纯数字 ID
  const dyId = extractAwemeId(trimmed);
  if (dyId) {
    return {
      platform: "douyin",
      aweme_id: dyId,
      raw_id: dyId,
    };
  }

  return null;
}

export function getDouyinVideoUrl(awemeId: string): string {
  return `https://www.douyin.com/video/${awemeId}`;
}

export function getVideoSourceUrl(
  video: Pick<VideoItem, "aweme_id" | "platform" | "source_url">
): string {
  if (getVideoPlatform(video) === "heybox") {
    return (
      video.source_url ||
      `https://www.xiaoheihe.cn/app/bbs/link/${getRawSourceId(video.aweme_id)}`
    );
  }
  return getDouyinVideoUrl(video.aweme_id);
}
