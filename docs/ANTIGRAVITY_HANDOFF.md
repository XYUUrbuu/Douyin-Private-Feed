# 项目交接与总体开发大纲（给反重力 Antigravity & 轮流协作指南）

> **致反重力（Antigravity）**：本项目由用户主导，由 **Gemini** 与 **反重力（本地 IDE）** 轮流协作开发。请你在接手任何任务前先通读本文档，严格遵循既定的架构方向、数据契约与分支协作规范。

---

## 1. 项目目的与核心约束

用户有 **200 多条自己发布的抖音私密作品**（不会删除，仅设为私密），希望在 **Windows 电脑** 上拥有一个类似抖音体验的专属桌面播放器，同时满足以下硬性要求：

1. **极低本地硬盘占用（核心原则）**
   - **严禁将视频文件批量下载到本地硬盘**。
   - 本地仅存储：
     - 轻量索引数据：`%APPDATA%/com.xyuurbuu.douyin-private-feed/videos.json`（200+ 条仅几百 KB）。
     - 封面缩略图缓存：`%APPDATA%/com.xyuurbuu.douyin-private-feed/covers/{aweme_id}.jpg`（约 15–30 MB，防止网络封面链接过期变灰）。
2. **私密作品的播放前提：持久化登录态**
   - 抖音私密作品无法通过匿名公开链接播放，必须带用户本人的登录 Cookie。
   - 本项目选择 **Tauri v2（Windows 原生 Edge WebView2）** 的两个原因：
     1. Edge WebView2 **原生内置 H.264 / HEVC / AAC 视频解码器**，不会像标准开源 Electron 那样出现视频黑屏。
     2. Tauri v2 支持为 WebView 指定独立的持久化 `data_directory`，用户在内置窗口扫码登录一次自己的抖音账号后，Cookie 会持久保留，后续直接流式播放私密作品。
3. **安全与合规边界**
   - 仅限个人自用浏览自己的私密作品，**禁止编写高频批量爬虫接口**。
   - 200+ 条作品导入采用**半自动页面提取**方式：用户在内置的抖音登录窗口打开自己的“私密作品”页，手动滚动加载完成后，点击按钮通过前端脚本提取当前 DOM 已加载的作品信息入库。

---

## 2. 两大核心界面规格

### 界面一：深色多列网格画廊（`src/components/GalleryView.tsx`）
对标抖音网页版深色画廊风格：
- **视觉基调**：深色背景（`#161823`），卡片底色 `#222430`，主强调色 `#FE2C55`。
- **响应式网格**：宽屏下默认 **6 列**（自适应 2–6 列），每张卡片固定 **`3:4` 竖版比例**、圆角裁切。
- **卡片信息**：
  - 封面图（优先读本地缓存封面，缺省时显示优雅占位符）。
  - 左上角：自定义标签角标（如“穿搭”“剪辑”“收藏”等，类似抖音“共创”角标位）。
  - 左下角：点赞/收藏心形标记与序号或自定义数值。
  - 卡片下方：单行截断标题（`line-clamp-1`）。
- **顶部工具栏**：
  - 视图切换（画廊 / 上下刷）、登录抖音入口、同步/导入作品入口。
  - 关键词搜索框（支持按标题、标签、备注搜索）。
  - 标签筛选条、排序切换（最新 / 最早 / 随机乱序 / 仅看收藏）。
- **联动**：点击任意卡片，携带当前筛选与排序后的播放队列直接进入「上下刷视图」并定位到该视频。

### 界面二：沉浸式短视频上下刷（`src/components/FeedView.tsx`）
- **交互操作**：
  - 鼠标滚轮（带防抖）或键盘 `↑ / ↓`、`W / S` 切换上一条 / 下一条。
  - `Space` 暂停 / 播放，`Esc` 一键返回网格画廊。
- **侧边悬浮栏**：
  - 收藏/置顶、快捷打标签、单条循环开关、随机模式开关、外部/独立 WebView 打开、返回画廊。
- **播放核心（M1 → M3 演进）**：
  - M0 阶段为播放器占位框架 + 独立 WebView 窗口打开预览。
  - M1–M3 阶段接入**嵌入式子 WebView**（加载 `https://www.douyin.com/video/{aweme_id}`，共享持久化登录目录），并通过注入 CSS 隐藏抖音网页端自带的顶部栏、左侧导航栏与右侧推荐/评论区，实现纯净的竖屏刷片体验。

---

## 3. 技术栈与项目目录

- **桌面端内核**：Tauri v2（Rust + Windows Edge WebView2）
- **前端**：React 18 + TypeScript + Vite 6 + Tailwind CSS 3 + Lucide Icons
- **数据存储**：本地 JSON（`videos.json`）+ 本地封面目录（`covers/`）

```text
Douyin-Private-Feed/
├── docs/
│   └── ANTIGRAVITY_HANDOFF.md   # 本交接与开发大纲文档（每次大迭代请同步更新进度）
├── src/
│   ├── types/video.ts           # 核心数据模型（VideoItem, AppSettings, FilterState）
│   ├── data/mockVideos.ts       # M0 演示用示例数据（导入真实数据后自动隐藏）
│   ├── lib/tauriBridge.ts       # 前端调用 Rust IPC 的统一封装（兼容浏览器预览模式）
│   ├── components/
│   │   ├── GalleryView.tsx      # 界面一：深色多列网格画廊
│   │   ├── FeedView.tsx         # 界面二：沉浸式短视频上下刷
│   │   └── ImportModal.tsx      # 手动粘贴链接导入弹窗（M2 扩展为半自动同步）
│   ├── App.tsx                  # 主应用状态与双视图路由
│   ├── index.css                # Tailwind 样式与暗色滚动条定制
│   └── main.tsx
└── src-tauri/
    ├── Cargo.toml               # Rust 依赖（tauri v2, serde, serde_json）
    ├── tauri.conf.json          # Tauri v2 窗口与权限配置（M0 暂关 bundle 避免缺图标报错）
    ├── capabilities/default.json
    └── src/
        ├── main.rs
        └── lib.rs               # Rust IPC 命令：读写视频库、打开持久化登录/播放窗口
```

---

## 4. 前后端 IPC 契约（已定义，后续请保持向后兼容）

| Rust Command | 参数 | 返回值 | 说明 |
| :--- | :--- | :--- | :--- |
| `load_videos` | 无 | `Vec<VideoItem>` | 从 `app_data_dir/videos.json` 读取全部视频索引 |
| `save_videos` | `videos: Vec<VideoItem>` | `()` | 保存完整视频列表到本地 JSON |
| `load_categories` | 无 | `Vec<CategoryItem>` | 从 `app_data_dir/categories.json` 读取自定义分类（支持 `parent_id` 最多两级） |
| `save_categories` | `categories: Vec<CategoryItem>` | `()` | 保存自定义一/二级分类及 `video_ids` 到本地 JSON（Rust 端严格校验最多两级） |
| `get_data_paths` | 无 | `{ data_dir, videos_file, covers_dir, webview_profile_dir }` | 获取本地数据与持久化 Cookie 目录路径 |
| `open_douyin_login_window` | 无 | `()` | 打开带持久化 `data_directory` 的抖音官网登录窗口 |
| `open_video_window` | `aweme_id: String, title: String` | `()` | 使用同一持久化登录态打开单条私密视频独立播放窗口（复用已打开窗口） |
| `open_douyin_private_page` | 无 | `()` | 打开抖音个人主页并自动尝试切到「作品 → 私密作品 🔒」子标签（M2） |
| `extract_videos_from_login_window` | 无 | `ExtractResult` | 通过 `eval_with_callback` 提取当前页已加载的私密作品（DOM + React Fiber + 被动滚动缓存）（M2） |
| `download_cover` / `download_covers_batch` | `aweme_id, cover_url` / `items` | `String` / `CoverBatchResult` | 并发缓存封面到本地 `covers/{aweme_id}.jpg`，并推送 `cover-download-progress` 进度事件（M2） |
| `delete_video_cover` | `aweme_id: String` | `()` | 删除单条作品的本地封面缓存（M2） |
| `mount_feed_player` | `aweme_id, x, y, width, height, loop_single, muted` | `()` | 在主窗口 9:16 舞台挂载/切换原生子 WebView2（`douyin-embed`）并注入净化脚本（M3） |
| `update_feed_player_bounds` | `x, y, width, height` | `()` | 窗口缩放时实时对齐子 WebView2 坐标与尺寸（M3） |
| `hide_feed_player` | 无 | `()` | 返回画廊或打开弹窗时立即暂停并隐藏子 WebView2（M3） |
| `set_feed_player_options` / `toggle_feed_player_play` / `reload_feed_player` | `loop_single, muted` / 无 | `()` | 实时同步循环/静音状态、切换播放暂停与刷新当前视频（M3） |
| `resolve_video_media` | `aweme_id: String, force_refresh?: bool` | `ResolvedMediaResponse` | 经不可见后台解析器获取私密视频流/图文地址，并经本地零落盘 Range 代理返回原生 `<video>` 可播地址 |
| `prefetch_video_media` | `aweme_id: String` | `()` | 后台静默预解析下一条视频（25 分钟内存缓存），实现上下刷秒开 |
| `set_window_mode` | `mode: "gallery" \| "feed" \| "theater", video_width?: u32, video_height?: u32` | `()` | 在画廊宽屏、紧凑 9:16 手机竖屏上下刷、以及大屏横屏视频比例自适应影院三种窗口尺寸间自动切换，返回画廊精确还原位置与最大化状态 |

---

## 5. 开发里程碑（Milestones）与轮流分工建议

### M0：项目初始化与双视图骨架（✅ 已由 Gemini 完成）
- 搭建 Tauri v2 + React + TS + Tailwind v3 工程。
- 完成深色多列网格画廊 UI、上下刷视图框架、手动链接导入弹窗、本地 JSON 持久化命令、带持久化 `data_directory` 的抖音登录/播放窗口命令。

### M1：Windows 本地跑通 + 私密作品实测（✅ 已由 反重力 完成）
- 在本地 Windows 运行 `npm install` 与 `npm run tauri dev`，修复任何环境或依赖细节（如补充默认图标或 Rust 编译警告）。
- 点击「登录抖音」按钮扫码登录，验证关闭重开 App 后登录态是否持久化保留。
- 输入 1 条用户真实的私密作品链接/ID，验证 `open_video_window` 能正常播放且无黑屏/无解码问题。

### M2：200+ 私密作品半自动同步与本地封面缓存（✅ 已由 反重力 完成）
- 在抖音登录窗口内（自动尝试切到「我的 → 作品 → 私密作品 🔒」页，用户手动滚动加载后），提供一键提取脚本：结合 DOM + React Fiber + 被动滚动缓存抓取 `aweme_id`、标题和封面图 URL，预览去重入库写入 `videos.json`（不发额外爬虫请求，严格排除喜欢/推荐列表）。
- 在 Rust 端新增 `download_cover` / `download_covers_batch` 命令（`reqwest` + 并发限流 4 + 实时进度事件），将封面图下载到 `covers/{aweme_id}.jpg`，前端启用 `protocol-asset` + `convertFileSrc` 直接加载本地封面。

### M3：沉浸式上下刷内嵌播放 + 页面净化（✅ 已由 反重力 完成）
- 将 `FeedView` 中央 9:16 区域对接 Tauri v2 原生子 WebView（`Window::add_child` 挂载 `douyin-embed`，共享持久化 `douyin_webview_profile`，`ResizeObserver` 实时对齐窗口尺寸），实现同一界面内零遮挡上下刷私密视频。
- 通过 `initialization_script` 向抖音播放页注入净化 CSS/JS：隐藏顶部栏、左侧导航、右侧评论/推荐、切视频浮标和登录弹窗；通过 `on_document_title_changed` 零延迟回传滚轮、键盘（`↑/↓`、`W/S`、`Space`、`M`、`Esc`）与播完事件，支持单条循环 / 播完自动连播下一条，并在右侧面板内置快捷打标签与个人备注。

### M4：体验打磨与 Windows 打包
- 记住上次浏览的视频位置、自定义标签管理、批量管理/删除失效条目。
- 准备应用图标（`npx tauri icon`），开启 `tauri.conf.json` 的 `bundle.active: true`，打包 Windows `.msi` / `.exe` 安装程序。

---

## 6. Gemini ↔ 反重力 轮流协作规范

1. **分支管理**：除 M0 初始化外，后续每个里程碑或功能模块请新建独立分支（如 `feat/m1-windows-verify`、`feat/m2-private-sync`），验证通过后再合并进 `main`，避免直接覆盖对方进度。
2. **本地测试归反重力**：Rust 编译、WebView2 实际渲染、抖音扫码登录与真机播放测试由反重力在本地 Windows 执行；文档、前端大组件、架构设计或独立功能分支代码可随时交给 Gemini 推送到 GitHub。
3. **交接日志**：每次完成一个阶段，请在下方追加一行简短的交接记录（日期、执行者、完成项、遗留问题）。

### 交接日志
- **2026-12-04 | Gemini**：完成 M0 初始化，创建仓库并推送 Tauri v2 + React + Tailwind 双视图骨架、Rust 持久化数据与登录窗口命令、以及本文档。下一步请反重力在 Windows 本地拉取代码，执行 `npm install && npm run tauri dev` 验证 M1。
- **2026-12-05 | Antigravity**：完成 M1 Windows 本地验证（`feat/m1-windows-verify`）。采用免 Visual Studio 的 Rust `stable-x86_64-pc-windows-gnu` + MinGW 工具链跑通全流程；补齐 `src-tauri/icons/` 默认应用图标、将 `Cargo.toml` 改为桌面 `rlib` 修复 GNU 链接溢出；修复 `open_douyin_login_window` / `open_video_window` 同步命令在 Windows WebView2 下的 COM/STA 白屏死锁问题（改为 `async fn` 并支持复用播放窗口）；修复 `extractAwemeId` 混合文本解析并增加 Toast 提示；实测内置抖音窗口正常渲染且持久化 `douyin_webview_profile`，用户已完成扫码登录验证。下一步推进 M2 与 M3。
- **2026-12-05 | Antigravity**：完成 M2（`feat/m2-private-sync`）与 M3（`feat/m3-embedded-feed`）并均已合并至 `main`。M2 实现抖音私密页自动切「私密作品 🔒」子标签、DOM + React Fiber + 被动滚动缓存提取（严格排除喜欢/推荐流）、`reqwest` 并发本地封面缓存与 `assetProtocol` 本地加载，真机实测首屏 61/61 条私密作品 100% 精准入库且本地封面仅占 1.48 MB；M3 基于 Tauri v2 `Window::add_child` 实现主界面 9:16 原生子 WebView 内嵌纯净播放、页面净化、`on_document_title_changed` 零延迟回传滚轮/快捷键/播完事件、单条循环与自动连播、以及右侧快捷打标签与备注。下一步进入 M4（记住上次位置、标签/失效条目批量管理、Windows 安装包打包）。
- **2026-12-05 | Antigravity**：新增自定义分类分组功能（`feat/categories-manager`）并更新独立 Release 正式版与桌面快捷方式。支持新建/重命名/换色/删除分组、`categories.json` 本地持久化、可视化封面网格批量编辑组内视频（含搜索与全部/组内/未归组筛选）、画廊顶部分类栏与专属分组上下刷队列、单卡悬停快捷归组及播放页右侧边看边归组；实测全部 218 条作品及分类持久化正常。
- **2026-12-05 | Antigravity**：将上下刷彻底升级为**自研手机端风格原生播放器**（`feat/native-mobile-player`）并更新桌面正式版。Rust 端新增不可见静音后台解析器 `douyin-resolver`（基于 `cookies_for_url` 透传私密域名 `video-web-cn.douyin.com` 登录态 Cookie）+ 零落盘本地 HTTP Range 流式代理 `media_proxy.rs`（支持 `206 Partial Content` 秒拖进度条、25 分钟内存缓存与下一条预解析，关闭主窗口自动清理后台进程）；前端彻底重做 `FeedView.tsx` 为氛围光晕 + 居中 9:16 手机影院界面，支持单击暂停、双击红心爆发、长按 2x 倍速、拖拽/滚轮切视频、可拖拽进度条、清屏、铺满/适应、底部上滑分类/标签/备注抽屉与图文轮播 + BGM；真机实测连续多条私密视频 206 流式秒开。
- **2026-12-05 | Antigravity**：优化上下刷窗口为**刚好贴合 9:16 视频的紧凑竖屏小窗**（`feat/compact-feed-window`）并更新桌面正式版。Rust 端新增 `set_window_mode` 命令与窗口状态管理：进入上下刷时自动解除最大化、降低最小尺寸限制并按当前屏幕 DPI 收紧为 `9:16` 紧凑竖屏尺寸居中显示（桌面端视频铺满窗口无左右多余留白，且支持记忆手动拖拽缩放后的紧凑尺寸），返回画廊或打开分类/导入弹窗时精确还原画廊原先的窗口尺寸、位置与最大化状态；顶部悬浮栏内嵌紧凑 `↑/↓` 切换按钮。真机在 `2560×1600 @ 1.5x` 屏实测：画廊 `1924×1277+161+152` → 上下刷 `646×1187+957+206`（逻辑内容区 `428×760`，精准 9:16 且视频正常流式播放）→ 返回画廊精确还原 `1924×1277+161+152`。
- **2026-12-05 | Antigravity**：升级画廊分类栏为**无收藏、严格单选、最多两级的父/子分类体系**（`feat/two-level-categories`）并更新桌面正式版。移除分类栏「仅看收藏」按钮，采用 `radiogroup`/`radio` 单选交互确保每层每次严格仅选中一项；前后端 `CategoryItem` 新增向后兼容的 `parent_id` 字段并在 Rust `save_categories` 与前端 CRUD 双向强校验最多两级；画廊选中任意一级分类后展开二级分类单选条（支持 `全部`、二级子分类、`未细分` 与 `+ 新建二级分类`），`CategoryModal` 升级为两级树形管理器（二级下默认优先展示所属一级分类内视频，且不可继续下钻三级），卡片角标与播放页自动合并展示为 `一级 / 二级`。真机实测通过并完好保留用户已有分类数据。
- **2026-12-06 | Antigravity**：拉取并验收 Gemini 网页端合并的 PR #1（`feat/category-ui-redesign` 暗曜玻璃分类工作台与霓虹微光分类栏），排查并修复 5 处 UI/交互 Bug，同步重新编译桌面 Release 正式版并推送至 `origin/main`：① 修复 `CategoryModal` 二级分类内联编辑/新建卡片在缩进宽度下 8 色点与按钮同行溢出折行问题（拆分色点行与按钮行并加颜色名提示）；② 修复 `GalleryView` 横滚分类轨道 `overflow-x-auto` 裁切霓虹外发光与 `:focus-visible` 焦点轮廓问题；③ 统一选中/未选中胶囊边框为 `ring-1` 消除点击切换时的 2px 抖动；④ 为加宽至 `w-56` 的卡片快捷归组菜单增加视口左右/上下防裁切自适应定位与层级提升；⑤ 为 `CategoryModal` 补全 `Esc`/遮罩关闭、选中项操作按钮键盘聚焦可见及内联新建框自动滚动入视区。
- **2026-12-06 | Antigravity**：新增**直接点视频大屏横屏自适应影院模式**，并**整体重构分类界面布局**，同步更新桌面 Release 正式版并推送至 `origin/main`：① Rust `set_window_mode` 扩展 `"theater"` 模式（接收真实 `video_width / video_height`），在未点「进入上下刷」直接点击视频时默认以大号横屏窗口打开并按视频真实宽高比自动贴合放大，配自动隐藏的桌面影院顶/底控制栏，且可一键互切「上下刷模式」（保持紧凑 9:16 竖屏小窗）；② 全面重构 `GalleryView.tsx` 为可收起的**极简左侧两级分类树侧边栏**（严格单选、无收藏、侧栏内直接内联新建/编辑/删分类，最多两级）+ **画廊内「批量归类」模式**（底部悬浮操作栏一键批量归入/移出分类）；③ 精简重做 `CategoryModal.tsx`（去套盒与多余堆叠栏，封面底部实时标注已归属分类）。真机实测通过（画廊 `1924×1277` → 直点视频 `2154×1256` 精准 16:9 → 切上下刷 `646×1187` → 返回画廊精确还原 `1924×1277`）。
- **2026-12-06 | Antigravity**：修复「常看」排序点击视频抽搐跳集 Bug，并倾力重设计左侧分类栏与分类工作台视觉体验，同步更新桌面 Release 正式版并推送至 `origin/main`：① 在 `App.tsx` 进入播放时快照锁定 `playbackQueueIds`（实时映射最新视频元数据但不改变本次播放顺序）并给 `FeedView` 的 `onRecordView` 增加 500ms 防抖，彻底消除 `view_count+1` 实时重排导致的死循环跳集抽搐；② 为 `GalleryView` 与 `CategoryModal` 左侧栏全新打造**顶部双格 Bento 触感概览卡（全部作品 / 未分类） + 暗曜玻璃一级集合卡片（彩色半透明圆角图标块、大点击热区、常驻计数胶囊） + 36px 圆润二级子胶囊 + 底部「未细分 / + 子分类」双芯片 + `···` 悬浮操作菜单（杜绝误删）**与极细隐藏式滚动条；真机在「常看」排序下实测稳定播放无抽搐。
- **2026-12-06 | Antigravity**：新增**视频 90° 旋转（含影院窗口比例自适应与单条记忆）**以及**长按键盘 `→`（Right）键临时 2.0x 倍速播放**功能，同步更新桌面 Release 正式版并推送至 `origin/main`：① 前后端 `VideoItem` 新增向后兼容的可选 `rotation` 字段（`0/90/180/270`），`FeedView.tsx` 在大屏影院底栏、紧凑上下刷顶栏及「更多」抽屉提供旋转按钮并支持快捷键 `R`（顺时针 90°）/ `Shift+R`（逆时针 90°）；媒体层通过 `ResizeObserver` 在 90°/270° 时交换宽高容器贴满画布且所有悬浮控件始终保持正向，影院模式旋转时同步互换 `video_width/video_height` 自动贴合新窗口宽高比；② 键盘监听改为挂载单次稳定绑定 + `keyDepsRef`，支持**短按 `→` 正常快进 5s（图文切下一张）、按住 `→` ≥240ms 自动进入 2.0x 倍速并弹出 `2.0x 倍速播放中` 提示、松开立即恢复原倍速且不误触发快进**，忽略系统连发 `e.repeat` 并在失焦/切窗/切集/卸载时自动复位；真机实测 `0°(2154×1256) → 90°(763×1397) → 180° → 270° → 0°` 窗口自适应与模式切换全部正常。
- **2026-12-06 | Antigravity**：新增**完整安卓手机端客户端（`android/`，支持 Android 8.0–16 全架构通用）**并输出已签名的正式版 APK（`app/DouyinPrivateFeed-android.apk`，3.21 MB），同时新增**电脑 ↔ 手机一键 JSON 备份迁移**并同步重编桌面正式版、推送至 `origin/main`：① 前端全面适配手机端触摸与安全区（`viewport-fit=cover`、`--dpf-sat/--dpf-sab` 动态安全区、移动端两行零溢出顶栏 + 3 列抖音风画廊 + 暗曜两级分类侧滑抽屉 + 移动端双 Tab 分类管理弹窗 + 全屏手势上下刷/长按 2x/90° 旋转 + 返回键逐层退栈 + 跨平台 `tauriBridge.ts` 统一封装）；② 原生 Kotlin 壳实现 `AppStorage`（原子读写 `videos.json`/`categories.json` 两级校验、4 并发封面缓存、MediaStore 导出备份）、`LocalMediaProxy`（零落盘 `127.0.0.1` HTTP Range `206` 流式代理 + 持久化 `CookieManager` 透传 + `/covers` 缩略图服务）、`DouyinResolverManager`（文档起始注入静音后台解析器 + 25 分钟缓存预解析）与 `DouyinBrowserOverlay`（内置持久化抖音登录/私密页浏览器，拦截外部 App 唤起并支持桌面/手机 UA 切换与底部一键提取导入）；③ 在本地硬件加速 Android 16（API 36.1, WebView 134）模拟器与 JUnit 上全量实测通过（`LocalMediaProxyTest` 2/2 通过；冷启动、画廊、侧滑分类抽屉、分类弹窗、批量归类、内置抖音浏览器、全屏播放/旋转/更多抽屉、系统返回键、系统文件选择器导入备份、强杀冷重启持久化与导出备份至 `Download/DouyinPrivateFeed/` 全部 0 崩溃 0 JS 报错）。
- **2026-12-06 | Antigravity**：发布**安卓手机端 v1.1.0 体验升级（支持直接覆盖安装，保留登录态与作品库）**并同步修复**双端（安卓 + Windows）「部分视频打开误播 2 秒其他视频」Bug**，更新 `app/DouyinPrivateFeed-android.apk` 与 `app/douyin-private-feed.exe` 并推送至 `origin/main`：① **安卓横屏沉浸模式与左侧锁屏清屏**：`MainActivity.kt` 新增 `set_screen_orientation`（`SCREEN_ORIENTATION_SENSOR_LANDSCAPE` + 隐藏系统栏沉浸式全屏 + 左右挖孔安全区 `--dpf-sal/--dpf-sar` 同步）与 `haptic_tick` 震动反馈；竖屏顶栏及「更多」抽屉可一键切换横屏，横屏下**单击仅显隐控栏、双击才会暂停/播放**，左侧居中悬浮锁图标**点击即锁屏并清屏**（附短时渐隐内联提示并屏蔽误触，轻点画面/返回键仅唤醒锁图标，再点即解锁；未锁定时按返回键优雅退回竖屏）；② **手势快进/后退与长按三档变速**：在播放画布（竖/横屏未锁定态）**横向手指拖拽**实时显示 `+00:XX / -00:XX` 进度预览并松手精准跳转；**长按 320ms** 触发 `2.0x` 并伴随微震动，按住不放**往上拖切 `3.0x`、居中 `2.0x`、往下拖切 `1.5x`**（档位切换微震动反馈 + 顶部三档指示胶囊），松手恢复原速；③ **彻底修复误播 2 秒其他视频 Bug**：重构安卓 `resolver_init.js` 与 Windows `src-tauri/src/scripts.rs`，网络拦截严格白名单限定 `/aweme/detail`·`/aweme/post`·`/aweme/private`（剔除 `/related`·`/feed`·`/favorite`·`/search`），强制校验 `aweme_id === expectedId`、`isJunkMediaUrl()` 过滤抖音 2 秒引导/登录/占位静态视频及 `<8KB` 坏流，兜底 DOM `<video>` 扫描延后至 5s 后且仅限主播放容器 `.xgplayer` 内部，Kotlin `DouyinResolverManager` 切集前先 `stopLoading()` 并校验 ID，同时双端流式代理 `LocalMediaProxy.kt` / `media_proxy.rs` 拒绝 `text/html`·`application/json` 伪装响应并自动回退下一候选地址；④ `LocalMediaProxyTest` 扩展至 3/3 全通过，Android 16 模拟器实测竖屏→横屏 `2400×1080`→锁屏清屏→解锁→返回竖屏 0 崩溃 0 JS 报错。
- **2026-12-06 | Antigravity**：发布 **v1.1.1（`versionCode=3`）无遮挡纯净播放细节优化**并同步重编安卓签名 APK 与 Windows 桌面正式版、推送至 `origin/main`：① 移除长按加速时的悬浮倍速提示胶囊（保留原生微震动反馈），长按 `2.0x / 3.0x / 1.5x` 变速时画面零遮挡；② 横屏左侧锁图标点击后**立即直接清屏**（同步隐去顶/底控栏与锁图标本身，移除红色背景圆与「已锁屏」提示条），锁定态轻点画面或按返回键仅唤醒无背景色的纯白透明锁图标（带轻微投影保障亮/暗画面可读），再点即解锁恢复控栏；Android 16 模拟器实测截屏验证通过，0 崩溃 0 JS 报错。
- **2026-12-10 | Antigravity**：发布**安卓手机端 v1.2.0（`versionCode=4`）四层零落盘启动预热与上下刷秒开引擎**并同步强制落盘部署 `app/DouyinPrivateFeed-android.apk`（3.23 MB）与 `app/douyin-private-feed.exe`、推送至 `origin/main`：① **`LocalMediaProxy.kt` 有界纯内存 LRU 首段缓冲池**：按 JVM 最大堆自适应预留 `16~36 MB` 纯 RAM 预算（绝不写视频到本地硬盘），支持稳定 key（`v_{awemeId}`）复用、3 并发首段 `1.5 MB` 预取与尾部 `256 KB` `moov` 兜底、OkHttp `ConnectionPool(8, 2m)` 长连接复用及命中节点粘滞；播放发起 `Range` 请求时毫秒级吐出内存首段并在同一 HTTP 连接上精准无缝拼接上游续传 Range 流；② **`resolver_init.js` 私密列表批量收割**：访问个人主页私密列表时，严格按每条自身 `aweme_id` 与垃圾链接过滤规则，从 `/aweme/v1/web/aweme/private`（及 `post`）一次性批量提取 `15~30+` 条作品直链上报原生 `onBatchResolved`，保持「防误播 2 秒其他视频」校验不变；③ **`DouyinResolverManager.kt` 子资源拦截与可抢占优先队列**：拦截隐藏解析 WebView 中的音视频/图片/字体子资源提速并省流；支持前景点击/切集立即抢占后台预热锁、登录态检测（未登录跳过不白等）及 `onTrimMemory` 内存自适应释放；④ **`FeedView.tsx` + `tauriBridge.ts` + `App.tsx`**：前端新增 20 分钟同步直链内存缓存、`[+1, +2, +3, -1]` 滑动窗口批量预取、延迟 180ms 防闪烁 loading 浮标，常驻挂载播放画布并以稳定 `key` 实现双槽位 `<video>`（当前槽 + 下一条静默预解码槽，切换直接复用 DOM 解码实例零重建）；安卓冷启动展示可随时跳过的暗曜玻璃预热遮罩（最长等待 10 秒，未登录自动跳过），进入画廊后保留右下角轻量预热状态/手动刷新胶囊，且在切换分类/排序或关闭内置登录浏览器后自动静默预热前排；⑤ `LocalMediaProxyTest` 扩充至 6/6 全通过（覆盖 RAM 命中 0 回源、开区间首段内存 + 上游尾流精确拼接、LRU 超限淘汰），Android 16 模拟器验证 `ramBudget=32MB` 初始化、上下刷双槽切集与横竖屏切换 0 崩溃 0 JS 报错。
- **2026-12-10 | Antigravity**：发布 **v1.2.1（`versionCode=5`）播放界面精简优化**并同步强制落盘部署 `app/DouyinPrivateFeed-android.apk` 与 `app/douyin-private-feed.exe`、推送至 `origin/main`：① 长按加速（`1.5x / 2.0x / 3.0x`）时在屏幕左上角显示无背景色纯白投影文字倍速（自动避让顶部返回栏与挖孔安全区），松手立即消失；② 竖屏短视频界面右侧悬浮栏由 7 个精简为 **分类 / 标签 / 更多** 3 个图标，「单条循环 / 自动连播」「顺序播放 / 随机播放」「铺满画面 / 适应画面」收纳至「更多」抽屉顶部三格快捷切换行（竖屏双击红心仍保留）；Android 16 模拟器截屏验证通过，0 崩溃 0 JS 报错。
- **2026-12-10 | Antigravity**：修复 **v1.2.2（`versionCode=6`）上下刷切换视频后封面图常驻遮挡画面 Bug**（同步重编并强制落盘 `app/DouyinPrivateFeed-android.apk` 与 `app/douyin-private-feed.exe`，推送至 `origin/main`）：根因为 v1.2.0 改为常驻双槽 `<video>` 时将 `dpf-slide-from-bottom` / `dpf-slide-from-top`（`animation-fill-mode: both`，末帧 `opacity: 1`）直接挂在 `z-[2]` 封面 `<img>` 上，CSS 动画层永久覆盖 `opacity-0`；现改为视频首帧就绪（`videoReady && media.media_type === "video" && media.aweme_id === currentVideo.aweme_id`）后直接卸载封面 `<img>`，同步将切集动画改为 `backwards`，去掉激活 `<video>` 的淡入延迟，并在 `onPlay` / `onPlaying` / `onTimeUpdate` 补齐 `videoReady` 兜底置位。
- **2026-12-10 | Antigravity**：发布 **v1.2.3（`versionCode=7`）双端品牌外观低调重塑为「简记」**（暖白/柔蓝极简笔记本原创图标），同步强制落盘部署 `app/DouyinPrivateFeed-android.apk`、`app/douyin-private-feed.exe`、`app/icon.ico` 并更新桌面快捷方式 `D:\平时\简记.lnk`、推送至 `origin/main`：保持 Android `applicationId`（`com.xyuurbuu.douyinprivatefeed`）与 Windows `identifier`（`com.xyuurbuu.douyin-private-feed`）不变以确保覆盖升级零丢数据；新增 Android Adaptive Icon（`mipmap-anydpi-v26/ic_launcher*.xml` + `drawable-nodpi/ic_launcher_{background,foreground}.png`）与全密度 mipmap、重绘 Tauri 全套 PNG 及多尺寸 `icon.ico`（16–256px）；更新 `strings.xml`、退出 Toast、`tauri.conf.json`、`index.html` 与 `GalleryView.tsx` 顶栏徽标及标题为「简记」。
- **2026-12-16 | Antigravity**：为 **Windows 桌面版新增启动密码门禁**（安卓手机端不受影响），同步重编并强制落盘 `app/douyin-private-feed.exe`、推送至 `origin/main`：① Rust 后端新增 `DesktopLockState`、`verify_desktop_password` 与 `exit_desktop_app` 命令，内置最多允许输错 2 次的状态机（第 1、2 次输错提示剩余机会，第 3 次仍错永久锁定本次会话并自动退出），并在 `load_videos`、`load_categories` 与 `set_window_mode` 拦截未解锁状态，杜绝解锁前泄露任何数据；② `tauri.conf.json` 主窗口默认以紧凑居中不可拉伸的 `420×310`「简记」密码框启动，新增 `DesktopPasscodeGate.tsx`（含明暗文切换、错误抖动与剩余次数提示、回车提交、`Esc`/退出关闭），校验通过后平滑解锁并展开为 `1280×820` 可缩放画廊主窗口；③ 新增 3 项 Rust 单元测试全部通过，实测高分屏下启动即弹出紧凑 `420×310` 逻辑尺寸、标题为「简记」的解锁窗口。
- **2026-12-28 | Gemini**：完整补齐**双端（Windows + Android）删除本地库视频功能**（画廊单条菜单、画廊批量操作条红色「删除所选」、播放页「更多」抽屉 3 处入口，共用暗色二次确认弹窗 `ConfirmDialog.tsx`，同步级联清理 `videos.json`、一/二级 `categories.json`、物理封面 `covers/{aweme_id}.jpg`、前端 `resolvedMediaCache` 及双端内存代理/解析器缓存，并新增 `app_state.json` `initialized` 状态杜绝删空库后示例视频复活），并一次性修复全面巡检缺陷 **D1–D12**：P0 含全量 Rust 敏感命令密码门控校验（D1）、前端写操作统一派生自同步更新的 Ref 避免并发覆盖（D2）、批量模式切换视图自动裁剪不可见已选项（D3）、双端原子写入 `fd.sync()`/`sync_all()` 且移除 Android 提前 `delete()` 丢库窗口（D4）；P1 含 `userPausedRef` 防止暂停后拖进度条自动续播（D5）、移动端卡片与分类按钮默认半透明常显（D6）、删除分类统一二次确认（D7）、Android 内置抖音浏览器切后台自动暂停音视频（D8）、Android 内存代理续传失败/偏移异常立刻驱逐失效首段缓存（D9）、Windows 后台预解析前景抢占取消/强制刷新清旧缓存/Cookie 域名对齐（D10）、安卓横屏跳弹窗或内置浏览器前自动恢复竖屏（D11）；P2 含暂停态长按禁显 2.0x、批量模式自动抬高 Toast、移动端抽屉蓝底「简记」图标统一、备份覆盖分类重置失效选中态、Mulberry32 Fisher-Yates 均匀洗牌、Android 预热胶囊文案优化及 Kotlin `tail != null` 冗余判空警告清理。前端 `npm run build`（`tsc && vite build`）已验证通过；Rust/Android 原生构建请在本地终端执行 `cargo test` 与 `gradlew :app:testDebugUnitTest` 复验后出包。
- 2026-12-28 v1.3.0: rebuilt APK/EXE with video deletion and D1-D12 fixes.
- 2026-12-29 Windows: added Heybox (小黑盒) private video sync/resolver/HLS proxy under unified Plan 1 gallery & Bilibili-style always-visible progress bar emblem with smooth scrubbing.
- 2026-12-29 Windows fix: fixed WebView2 STA UI deadlock in `get_account_status` (made async with spawn_blocking + timeout), excluded login/QR/auth endpoints from Heybox sync hook, and pointed Heybox login to community page.
- 2026-12-29 Android v1.4.0: added full Android Heybox (小黑盒) sync/resolver/zero-disk HLS proxy parity & human-centered mobile UX overhaul (44px raised scrub bar with thumb-clear tooltip and slide-up 0.5x/0.25x fine scrubbing, live-preview horizontal stage seek with cancel zone, velocity flick video switching, long-press speed hysteresis, swipe-to-dismiss drawer/sheets, mobile dual-account menu); verified 8/8 Android JUnit + 6/6 Rust tests & deployed v1.4.0 APK/EXE.
- 2026-12-29 Compact/Spacious dual-cover & remove likes: added 紧凑 (16:9 horizontal/origin_cover) vs 宽松 (3:4 vertical crop cover) switcher on 「简记」 header, dual-cover extraction & caching (`covers/{id}_wide.jpg` from Douyin `origin_cover`, auto-upgraded on playback & re-sync), and completely removed like/heart UI & double-tap heart burst.
