# radio_player — YouTube 音频点唱机桌面版（柴音音版）

将浏览器油猴脚本「YouTube 音频点唱机」升级为脱离浏览器、常驻桌面的轻量 Windows 软件：**平时是一只戴着耳机随音乐律动的可爱矢量 Q 版小柴犬「柴音音」，点开即可使用与原版 1:1 一致的 300px 播放坞、搜索/队列/收藏/章节/作者作品与 10 套材质级皮肤。**

## 核心特性

- **矢量 Q 版可换肤桌宠「柴音音」**：支持待机打盹、沉浸听歌律动、暂停休息、加载缓冲、右缘贴边探头、悬停微胶囊 6 种状态；锁定经典赤柴毛色，耳机外壳/耳垫、围巾、音符与进度环随 10 套皮肤自动联动。
- **双保险音频引擎**：主路径通过 `yt-dlp` 抽取纯音频流（本地 `127.0.0.1` 代理转发 `Range` + CORS，无广告且支持 `AnalyserNode` 实时频谱律动），未安装或解析失败自动无感降级至本地 `127.0.0.1` 承载的隐藏 YouTube IFrame。
- **原版功能 1:1 复刻**：300px 播放坞、4 个互斥浮层（搜索 / 播放队列 / 收藏 / 5×2 外观色盘）、`ytInitialData` 解析 + API Key 兜底、防抖模糊联想、24px 紧凑分段排序条、滚动分页、章节、作者作品、断点续播防串键与存量时长批量补齐。
- **桌面原生体验**：系统托盘原生菜单常驻、全局热键（`Alt+M` 唤起搜索 / `Alt+P` 显隐桌宠）、面板局部快捷键（`Space` / `←` / `→` / `Ctrl+→`）、Windows SMTC 系统媒体键、失焦自动收起、开机自启与原子 JSON 本地持久化备份。

## 快速使用（Windows 10/11）

直接双击运行 **`dist-windows/radio_player-v0.1.0-win-x64.exe`**（便携单文件，约 5.7 MB），或运行 **`dist-windows/radio_player-v0.1.0-win-x64-setup.exe`** 安装（NSIS，约 1.8 MB；`dist-windows/` 已加入 `.gitignore`，不入 Git）：
- 自动读取 Windows 系统代理，也可在搜索面板设置抽屉切换自定义代理 / 直连并测速；
- 默认开箱即用（自动降级 IFrame），点击设置抽屉「下载/更新」或托盘菜单「更新音频引擎」即可一键获取 `yt-dlp.exe` 启用纯音频流模式。

## 技术架构

| 层级 | 选型 |
| :--- | :--- |
| 桌面框架 | **Rust + Tauri v2**（三窗口协同：`pet` / `panel` / `hud`，复用系统 WebView2） |
| 后端能力 | `reqwest`（自动系统代理 / 自定义代理）、`yt-dlp` 管理、本地 `127.0.0.1` 流代理与 IFrame 兜底服务、原子 JSON 存储、Windows SMTC / 热键 / 托盘 |
| 前端与桌宠 | Vite + TypeScript + 71 变量 10 套皮肤 CSS 体系 + 96×96 分层矢量 SVG 赤柴桌宠 |

## 开发与构建（推荐云端 GitHub Actions）

本项目默认采用 **GitHub Actions 云端自动构建**（参考 `android_mp3player` 流程，本机无需常驻安装 Rust / MSVC / LLVM，节省约 10GB 磁盘空间）：

- **自动触发**：推送 `main` 分支且改动涉及 `src/`、`src-tauri/` 或前端配置时，自动在 `windows-latest` 构建并产出 `radio_player-v<version>-win-x64.exe` 与 NSIS 安装包 `*-setup.exe`（在 Actions 页面 Artifact 下载，保留 30 天）；
- **手动触发**：在 GitHub 仓库 → Actions → `Build Windows EXE` 点击 `Run workflow`（可选勾选 `create_release` 直接发布 Release）；
- **打标签发版**：推送 `v*` tag 自动创建 GitHub Release 并附带安装包。

```bash
# 本地仅需轻量前端环境（WSL2 Node v24.22.1）
npm install
npm run typecheck && npm run build
```

## 当前状态与文档

- **仓库与云端构建**：[lijiqun/radio_player](https://github.com/lijiqun/radio_player)（Actions 自动产出 `radio-player-windows`）
- 本地文档位于 `docs/`（已忽略不入库）：
  - `docs/方案与说明/01-桌面版架构与使用说明.md`
  - `docs/计划与复盘/设计稿评审与详细开发计划.md`
  - `docs/计划与复盘/需求重点与开发计划.md`

## 开发规范

详见 [AGENTS.md](./AGENTS.md)。
