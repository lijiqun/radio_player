# radio_player 项目规范

> 本文件为 `radio_player` 仓库的唯一规范正文真相源；`CLAUDE.md` 仅通过 `@AGENTS.md` 引用本文件。

## 一、项目定位

- **项目名称**：**柴音音**（仓库名 `radio_player`，多源桌面音频点唱机：YouTube / 哔哩哔哩）
- **源参考脚本**：`<WS_ROOT>/02personal/userscript_dev/YouTube音频点唱机/YouTube音频点唱机.user.js`（v1.2.75，研究与版本记录见同目录 `研究与实现记录.md`）
- **目标平台**：优先 **Windows 10/11**（复用系统自带 WebView2）
- **技术架构**：**Rust + Tauri v2** + 前端 WebView（离屏双源官方网页引擎 `youtube.com` / `bilibili.com`）
- **核心形态**：矢量 Q 版可换肤桌宠（SVG 分层动画，支持 6 态切换与音频律动）+ 300px 播放坞 + 4 个互斥弹窗

## 二、开发与协作边界

- 遵循 `<WS_ROOT>/03config/local_knowledge/common/本机WSL2工具链与协作红线.md`：
  - 全局默认 Node 保持 **`v24.22.1`**，禁止修改全局 Node 默认版本；
  - 开发服务与打包验证由用户自行启停或按需触发，改动后仅执行静态校验、类型检查与编译校验。
- 开发语言与提交：
  - 面向用户的说明、方案与回复使用中文；代码、标识符与 Conventional Commit 消息保持简洁规范。

## 三、功能与视觉红线

- **1:1 功能保真**：完整保留原版油猴脚本全部功能（`ytInitialData` 搜索 + API Key 兜底 + 模糊联想 + 分页 + 排序、直接粘贴视频 ID/链接、播放坞全控制与章节、作者作品、队列与三态播放模式、收藏与存量时长批量补齐、断点续播、空态保护）。
- **防回归重点**：换曲保存进度必须按旧曲 ID 记录防串键；排序保留原始序基准；行状态（正在播放 / 已在队列）及时刷新；外点失焦收起面板且不影响桌宠常驻。
- **10 套皮肤与桌宠联动**：完整复刻 71 个 CSS 变量与 5×2（22px 精密色珠）外观弹窗（含悬停实时预览与退出自动还原）；桌宠 SVG 的耳机、配饰与音符区域必须绑定皮肤 CSS 变量随换肤自动变色。

## 四、目录与文档约定

- 本地文档统一归档在 `docs/` 对应中文子目录（`docs/` 已加入 `.gitignore`，不提交进 Git）：
  - `docs/设计预览/`：设计稿提示词、生成的设计图与视觉原型
  - `docs/计划与复盘/`：需求重点、开发计划、测试清单与迭代复盘
  - `docs/方案与说明/`：架构设计、技术方案、阶段总结与功能说明
  - `docs/参考文档/`：调研记录、接口资料与排障笔记
- 跨项目路径引用一律使用 `<WS_ROOT>` 占位符，禁止写死本机盘符或绝对根路径。

## 五、Git 规范

- 默认主分支为 **`main`**，根配置含 `.gitattributes`（`* text=auto`）。
- 仓库已在 `<WS_ROOT>/03config/local_knowledge/Git推送策略/个人项目.md` 登记为 **`auto-push`**（推送分支：`main`）：每次需求改动提交后直接推送 GitHub 触发 Windows CI 构建，构建完成并下载最新产物至 `dist-windows/` 后再通知用户测试和使用。
- 大体积外部二进制（如 `yt-dlp.exe`）、本地数据库及密钥/代理隐私配置严禁提交进 Git。

## 六、版本号递增规范（强制执行）

遵循 `<WS_ROOT>/03config/local_knowledge/personal/软件版本号递增与发版规范.md`：每次修改代码并重新构建安装包时，**必须同步递增**以下三处版本号（严禁复用旧版本号）：
- `package.json`（`version`）
- `src-tauri/tauri.conf.json`（`version`）
- `src-tauri/Cargo.toml`（`version`）

递增规则（SemVer `MAJOR.MINOR.PATCH`）：
- **MAJOR**：架构重构、不兼容的数据/配置结构变更或大改版。
- **MINOR**：新增独立功能模块、核心引擎/交互能力新增或多项核心体验升级。
- **PATCH**：Bug 修复、UI 细节/裁剪微调、文案或性能优化。

发版提交消息末尾标注 `(vX.Y.Z)`，产物由 CI 动态命名为 `radio_player-v<version>-win-x64.exe` 与 `radio_player-v<version>-win-x64-setup.exe`。
