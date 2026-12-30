# Echo PC 核心层移动端对照清单

安卓只读基线为 `~/workspace/echo-android-105` 的 `00303bbf2`。iOS 只读基线为 `~/workspace/echo-ios-105` 的 `8aba9b3`。下列目录均相对于对应基线。清单按定位和核对过的功能分组，不代表移植了每个文件的全部能力。

## 安卓

| 目录 | 核对的文件 | 对应功能 |
| --- | --- | --- |
| app/src/main/java/moe/ouom/neriplayer/core/lx | LxSearchClient.kt、LxSearchParser.kt、LxPlaylist.kt | 四平台搜索、歌单、分页、字段 |
| app/src/main/java/moe/ouom/neriplayer/core/lx | LxDefaultSources.kt、LxShim.kt、LxScriptEngine.kt、LxProbe.kt、LxProbeCoordinator.kt、GdMusic.kt | 默认目录、宿主事件与请求、探活、GD |
| app/src/main/java/moe/ouom/neriplayer/core/kugou | KugouDeviceIdentity.kt、KugouLiteDirectResolver.kt | 酷狗播放签名、码率、试听 |
| app/src/main/java/moe/ouom/neriplayer/ui/viewmodel/tab | ExploreViewModel.kt | 歌单搜索与详情分页 |
| app/src/main/java/moe/ouom/neriplayer/activity/auth | BiliQrLoginActivity.kt | B 站扫码状态 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/search/api/client | QQMusicSearchApi.kt | QQ 搜索和旧版后备接口 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/netease/api | auth/NeteaseQrLoginClient.kt、client/NeteaseClient.kt | 网易云扫码、歌单详情和直链接口差异 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/bilibili/api/auth | BiliQrLoginClient.kt | B 站二维码创建与轮询 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/qqmusic/api | QqMusicQrLoginClient.kt、QqMusicUserApi.kt | QQ 回调、授权换票、账号歌单 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/kugou | KugouGateway.kt、KugouUserApi.kt | 设备注册、签名与扫码 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/ximalaya | XimalayaClient.kt、XimalayaModels.kt、XimalayaParser.kt、XimalayaSigner.kt | 搜索、专辑、三条播放路径、权限、签名、扫码、文稿 |
| modules/platform/src/test/java/moe/ouom/neriplayer/platform/ximalaya | XimalayaParserTest.kt、XimalayaClientTest.kt | 签名和返回值样例、域名和扫码边界 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/youtube/api | client/YouTubeMusicClient.kt、bootstrap/YouTubeBootstrapHtmlSource.kt、bootstrap/YouTubePlaybackBootstrapOwner.kt、protocol/YouTubeMusicRequestContext.kt、protocol/YouTubePlayerRequestComposer.kt、parser/YouTubeMusicResponseParser.kt、playback/YouTubePlaybackSourcePolicy.kt | 初始化字段、曲目和歌单筛选、翻页、歌词、匿名播放客户端 |
| modules/platform/src/main/java/moe/ouom/neriplayer/platform/lyrics/api/client | KugouLyricsClient.kt | 酷狗歌词候选与下载 |
| modules/playback/runtime/src/main/java/moe/ouom/neriplayer/core/player | url/resolve/PlaybackRace.kt、url/resolve/LxPlaybackUrls.kt、playback/start/LxProbeRetry.kt | 优先级、宽限和失败探活 |
| modules/listentogether/src/main/java/moe/ouom/neriplayer | api/ltw/ws/ListenTogetherWebSocketClient.kt、listentogether/protocol/ListenTogetherSocketCodec.kt | 云房间事件编码、Socket 发送和心跳 |

## iOS

| 目录 | 核对的文件 | 对应功能 |
| --- | --- | --- |
| Echo | Models.swift | 平台、歌曲 ID、音源码 |
| Echo/Core | SearchClient.swift、SearchAndDetailExtensions.swift、BiliVideoPart.swift | 平台请求和解析、WBI、分 P |
| Echo/Core | Resolver.swift、QualitySettings.swift、PlaybackSourceStore.swift、GdMusic.swift | 直链、音质、候选匹配、竞速、负缓存、GD |
| Echo/Core | XimalayaClient.swift、XimalayaModels.swift | 播放头、静态文稿、扫码、续播阈值 |
| Echo/Core | BiliQrLoginClient.swift、KugouAccountClient.swift、NeteaseAccountClient.swift、NeteaseYdDeviceTokenProvider.swift、QqMusicAccountClient.swift | 扫码、签名、凭据、歌单和收藏夹 |
| Echo/Views | PlatformAccountsView.swift | B 站轮询状态 |
| Echo/Core | LxDefaultSources.swift、LxScriptEngine.swift | 目录发现、脚本校验、musicInfo、宿主、并发调度 |
| Echo/Core | LyricsClient.swift、BiliSubtitleLoader.swift、BiliSubtitleLyrics.swift | QQ QRC、AMLL、YRC、KRC、LRCLIB、字幕和静态文稿 |
| Echo/Core | ListenTogetherClient.swift、ListenTogetherModels.swift、AppShortcutAndDeepLink.swift | 加入、创建、退出、Socket、邀请链接、队列和漂移阈值 |
| Echo/Player | ListenTogetherManager.swift、AudioPlayerManager.swift、PlaybackState.swift、LibraryArchive.swift | 房间事件与播放器联动、切歌、预加载、历史和续播 |
| Echo/Core | PlayStatsStore.swift | 播放次数与实际时长分开累计 |
| Tests | CoreTests.swift、PlatformAccountTests.swift | 会员提示、WEAPI、QQ 哈希测试向量 |

## 取舍及未验证部分

- 安卓探活规则保留手动关闭，全部超时保留旧开关，其余按可用性和耗时稳定排序。iOS 的规则在全失败时也会保护旧开关，两端有差异。Worker 执行上限为 5 秒，常规和跨平台共享 4 个执行位置。
- 采用 iOS 直链范围。网易云走公开接口，酷狗走临时身份，B 站取 DASH，喜马拉雅仅用本平台授权地址。QQ 音乐、咪咕、酷我沿用脚本和跨平台策略。未接入安卓网易云登录态 EAPI，网易云扫码使用 iOS 设备快照缺失时的回退参数。
- 两端没有定位到 QQ 音乐和 B 站的公开歌单关键词搜索。相关搜索返回空数组，已知 ID 时支持 QQ 账号歌单和 B 站收藏夹。喜马拉雅采用静态文稿，每段时间为 0，不生成伪时间轴。
- YouTube 以安卓实现为依据。实现 VISIONOS 和 ANDROID_VR 两种匿名客户端的直接音频 URL，未移植其余客户端、登录态和挑战流程。仅返回可直接使用的音频流。
- PC 适配包括 Tauri HTTP 与下载、仅绑定本机的临时流转发、HTMLAudioElement及 Worker、标准库图标生成、同步 localStorage 持久化。保存的账号 Cookie 未加密，应在可信的本地用户环境使用。桌面专有桥接命令、网页降级和离线测试装配在移动端无对应实现。
- 一起听采用移动端 HTTP 建房、加入、查状态和离开，控制事件按安卓 Socket 编码发送。PC 契约将空房间号映射为创建房间，需先播放在线歌曲。未移植完整队列增量变更、断线控制指令重放或局域网模式。
- `node tests/offline.mjs` 使用 Node 24 的测试器、独立 Worker 线程和模拟响应。缺少 npm 依赖时用 Node MD5、普通对象、模拟 QR 和 IPC 替代对应包。它不验证 Vue 响应性、二维码图像、浏览器 CSP、真实平台服务、Rust 编译或 Windows 安装包。
