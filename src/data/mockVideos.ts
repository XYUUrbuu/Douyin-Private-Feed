import { VideoItem } from "../types/video";

/**
 * 首次启动且本地库为空时的示例数据，用于验证深色 6 列网格与上下刷交互。
 * 当用户导入自己的真实私密作品后会自动替换为真实数据。
 */
export const MOCK_VIDEOS: VideoItem[] = [
  {
    aweme_id: "7300000000000000001",
    title: "示例作品 #1：点击右上角「导入作品」添加你的真实私密视频",
    badge: "示例",
    tags: ["穿搭", "收藏"],
    is_favorite: true,
    view_count: 18,
    created_at: "2026-11-28T10:00:00Z",
    note: "支持滚轮上下刷与键盘快捷键",
  },
  {
    aweme_id: "7300000000000000002",
    title: "示例作品 #2：四季皆有夏日风情 #二次元 #日常记录",
    badge: "合集",
    tags: ["二次元", "日常"],
    is_favorite: false,
    view_count: 12,
    created_at: "2026-11-25T14:30:00Z",
  },
  {
    aweme_id: "7300000000000000003",
    title: "示例作品 #3：本地零视频占用，只缓存封面图和索引",
    badge: "置顶",
    tags: ["灵感", "剪辑"],
    is_favorite: true,
    view_count: 24,
    created_at: "2026-11-20T09:15:00Z",
  },
  {
    aweme_id: "7300000000000000004",
    title: "示例作品 #4：支持按标题、标签即时过滤",
    tags: ["穿搭"],
    is_favorite: false,
    view_count: 7,
    created_at: "2026-11-18T18:45:00Z",
  },
  {
    aweme_id: "7300000000000000005",
    title: "示例作品 #5：点击任意卡片直接从该视频开始上下刷",
    tags: ["日常", "收藏"],
    is_favorite: false,
    view_count: 15,
    created_at: "2026-11-12T20:10:00Z",
  },
  {
    aweme_id: "7300000000000000006",
    title: "示例作品 #6：先点顶部「登录抖音」保持私密作品访问权限",
    badge: "提示",
    tags: ["二次元"],
    is_favorite: true,
    view_count: 9,
    created_at: "2026-11-05T11:20:00Z",
  },
];
