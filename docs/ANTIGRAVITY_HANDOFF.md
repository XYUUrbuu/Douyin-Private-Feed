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
| `get_data_paths` | 无 | `{ data_dir, videos_file, covers_dir, webview_profile_dir }` | 获取本地数据与持久化 Cookie 目录路径 |
| `open_douyin_login_window` | 无 | `()` | 打开带持久化 `data_directory` 的抖音官网登录窗口 |
| `open_video_window` | `aweme_id: String, title: String` | `()` | 使用同一持久化登录态打开单条私密视频播放窗口 |

---

## 5. 开发里程碑（Milestones）与轮流分工建议

### M0：项目初始化与双视图骨架（✅ 已由 Gemini 完成）
- 搭建 Tauri v2 + React + TS + Tailwind v3 工程。
- 完成深色多列网格画廊 UI、上下刷视图框架、手动链接导入弹窗、本地 JSON 持久化命令、带持久化 `data_directory` 的抖音登录/播放窗口命令。

### M1：Windows 本地跑通 + 私密作品实测（👉 推荐下一步由 **反重力** 完成）
- 在本地 Windows 运行 `npm install` 与 `npm run tauri dev`，修复任何环境或依赖细节（如补充默认图标或 Rust 编译警告）。
- 点击「登录抖音」按钮扫码登录，验证关闭重开 App 后登录态是否持久化保留。
- 输入 1 条用户真实的私密作品链接/ID，验证 `open_video_window` 能正常播放且无黑屏/无解码问题。

### M2：200+ 私密作品半自动同步与本地封面缓存（Gemini / 反重力协作）
- 在抖音登录窗口内（当用户打开“我的 -> 私密”页并滚到底部后），提供一键提取脚本：抓取当前页面 DOM 中的 `aweme_id`、标题和封面图 URL，通过 IPC 回传合并去重写入 `videos.json`。
- 在 Rust 端新增 `download_cover(aweme_id, cover_url)` 命令（可用 `reqwest`），将封面图下载到 `covers/{aweme_id}.jpg`，前端用 Tauri `convertFileSrc` 直接加载本地封面，彻底杜绝封面失效变灰。

### M3：沉浸式上下刷内嵌播放 + 页面净化（核心体验升级）
- 将 `FeedView` 中央区域对接 Tauri v2 子 WebView（或精准跟随主窗口坐标的无边框子窗口），实现真正“在同一个界面里滚轮上下刷私密视频”。
- 通过 `initialization_script` 向抖音播放页注入净化 CSS/JS：隐藏导航栏、侧边栏、登录弹窗和右侧推荐，自动静音/有声播放适配、监听播放结束实现“单条循环”或“自动连播下一条”。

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
