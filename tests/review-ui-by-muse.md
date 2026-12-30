# Echo PC UI 审查（Muse 代 Codex，2026-12-30）

范围：`src/App.vue`、`src/ui/**`、`src/styles.css`、`index.html`，对照规格与
`src/core/index.ts` 契约（只读 core，未改 core / src-tauri）。
行号为修复后当前行号；标注「已修复」的为本次已改 UI 文件并通过 `npm run build`。

## 规格对照结论

| 规格 | 结论 |
|---|---|
| 无独立搜索页、顶栏搜索下拉 | ✅ `App.vue:96` TopSearchBar 下拉，路由无 search |
| 侧栏 首页/我的音乐 + 可折叠歌单区 | ✅ `SidebarNav.vue:60-145` |
| 底部 账号→一起听→统计→设置→收起 | ✅ `SidebarNav.vue:148-220` 顺序正确 |
| 自定义音源在设置页 | ✅ `SettingsView.vue:361` sources 分区（导入/探活/恢复默认/多选删除齐全） |
| 底部播放栏 | ✅ `PlayerBar.vue`（进度/模式/上下首/音量/队列/歌词） |
| 扫码弹窗 | ✅ `QrLoginModal.vue` 五平台轮询 waiting/scanned/success/expired/error |
| 喜马拉雅下载隐藏 | ❌→已修复：原为禁用按钮展示，见 P1-03 |
| 定位当前播放按钮 | ✅ 歌单/最近播放 `LocatePlayingButton` + 队列内定位按钮 |

契约导入面干净：UI 全部从 `../../core`（index）导入，无直连 core 内部文件、
无 `fetch`/Tauri invoke 绕过。问题在语义误用，见下。

## P0 / P1（已修复）

### P0-01 一起听整套协议是自创的，与 core 契约不符 — 已修复
- 位置（修复前）：`src/ui/state/appStore.ts:753-949`、`src/ui/views/ListenTogetherView.vue:42-106`
- core 契约：`joinTogether({server, room, name, onEvent})`，`room=''` 创建、
  非空加入、`echo://listen-together/join?...` 邀请链接由 core 解析；
  同步由 core 挂 `player.room` 自动 publish；事件是 `{type:'state', state, roomId, role, joinSecret}` / `{type:'error'}` / `room_closed`。
- 原 UI 错误：①默认服务器 `wss://echo-together.example.com`（不存在）；
  ②「创建房间」自生成 6 位码再传入 = 加入不存在的房间，永远建不了房；
  ③`setTimeout 600ms` 无条件置 `connected=true` 假成功；
  ④`broadcastTogetherState` 用原始 `send()` 向服务器发自创 `{type:'play',track,positionSec}` 事件；
  ⑤`handleTogetherEvent` 等 `open/play/pause/seek/members` 事件，core 永不发，成员/角色/房间号永不更新；
  ⑥邀请解析正则不认 `echo://...roomId=&secret=`，复制邀请不带 secret/链接；
  ⑦「允许听众操作」开关无 core API 可调，纯假开关；「立即同步」按钮发自创事件。
- 修复：`appStore.ts:753` 起按契约重写（空 room 创建、邀请链接原样透传不大写化、
  server 留空用 core 默认、仅 `state` 事件置已连接、成员按 `state.members[].userUuid/nickname/role`
  映射、保存 `joinSecret`、`broadcastTogetherState` 改 no-op）；
  `ListenTogetherView.vue:42/72/99` 创建/解析/复制邀请对齐，删假开关与假同步按钮。

### P1-02 听歌统计双计 — 已修复
- 位置：`src/ui/state/appStore.ts:954`（修复前 watch 里 `recordPlay(prevTrack, sec)`）
- core `player` 已在开始播放时 `recordPlay(t,0)` 并用 `addListeningSeconds` 累计秒数；
  UI 切歌时再 `recordPlay(prev, maxPosition)` → `totalPlays`、`byPlatform`、`totalSeconds` 全双计，
  且秒数是最大播放位置而非实际收听时长。已删 UI 的 `recordPlay`，只保留本地详细事件。

### P1-03 喜马拉雅下载按钮应隐藏而非禁用展示 — 已修复
- 位置：`PlayerBar.vue:267`、`NowPlayingOverlay.vue:346`、`TopSearchBar.vue:471`、
  `LibraryView.vue:381`、`PlaylistView.vue:581`（含下载记录重试按钮）
- 原为 `:disabled` + 「禁止下载」文案，与规格「download hidden for ximalaya」不符。已改 `v-if` 隐藏。
  （`appStore.startDownloadTrack` 与 core `downloadTrack` 的拒绝保留作纵深防御。）

### P1-04 队列抽屉被沉浸播放页遮住 — 已修复
- 位置：`src/ui/components/QueueDrawer.vue:140`
- 抽屉 z-index 85 < NowPlayingOverlay 95，从播放页点队列按钮看不见抽屉。已改 110（弹窗 120 之下）。

### P1-05 队列移除当前曲/清空是假操作 — 已修复
- 位置：`src/ui/components/QueueDrawer.vue:16-40`
- 原直接改 `player.state.queue/index`：移除正在播放的歌后 index 指向下一首但声音还是被删的歌；
  清空后当前曲继续响、上下首失效却提示「已清空」。已改为移除当前切下一首/无则停止，
  清空走 `player.playTracks([])` 真停止。

### P1-06 扫码 success 无凭据也报登录成功；poll 瞬时错误直接判死 — 已修复
- 位置：`src/ui/components/QrLoginModal.vue:98,126`
- 原 `res.account` 缺失时仍 toast「登录成功」；core poll 把网络异常折叠成 `status:'error'`，
  原 UI 立即停轮询（重试计数是死代码）。已改为无 cookie 判未完成、保存失败显错、
  error 状态重试 5 次（且计数不再被 error 本身清零）。

### P1-07 「音源信息」重新竞速解析冒充当前音源 + 音质参数契约误用 — 已修复（部分）
- 位置：`src/ui/components/NowPlayingOverlay.vue:183-193`
- 原点击时再 `resolveTrack(track, settings.audioQuality)`，其中 `audioQuality` 是
  `standard/high/very-high/lossless`，core 期望 `128k/320k/flac`；且新解析结果未必是正在播的源。
  已改为优先读 `player.resolved`，无则按映射后的音质解析并称「可用音源」。
- 遗留见 P2-01：音质设置对实际播放仍不生效。

## P2（已修复的明确小 bug）

- P2-02 顶栏搜索改关键词后旧结果冒充新结果、加载更多重复行：
  `TopSearchBar.vue:67,83,228` 已加失效清理（注意与历史点击的竞态守卫）+ 按 trackKey 去重。
- P2-03 首页发现单路失败静默空白：`HomeView.vue:96-98` 已加部分失败警告条。
- P2-04 下载记录重启后永远「下载中」：`appStore.ts:931` 初始化时标记中断可重试。
- P2-05 探活完成文案过 claim（「超时自动关闭」与 core `applyProbes` 不符：
  全超时/手动停用保持原状态）且全不可用也报 success：`appStore.ts:426` 已改文案与 toast 类型。
- P2-06 空格快捷键与聚焦按钮双触发（暂停+点按钮）：`App.vue:72` 已跳过 button/a/slider。
- P2-07 喜马拉雅跳集序号按倒序/过滤后列表算：`PlaylistView.vue:187` 已按专辑原始顺序。
- P2-08 设置搜索长词搜不到（`扫码登录` 匹配不上关键词 `扫码`）：`SettingsView.vue:83` 已双向 includes。
- P2-09 情绪进度条非高潮段悬停只显情绪名不标占位（哈希编造的情绪/高潮）：
  `MoodProgressBar.vue:138` 已加「（占位）」。
- P2-10 一起听听众切模式被 core 拒绝仍 toast「已切换」：`PlayerBar.vue:43` 已校验生效后才提示。

## P2 / P3（未修复，需 core 配合或产品决策）

- P2-01 默认音质设置对播放不生效：`SettingsView.vue:642` 的音质只存本地，
  core `player`/`downloadTrack` 固定 `320k`，契约无音质入参。要么 core 加
  `player.setQuality()`，要么 UI 删该设置；在 core 支持前属假设置。
- P2-11 播放失败也进最近播放：`appStore.ts:660` `playTrackList` 在
  `await player.playTracks` 后无条件 `pushLocalRecent`，而 core 解析失败不抛错
  （写 `state.error`），catch 是死代码；watch current 也立即记最近。应以
  `player.state.error`/实际 playing 为准，core 若能让 playTracks 返回成功与否更好。
- P2-12 入队直接改队列且不通知一起听：`appStore.ts:672` `player.state.queue.push`，
  无去重；队列增删/入队都不触发 core 的 `SET_QUEUE` publish，房间成员看不到队列变化。
  core 需提供 enqueue/remove/clear 队列 API（内部 publish）。
- P2-13 喜马拉雅续播双系统：core player 已按 `xm.resume.<id>` 保存/恢复，
  UI 又维护 `ximalayaResumes` 并 seek + toast「已断点续播」（`appStore.ts:1002` 附近），
  两处位置可能不一致、听众模式 seek 被拒仍报续播。建议只留一套（core 为准，UI 只读展示需 core 暴露）。
- P2-14 搜索分页 `hasMore = list.length >= 15`（`TopSearchBar.vue:109`）与 core 默认
  page size 20 不对齐，恰好 15-19 条时会多出一次空加载；QQ/B站歌单搜索 core 恒返回 `[]`，
  UI 显示「未找到」而非「该平台不支持歌单搜索」，易误判。
- P3-01 本地详细事件秒数 = 最大播放位置（`appStore.ts:1002`），拖进度会虚高歌手时长；
  最后一首未切歌前不入节律统计。`StatsView` 文案「次完整/有效播放」与实际计数口径不符。
- P3-02 `LibraryView.vue:43` tab 只进不出：从首页进 `library?tab=recent` 后点侧栏
  「我的音乐」（无 tab）仍停在最近播放 tab。
- P3-03 歌单多选移除「我喜欢」逐首 `toggleLikeTrack`（`PlaylistView.vue:243`）刷一排 toast。
- P3-04 情绪进度条 `role=slider` 无键盘操作、无 `pointercancel` 处理
  （`MoodProgressBar.vue:90,117`），拖拽中断可能卡 dragging 态。
- P3-05 喜马拉雅专辑内仍可点喜欢/加入歌单（移动端 1.0.4 已禁专辑加我喜欢），PC 未对齐；
  规格未明确，待确认是否同步。
- P3-06 `QrLoginModal` 的 qrcode 本地渲染兜底是死代码（core 五平台 qrImage 全是 data URL），无害。
- P3-07 账号卡/侧栏只显示第一个已登录平台昵称，多账号时易误认当前账号；无平台切换概念与移动端不同。

## 验证

- `npm run build`（vue-tsc --noEmit + vite build）通过。
  注：审查中途 core 有并发未提交改动，构建曾因 core `resolve.ts` 类型错误失败，
  与 UI 无关；core 修复后复跑通过。
- 未做真机/桌面端联调：一起听建房/入房、扫码登录、喜马拉雅续播需桌面端实测，
  尤其 P0-01 修复后的 state 事件字段（members/role/joinSecret）是按 core 代码与
  iOS `ListenTogetherModels.swift` 结构对齐的，未经真实服务器验证。
- 未 push / 未 deploy。
