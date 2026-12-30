# Echo PC（全新一期重写）

基于 **Tauri 2 + Vue 3 + TypeScript + Vite** 打造的原创跨平台桌面音乐播放器（Windows 优先，同时支持浏览器网页预览运行与降级提示）。

## 界面布局与一期功能

- **顶栏全局搜索（无独立搜索页）**：搜索下拉面板内置平台切换（七平台：酷狗 / 酷我 / 网易云 / 哔哩哔哩 / 咪咕 / QQ音乐 / 喜马拉雅 + YouTube）、歌曲/歌单(专辑)切换、搜索历史（最多 15 条，支持单项删除与清空）、分页加载与中文错误重试。
- **左侧可收起导航栏**：
  - 上方主导航：`首页`、`我的音乐`
  - 中部可折叠歌单区：列出「我喜欢的音乐」与本地自建歌单 + `+ 新建`
  - 底部固定顺序：`账号卡` → `一起听` → `听歌统计` → `设置` → `收起侧栏`
- **底部播放栏与沉浸播放页**：
  - 顶部集成 **情绪进度条与高潮标记（占位预览）**，支持悬停预览时间与情绪标签、点击高潮区间快速跳转。
  - 完整播放控制、播放队列侧滑抽屉、全屏沉浸播放页与 **逐字歌词（QQ QRC 优先）** / 喜马拉雅字幕文稿。
  - 歌单、最近播放与播放队列均内置 **定位当前播放圆形按钮**。
- **喜马拉雅专项能力**：专辑详情页支持「继续收听」断点续播、正/倒序切换、跳集定位与字幕查看；严格禁止喜马拉雅节目下载与音频缓存并给出明确中文提示。
- **设置页分区**：
  - **第三方平台登录**：QQ音乐 / 酷狗 / 网易云 / 哔哩哔哩 / 喜马拉雅五平台扫码登录（状态轮询与过期刷新）及 Cookie 导入兜底。
  - **自定义音源**：粘贴脚本、单链接导入、批量导入链接、一键探活（超时自动关闭 / 可用自动开启）、动态目录恢复默认音源、多选删除、启用开关、脚本详情查看与 GD 音乐台兜底源说明。
  - **外观与主题**：跟随系统 / 浅色 / 深色、6 套移动端同源平台主题预设（QQ绿 / 网易云红 / 酷狗蓝 / B站粉 / 深邃黑 / 紫藤）、**封面取色（仅作强调色，不改变背景底色）**。
- **一起听（云房间 WebSocket 同步）**：支持创建 / 加入 / 离开云端房间、复制与粘贴识别邀请信息、成员列表、同步日志与异常提示。
- **听歌统计**：汇总累计播放次数、收听时长、平台分布柱状图、星期 / 24 小时节律与常听歌手排行，清空详细记录采用三步确认防误触。

## 开发与构建命令

```bash
npm install
npm run dev      # 启动 Vite 网页预览
npm run build    # TypeScript 类型检查 (vue-tsc --noEmit) + Vite 构建
npm run test     # 运行 Vitest 单测
npm run tauri    # 启动 Tauri 2 桌面端
```

## 分层契约说明

UI 层（`index.html`、`src/main.ts`、`src/App.vue`、`src/styles.css`、`src/ui/**`）严格仅从 `src/core/index.ts` 按 `BRIEF.md` 契约导入类型与能力，不直接耦合底层实现；所有异步失败与环境受限状态均展示真实中文错误信息，不伪造成功状态。

## 移动端对照参考清单（只读）

### Android (`~/workspace/echo-android-105`)
- `app/src/main/java/moe/ouom/neriplayer/ui/theme/PlatformTheme.kt`（6 套平台主题色令牌）
- `app/src/main/java/moe/ouom/neriplayer/ui/component/mood/MoodPalette.kt`（17 种音乐情绪色盘）
- `app/src/main/java/moe/ouom/neriplayer/ui/screen/tab/explore/ExploreScreen.kt`（搜索平台与历史逻辑）
- `app/src/main/java/moe/ouom/neriplayer/ui/screen/tab/settings/sources/SettingsCustomSourcesSection.kt`（自定义音源导入、探活、恢复默认、多选删除）
- `app/src/main/java/moe/ouom/neriplayer/ui/screen/tab/settings/auth/XimalayaAccountCard.kt`（喜马拉雅账号与扫码文案）
- `app/src/main/java/moe/ouom/neriplayer/ui/screen/tab/ximalaya/XimalayaAlbumDetailScreen.kt`（喜马拉雅专辑续播、正倒序、跳集）
- `app/src/main/java/moe/ouom/neriplayer/ui/component/playback/ListenTogetherPanel.kt` 与 `ui/screen/tab/settings/listentogether/SettingsListenTogetherSection.kt`（一起听面板与配置）
- `app/src/main/java/moe/ouom/neriplayer/ui/screen/history/stats/PlaybackStatsScreen.kt`（播放统计与三步清空确认）
- `modules/common/src/main/res/values-zh/strings_{home,library,playlist,search,playback,lyrics,mood,auth,downloads,listen_together,settings_appearance}.xml`（统一中文文案）

### iOS (`~/workspace/echo-ios-105`)
- `PARITY.md`（页面规格、进度条与范围说明）
- `Echo/Views/DiscoverView.swift`（首页分时问候、快捷卡片与推荐区块）
- `Echo/Views/MineView.swift`（我的音乐个人卡、四宫格与分类筛选）
- `Echo/Views/PlaylistDetailView.swift`（歌单详情、搜索、多选与重命名）
- `Echo/Views/XimalayaAlbumView.swift`（喜马拉雅专辑「继续收听/播放全部」、跳集与续播提示）
- `Echo/Views/FullPlayerView.swift` 与 `Echo/Views/LyricsView.swift`（沉浸播放页与逐字歌词交互）
- `Echo/Views/Components/PlayingSongLocator.swift`（定位当前播放圆形悬浮按钮）
- `Echo/Views/Components/MoodProgressRendering.swift`（情绪进度条与高潮区间模型）
- `Echo/Views/AudioSourcesView.swift`（自定义音源管理界面与探活文案）
- `Echo/Views/PlatformAccountsView.swift` 与 `Echo/Views/PlatformQrLoginView.swift`（第三方账号管理与扫码轮询状态）
- `Echo/Views/ListenTogetherView.swift`（一起听房间视图）
- `Echo/Views/PlayStatsView.swift`（听歌统计视图与三步确认清空）
- `Echo/Views/SettingsView.swift`（设置页分组与关键词搜索）
- `Echo/Player/ThemeManager.swift` 与 `Echo/Core/CoverColorExtractor.swift`（平台主题令牌与封面取色算法）
