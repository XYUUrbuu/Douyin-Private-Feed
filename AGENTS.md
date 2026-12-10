---
description: Douyin Private Feed 仓库协作与自动推送 GitHub 规则
---

# Repository Rules

## 自动提交并推送到 GitHub `main`
- 在 `d:\Player` 中每次完成并验证过代码、配置或文档修改后，**无需等待用户再次提醒**，直接完成提交并推送到 `origin/main`：
  1. 确认本次相关构建或测试已通过（不要把未验证或已知损坏的改动直接推送到 `main`）。
  2. 执行 `git status -s`，严格核对待提交文件列表，**绝不提交**任何敏感文件、个人数据或本地产物：
     - 签名与本地配置：`android/*.jks`、`android/*.keystore`、`android/signing.properties`、`android/local.properties`
     - 个人作品库与封面：`videos.json`、`categories.json`、`data/`、`covers/`、`*.sqlite`、`*.db`
     - 本地打包输出：`/app/`、`dist/`、`src-tauri/target/`、`android/app/build/`
  3. 有实质功能或修复变更时，在 `docs/ANTIGRAVITY_HANDOFF.md` 末尾追加一行简短交接记录。
  4. 使用清晰的 commit message 提交，并执行 `git push origin main`。
  5. 若工作区无改动、推送失败或存在冲突/需强推等风险，停止并如实向用户汇报，不执行 `git push --force`。
- 若任务本身是纯问答、纯调研，或仅修改被 `.gitignore` 忽略的本地运行文件，则无需创建空提交。

## 本地产物与隐私约束
- 复制编译生成的 `DouyinPrivateFeed-android.apk` / `douyin-private-feed.exe` 到 `d:\Player\app\` 时，使用临时文件 + 强制物理落盘（`Flush(true)`）后原子替换，并校验 SHA-256，防止异常重启导致全零损坏文件。
- 严禁对用户真实个人抖音作品库页面截屏或暴露真实作品数据；模拟器与界面测试仅使用合成示例数据。
