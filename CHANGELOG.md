# Changelog

All notable changes to **柴音音 (`radio_player`)** are documented in this file.

## [0.6.0] - 2026-12-22

### Added
- 支持哔哩哔哩 **分P（`pages`）** 与 **视频合集（`ugc_season`）** 选集：播放坞显示当前集指示条与可折叠「选集」抽屉，展开自动定位居中当前集，点击即可切换任意集。
- 支持合集跨重启/跨曲目断点位置记忆（`collectionProgress`）：按入口 `videoId` 与合集 `season:<id>` 记录上次播放的集数、标题与秒数，重启或切回时直接定位续播。
- 支持直接粘贴带 `?p=N` 参数的 B站链接跳转指定分P；HUD 悬浮胶囊同步显示当前集名；`Ctrl+Alt+N` 与下一曲优先步进合集下一集。
- B站详情接口增加 `buvid3` Cookie 与 `Accept` 请求头并在遇风控（HTTP 412 / code `-352`、`-412`）时自动刷新重试一次。
- 托盘/面板退出（`exit_app_cleanly`）前通过 `try_lock` 原子落盘当前播放位置。

### Fixed
- 将 YouTube / 哔哩哔哩登录窗口从后台播放窗口 `yt_web` 解耦为独立按需创建的 `auth_web` 窗口，关闭登录页不再中断后台音频播放，且不再注入精简样式隐藏顶部登录入口。

## [0.5.0] - 2026-12-22

### Added
- 品牌正式更名为 **柴音音**。
- 新增哔哩哔哩音源支持：搜索栏 `YouTube | B站` 分段切换、直链自动识别、纯 Rust MD5 + WBI 签名与 `buvid3` 会话、联想补全、详情补全、UP主作品检索与 B站登录。
- 自定义托盘右键菜单顶部增加品牌与动态版本号显示。

### Fixed
- 结合 `v0.4.1` YouTube `document-start` 双层去广告机制与离屏网页引擎优化。
