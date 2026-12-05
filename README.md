# Douyin Private Feed（抖音私密作品桌面播放器）

一款基于 **Windows + Tauri v2 + React + TypeScript + Tailwind CSS** 的个人桌面短视频播放器，专为管理与浏览你自己的 **200+ 条抖音私密作品**而设计。

- **零视频本地占用**：本地仅保存轻量级视频索引（`videos.json`）与封面缩略图缓存（约 15–30 MB），视频本体通过 Tauri 内置 Edge WebView2 的持久化登录态在线流式播放。
- **双视图体验**：
  - **深色多列网格画廊**：复刻抖音网页版深色画廊（3:4 竖版卡片、角标、搜索、标签筛选、排序）。
  - **沉浸式上下刷模式**：支持滚轮与键盘（`↑/↓`、`W/S`、`Space`、`Esc`）切换，支持乱序、单条循环与快捷打标签。

## 给协作 AI（反重力 / Gemini）的必读文档

请先阅读 **[`docs/ANTIGRAVITY_HANDOFF.md`](docs/ANTIGRAVITY_HANDOFF.md)**，里面包含完整的项目目的、架构设计、里程碑拆分（M0–M4）以及轮流协作规范。

## 本地运行（Windows）

### 前置环境
1. **Node.js**（推荐 v20 / v22 LTS）
2. **Rust**（通过 [rustup](https://rustup.rs/) 安装，带 MSVC 构建工具）
3. **Edge WebView2 Runtime**（Windows 11 默认自带）

### 启动命令
```bash
# 安装前端依赖
npm install

# 仅预览前端 UI（浏览器模式，自动加载示例数据）
npm run dev

# 启动完整 Tauri 桌面应用（Windows 原生窗口 + WebView2）
npm run tauri dev
```
