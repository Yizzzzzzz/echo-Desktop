# Echo PC 核心层（`src/core/**` 与 `src-tauri/**`）互审报告

- 审查范围：`/home/hatch/workspace/echo-desktop/src/core/**`、`src-tauri/**`
- 对照基线：`~/workspace/echo-android-105`、`~/workspace/echo-ios-105`
- 重点核查：真实 Bug / 接口发明与协议偏离 / 假成功 / 喜马拉雅禁下载与 `32000` 规则 / 竞速规则偏差

---

## 专项核查摘要

| 维度 | 结论摘要 | 关联条目 |
| --- | --- | --- |
| **喜马拉雅禁下载与缓存** | `downloadTrack` 与 Rust `network.rs` `Purpose::Download` 域名拦截、`player.ts` 跳过预取、`together.ts` 禁分享链接均已落地；但存在 4 处缺口：`resolveOnce(..., download=true)` 未拒绝喜马拉雅；`open_stream` 跨子域重定向会剥离 `xmcdn.com` HTTPS 鉴权 Cookie；`xmDirect` 缺失 `backupURLs` 与 401 匿名重试；`player.ts` `onended` 未强制清零断点且禁用长音频链接刷新。 | P1-02、P1-05、P2-03、P2-08、P2-10 |
| **喜马拉雅 `32000` 扫码规则** | `xmStatus` 已正确实现 `32001->expired`、`token->success`、`32000->waiting`（对齐 Android `XimalayaClient.kt`）；但存在 4 处真实缺陷：`Session.absorb` 未处理 `Max-Age=-1` 与过期 `Expires` 导致删除态 `1&_token` 被误存为登录成功；`r.img` 为空 base64（`data:image/png;base64,`）未拦截（假成功）；`data.isLoginBan` 未按布尔字段解析（字符串 `"false"` 为真）；风控/HTTP 403/429 轮询错误未置 `terminal` 终止。 | P1-03、P2-05、P2-06 |
| **竞速规则偏差** | `race.ts` 400ms/650ms 宽限、3s GD 延迟、8s GD 超时、25s 总超时与 `ScriptSlots` 4 槽/跨平台连续 3 次突发基本对齐；但存在 6 处显著偏差：原生 Tauri `http_request` 不响应 `AbortSignal` 中断；跨平台 `searchTracks` / `biliAudio` / `xmDirect` / `ytDirect` 未透传 `signal`；`resolveOnce` 缺少 iOS 的 `maxPreviewRetryRounds` 试听重跑且把“仅试听淘汰”误写入 60s 负缓存；`gd()` 先 `Promise.any` 再 `inspect` 导致首个源返回试听时丢弃另一个源；`recover()` 首次失败即触发全量 18 源探活而非先换候选重试；`resolveTrack` 重试会二次消耗 GD 配额。 | P0-03、P1-01、P1-06、P1-07、P2-01、P2-02 |
| **假成功 / 静默失败** | 共发现 5 处：`lx.worker.ts` 在脚本顶层抛错前即微任务发送 `done` 把坏脚本探活为可用；`sources.ts` `applyProbes` 仅防全 `timeout` 导致断网/DNS 报错（`unavailable`）把所有音源一键自动禁用；`xmLogin` 接受空二维码载荷；`search.ts` 酷我/酷狗/咪咕歌单接口返回错误对象时静默返回 `[]`；B 站收藏夹整页“已失效视频”时静默提前截断分页。 | P0-02、P1-04、P2-05、P2-11、P2-12 |
| **接口发明 / 协议偏离** | 未发现凭空虚构的第三方接口域名；存在 3 处与移动端不同的协议/参数偏离：网易云歌单补全改用未加密 `GET /api/song/detail?ids=[...]`（移动端为 `POST /weapi/v3/song/detail`）；YouTube `ANDROID_VR` 的 `context.client.userAgent` 漏掉 `,gzip(gfe)` 后缀；一起听缺失听众 `REQUEST_LINK` 协议事件且 `room_suspended` 同版本号时不暂停。 | P1-08、P2-09、P2-14、P3-02 |

---

## P0（阻断级）

### P0-01：`Purpose::Stream / Download / Script` 强制 `no_proxy()` + 本机 DNS 解析，导致代理环境下 YouTube 播放、下载与脚本导入必败
- **位置**：`src-tauri/src/network.rs:55-69`、`src/core/youtube.ts:122`、`src/core/player.ts:145`、`src/core/sources.ts:30,119`
- **现象**：`network.rs:55-69` 对所有非 `Purpose::Api` 请求调用 `tokio::net::lookup_host` 校验公网 IP 并强制 `.no_proxy()`。但 YouTube `ytDirect` 返回带 `headers: { 'User-Agent': ua }` 的 `ResolvedAudio`，在 `player.ts:145` 必然走 `open_stream`（`Purpose::Stream`）；同时 `importSource` / `restoreDefaultSources` 与 Worker HTTP 走 `script: true`（`Purpose::Script`）。当用户处于系统 HTTP 代理环境（如需要代理访问 YouTube 或 GitHub 音源）时，`Purpose::Api` 走代理成功拿到 `googlevideo.com` 直链，随后 `open_stream` 绕过代理直连并因本机 DNS 失败/污染直接报错，导致有搜索无播放、无法下载、无法导入外网源脚本。
- **建议**：区分“来自第三方不可信脚本的 URL（`Purpose::Script`）”与“一等平台直链（YouTube/B站/喜马拉雅）”或允许受控代理策略；对 `Purpose::Stream`/`Download` 在保留 SSRF 黑名单的同时支持系统代理（或至少不要对需要代理的平台直链强制 `.no_proxy()`）。同时排查 `network.rs:59` 的 `read_timeout(30s)` 在音频暂停期间可能切断长连接的问题，应对流转发放宽或移除 `read_timeout`。

### P0-02：`lx.worker.ts` 以 ES Module 严格模式加载第三方脚本，且探活存在“先 `inited` 后抛错”假成功
- **位置**：`src/core/lx.worker.ts:24-37, 51-52`
- **现象**：
  1. `lx.worker.ts:52` 通过 `import(blobUrl)` 加载 LX 脚本，ES Module 强制 `"use strict"`；而移动端 Android（QuickJS `evaluate`）和 iOS（JSC `evaluateScript`）均为非严格模式。大量社区/混淆 LX 脚本存在未声明全局变量赋值等非严格写法，在 PC 端会直接抛 `ReferenceError`/`SyntaxError` 失效。
  2. `lx.worker.ts:28-31` 在 `lx.send('inited', ...)` 内立即用 `Promise.resolve().then(...)` 回传 `{ tag: 'done', platforms }`。若脚本调用 `inited` 后顶层同步代码抛错，该微任务先于 `import().catch(fail)` 执行，导致探活把崩溃脚本误判为 `available`（假成功；对照 iOS `LxScriptEngine.swift:1417` 专门等顶层脚本执行成功且无异常后才提交握手结果）。
  3. `lx.worker.ts:33` 在 `inited` 后立即检查 `if (!sources[source] || !handler)`，若脚本先 `inited` 再异步注册 `lx.on('request', ...)` 会直接失败（对照 iOS `LxScriptEngine.swift:1505-1522` 的 `pendingStart` 机制）。
- **建议**：改用经典 Worker（`importScripts(blobUrl)`，非 module）或在非严格沙箱中执行脚本；在顶层脚本加载完成后再派发 `inited` 探活结果与 `request` 调用；实现 `pendingStart` 等待异步注册 `lx.on('request', ...)`。

### P0-03：桌面端 `http.ts` `request()` 无法响应 `AbortSignal` 中断在途 Rust 请求，导致竞速取消与 10s 超时形同虚设
- **位置**：`src/core/http.ts:36-41`、`src/core/resolve.ts:105, 161`、`src/core/race.ts:67-68, 96`
- **现象**：`http.ts:39-41` 在 `native()` 模式下直接 `await invoke<Reply>('http_request', ...)`，直到 Rust 请求完整返回或超时后才执行 `signal?.throwIfAborted()`。这导致：
  1. `race.ts` 胜出或切歌后调用 `main.abort()` / `fallback.abort()`，但网易云、酷狗、GD 等在途请求仍在 JS 侧挂起至多 5~15 秒，且 Rust 端继续占用连接；
  2. `resolve.ts:161` 对跨平台酷狗直链设置的 `AbortSignal.timeout(10000)` 无法真正打断挂起的 `invoke('http_request')`。
- **建议**：至少在 `http.ts` `native()` 分支使用 `Promise.race` 监听 `signal` 的 `abort` 事件立即 reject，避免调用链被阻塞；理想方案在 Rust 侧维护可取消的 request ID 映射（`cancel_http_request`）中止底层 `reqwest` future。

---

## P1（高危）

### P1-01：竞速链路偏差——缺少试听淘汰重跑轮次，且把“仅试听淘汰”误写入 60s 负缓存
- **位置**：`src/core/resolve.ts:130-175`
- **现象**：
  1. 对照 iOS `Resolver.swift:928-950`（`maxPreviewRetryRounds = 2` + `PlaybackAttemptLedger`），当某个候选因试听时长被 `inspect()` 淘汰时，移动端会记录排除并重跑竞速；`resolveOnce` 无试听重跑逻辑，且不区分 `previewOnly` 与普通失败。
  2. `resolve.ts:171` 只要跨平台候选全部抛出即写入负缓存（60s），即使所有候选都是因为“试听片段”被拒；对照 iOS `Resolver.swift:1273`（`!ledger.rejectedPreview`），试听淘汰不应写入跨平台负缓存，否则 60s 内无法再次尝试其他可用源。
  3. `resolve.ts:154` 跨平台 `searchTracks(...)` 与 `resolve.ts:132-134` 的 `xmDirect` / `biliAudio` / `ytDirect` 均未接收 `signal`，直链毫秒级胜出后仍会在后台跑完 3~4 个平台的搜索请求。
- **建议**：在 `resolveOnce` 维护试听淘汰标记与排除集合，试听淘汰时不写负缓存并支持最多 2 轮重跑；给 `searchTracks` 及平台直链函数透传 `AbortSignal`。

### P1-02：喜马拉雅跨子域音频重定向会剥离 `Cookie`，且 `resolveOnce(..., download=true)` 未做禁下载兜底
- **位置**：`src-tauri/src/network.rs:97-101`、`src/core/resolve.ts:130-132`
- **现象**：
  1. `network.rs:97-101` 只要 `url.origin() != next.origin()` 就无条件剥离 `Cookie`。喜马拉雅 VIP/已购音频常在 `*.xmcdn.com` 不同调度节点之间 302 跳转（host 不同故 origin 不同），对照移动端（`XimalayaAuthRepository.kt:167`、`XimalayaClient.swift:222`：只要是 HTTPS 且属于 `ximalaya.com`/`xmcdn.com` 均允许附带 Cookie），PC 端跨子域 302 会丢失鉴权 Cookie 导致 403。
  2. `resolveOnce` 已暴露 `download = false` 参数，但 `resolve.ts:132` 未像 iOS `Resolver.swift:878-880` 那样在 `download === true` 时拒绝喜马拉雅，仅依赖上层 `downloadTrack` 拦截。
- **建议**：在 `network.rs:97-101` 中，仅当原 URL 与目标 URL 均为 HTTPS 且同属 `ximalaya(&url) && ximalaya(&next)` 时保留 `Cookie`（跨出喜马拉雅域名仍剥离）；在 `resolveOnce` 开头增加 `if (download && t.platform === 'ximalaya') throw Error('喜马拉雅仅支持在线播放，禁止下载')`。

### P1-03：`Session.absorb` 未处理 `Max-Age=-1` 与过期 `Expires`，且网易云 `wyLogin` 拆分 `r.cookie` 导致失效 Cookie 被错误保留
- **位置**：`src/core/login.ts:11-20, 127`
- **现象**：
  1. `login.ts:18` 仅匹配 `/;\s*max-age=0\b/i` 删除 Cookie，忽略 `Max-Age=-1` 和过去时间的 `Expires=...`（如 `Expires=Thu, 01 Jan 1970 00:00:00 GMT`）。对照 Android `XimalayaClientTest.kt:169` 与 iOS `PlatformCookieUtils`，若喜马拉雅/其他平台下发 `1&_token=deleted; Max-Age=-1` 或 `Expires=1970`，`Session.absorb` 会把 `"deleted"` 存成有效 `1&_token`，从而触发 `xmStatus` 误判登录成功！
  2. `login.ts:127` 对网易云 803 返回的 `r.cookie` 先按 `;` 拆散再逐段调用 `s.absorb(pair, true)`。当 `r.cookie` 为多条带属性 `Set-Cookie` 拼接串（如 `MUSIC_U=old; Max-Age=0; Expires=Thu, 01 Jan 1970...`）时，`Max-Age=0` 与 `MUSIC_U=old` 被拆成不同元素，导致已删除的 Cookie 被错误写入（对照 iOS `NeteaseAccountClient.swift:175-225` `parseQrBodyCookies`）。
- **建议**：在 `Session.absorb` 中完整解析 `Max-Age <= 0` 与 `Date.parse(expires) <= Date.now()` 以执行删除；为网易云 `r.cookie` 移植 iOS 的缓冲式 `parseQrBodyCookies`，并在合并后补齐移动端要求的 `os=pc; appver=8.10.35`（`NeteaseAccountClient.swift:481`）。

### P1-04：断网或 DNS 失败时 `applyProbes` 将全部音源一键自动禁用（反误杀机制缺失）
- **位置**：`src/core/sources.ts:193-218`
- **现象**：`sources.ts:194` 仅在所有脚本均为 `status === 'timeout'` 时保护原有开关；而桌面端离线或 DNS 异常时，`network.rs:64` 会立即返回 `Err("无法解析主机")`（非超时），`probeAll` (`sources.ts:212`) 将其标记为 `'unavailable'`。此时 `allTimeout` 为 `false`，`applyProbes` 会把**全部**已启用脚本改成 `enabled: false, autoDisabled: true`，网络恢复后播放器无任何可用源！此外只要有 1 个坏脚本报 `unavailable`，其余 17 个超时的也会被一并禁用。
- **建议**：对齐 iOS `LxProbeDecision.evaluate`（`LxScriptEngine.swift:795-818`）：仅当存在至少一个 `available` 且最终处于启用态（未被手动关闭）的源时，才允许自动禁用失败源；若全部失败（含 `timeout` 与 `unavailable`），完整保留原有 `enabled` 状态与顺序。

### P1-05：喜马拉雅封面相对路径全破、文稿 HTML 换行丢失、搜索空 `response` 对象误报错
- **位置**：`src/core/ximalaya.ts:59, 69, 101-105`
- **现象**：
  1. `ximalaya.ts:59` 直接调用通用 `cover()`，未像 Android（`XimalayaParser.kt:22`）和 iOS（`XimalayaClient.swift:1694`）那样为相对路径（如 `group1/M00/...`）补全 `https://imagev2.xmcdn.com/`，导致大量喜马拉雅专辑/声音封面 404。
  2. `ximalaya.ts:104` `transcript` 调用 `clean()`，直接移除 `<br>`/`</p>` 而不替换为 `\n`，且未解码 `&lt;`/`&gt;`/`&quot;`/`&#39;`，导致多段文稿被粘连为单行（对照 `XimalayaParser.kt:25-29`、`XimalayaClient.swift:1697-1715`）。
  3. `ximalaya.ts:69` `d.result?.response || d.response || d[core]`：当响应同时包含空对象 `d.response: {}` 和有效 `d.track.docs` 时，truthy 的 `{}` 会遮蔽 `d.track`，误抛 `喜马拉雅搜索响应异常`。
- **建议**：为喜马拉雅实现专用的 `xmCover`（相对路径补 `https://imagev2.xmcdn.com/`）与 `xmCleanHtml`（`<br>`/`</p>` 转 `\n` 并解全量 HTML 实体）；`xmSearch` 改为逐路径探测非空数组（对照 `XimalayaClient.swift:1759`）。

### P1-06：`gd()` 在 `Promise.any` 外部做试听检测，导致一个源返回试听时丢弃另一个可用源；且 `resolveTrack` 重试会重复消耗 GD 配额
- **位置**：`src/core/resolve.ts:99-112, 175, 181-189`
- **现象**：
  1. `gd()` 对 `['netease', 'joox']` 做 `Promise.any`，拿到 URL 即返回，随后外层 `resolve.ts:175` 才执行 `checked(...)`。若 `netease` 更快返回一个 30s 试听片段，`Promise.any` 胜出后被 `checked()` 拒绝，`joox` 的结果直接被丢弃，无法兜底（对照 iOS `GdMusic.swift:114-121` 在每个源任务内部执行 `validator`）。
  2. `resolveTrack` (`resolve.ts:181-189`) 在首次 `resolveOnce`（已触发 GD）失败并 `probeSources()` 后，再次调用 `resolveOnce` 时会第二次触发 GD，违反 Android `PlaybackRace.kt:28-45`“同一次解析重试共用一次 GD 机会”的防频控规则。
- **建议**：将 `checked` 校验下沉到 `gd()` 的每个源分支内，并在单次 `resolveTrack` 周期共享一次 GD 尝试标记。

### P1-07：`player.ts` `recover()` 在导入/跨平台源首次播放失败时立即触发全量探活，而非先尝试排除当前 URL 后重试
- **位置**：`src/core/player.ts:222-234`
- **现象**：`recover()` 把失效 URL 加入 `this.excluded` 后，第 230 行在没有任何重试的情况下直接 `return this.reprobe()`，立即对所有 18 个脚本逐批执行 5 秒超时探活（耗时数秒至十余秒），严重拖慢切源体验；并且与移动端“先换其他候选，全失败再探活一次”的策略相悖。
- **建议**：调整 `recover()` 顺序：优先 `backups` -> 排除失效 URL 后重跑 `load()`（最多 2 次）-> 仍全部失败且 `!this.probed && canProbe(t)` 时再触发一次 `reprobe()`。

### P1-08：一起听（`together.ts`）WebSocket 重连存在旧连接覆盖与无限重连 Bug，`room_suspended` 同版本不暂停，缺失 `REQUEST_LINK`
- **位置**：`src/core/together.ts:116-135, 149-177`
- **现象**：
  1. `together.ts:167` `ws.onclose` 未校验 `if (socket !== ws) return`，且 `ws.onopen` (`152`) 未先 `clearInterval(beat)`。旧连接延迟触发 `onclose` 会清掉新连接的心跳定时器并发起重复重连（对照 Android `ListenTogetherWebSocketClient.kt:79` 与 iOS `ListenTogetherClient.swift:175`）。
  2. `together.ts:171` 断线重连拉取 `/state` 返回 HTTP `401/404/410`（房间已关或 token 失效）时，只回调 `error` 而未调用 `close()`，导致每 8 秒无限重连（对照 iOS `ListenTogetherManager.swift:320`）。
  3. `together.ts:116` 当 `e.type === 'room_suspended'` 但 `state.version === version`（房主离线未递增版本号）或缺少 `state` 时，`if (next && next.version !== version)` 为假，播放器不会被暂停（对照 iOS `ListenTogetherManager.swift:361-364`）。
  4. 当 `shareAudioLinks` 开启但房主首包尚未携带 `streamUrl` 时，`together.ts` 听众侧从未发送 `REQUEST_LINK`（对照 iOS `ListenTogetherManager.swift:591`），而是直接本地竞速解析。
- **建议**：在 `onopen`/`onmessage`/`onclose` 增加 `if (socket !== ws) return` 守卫并在 `onopen` 前清理旧 `beat`；对 `401/404/410` 自动 `close()`；`room_suspended` 无条件暂停本地播放；听众遇到空 `links` 时发 `REQUEST_LINK`。

---

## P2（中等）

### P2-01：`lx.worker.ts` `utils.buffer` 遇到中文/UTF-8 字符抛错且缺失 `hex` 编码
- **位置**：`src/core/lx.worker.ts:41-44`
- **现象**：`bufToString` 直接调用 `btoa(s)`，对含非 Latin-1 字符（如中文歌名/歌手）直接抛出 `DOMException: InvalidCharacterError`；`from` 用 `atob(s)` 亦未做 UTF-8 解码，且不支持 `encoding === 'hex'`（对照 Android `LxShim.kt:67-86`、iOS `LxScriptEngine.swift:1530-1597`）。
- **建议**：基于 `TextEncoder`/`TextDecoder` 实现支持 UTF-8 的 base64 与 `hex` 编解码。

### P2-02：`sources.ts` `acquire` 取消时 `queue.splice(indexOf, 1)` 缺少 `-1` 守卫
- **位置**：`src/core/sources.ts:173`
- **现象**：`queue.splice(queue.indexOf(start), 1)` 若因边界时序返回 `-1`，`splice(-1, 1)` 会静默删掉队列末尾的另一个等待者并使其 Promise 永久挂起。
- **建议**：改为 `const i = queue.indexOf(start); if (i >= 0) queue.splice(i, 1)`。

### P2-03：`xmDirect` 丢弃所有备用播放地址、空登录态仍发 `Cookie: ""`、缺失 401 过期匿名重试
- **位置**：`src/core/ximalaya.ts:152-158, 161-177`
- **现象**：
  1. `xmAudio` 仅返回单个 URL 字符串，丢弃了 `playUrlList` 其余候选与备选音质链接（对照 iOS `XimalayaClient.swift:1007-1012` 返回 `backupURLs`）。
  2. `ximalaya.ts:171` 未登录时仍向 `open_stream` 传递 `Cookie: ""`（同样问题见 `login.ts:22`、`search.ts:18,29,189,197,226`、`lyrics.ts:180`）。
  3. 携带已过期喜马拉雅 Cookie 播放免费声音返回 HTTP 401 / `ret=401` 时，未像 Android `XimalayaClient.kt:200-206` 那样匿名重试 V3 链路，而是继续携带坏 Cookie 降级。
- **建议**：返回 `{ url, backups }`；仅在 `auth` 非空时设置 `Cookie` 头；V3 遇到 `401` 且携带了 Cookie 时自动去 Cookie 重试一次 V3。

### P2-04：`qqLogin` 对 `o` 前缀 UIN 误判失败、漏写 `tmeLoginType`，且相对 `Location` 会抛 `TypeError`
- **位置**：`src/core/login.ts:177, 185-190`
- **现象**：
  1. `login.ts:187` `!(id > 0)` 当 QQ 返回 `uin: "o123456"` 时结果为 `true`，登录直接报错；且未回退读取 Cookie 中的 `qqmusic_uin`/`uin`（对照 Android `QqMusicQrLoginClient.kt:555`、iOS `QqMusicAccountClient.swift:622`）。
  2. `login.ts:189` 未写入 `tmeLoginType: '1'` 与 `uin: 'o' + id`（Android `QqMusicUserApi.kt:211-216` 注明缺 `tmeLoginType` 会导致服务端返回 `code=10006`）。
  3. `login.ts:177` `new URL(auth.headers.location || oauth)` 未传 base URL，遇到相对路径会抛异常。
- **建议**：用 `String(raw).replace(/^o/i, '')` 清洗数字 UIN 并兼容 Cookie 兜底；写入 `uin` 与 `tmeLoginType`；`new URL(auth.headers.location || oauth, oauth)`。

### P2-05：`xmLogin` 接受空二维码图片（假成功），且风控/取消错误未标记终态导致持续轮询
- **位置**：`src/core/login.ts:46, 58, 159-160, 209`
- **现象**：
  1. `login.ts:46` 仅判断 `!r.img`，当服务端返回 `"data:image/png;base64,"`（逗号后为空）时仍返回空图假成功（对照 Android `XimalayaClientTest.kt:132` `emptyQrCannotStartPolling`）。
  2. `login.ts:58` `data.isLoginBan` 在 JS 中遇到字符串 `"false"` 为 truthy 会误拒绝正常账号，而 `data.isLogin === false` 漏判 `"false"` / `0`。
  3. `login.ts:209` 仅在 `success`/`expired` 时设 `terminal`，当喜马拉雅返回风控码（`3001..3008`/`403`/`429`/`999`/`1001`）或 QQ 返回 `code=68`（用户取消）时未置终态，调用方轮询会继续打接口。
- **建议**：校验 `const b64 = String(r.img).split(',').pop()?.trim(); if (!b64) throw ...`；统一用布尔解析函数校验 `isLogin`/`loggedIn`/`isLoginBan`；区分可重试网络异常与协议级终态错误（风控/取消），终态错误写入 `terminal`。

### P2-06：`player.ts` 播放失败未释放 Rust `open_stream` 句柄、单曲随机切歌无响应
- **位置**：`src/core/player.ts:79-85, 201-208, 258-266`
- **现象**：
  1. `player.ts:201-208` 当 `audio.play()` 抛错且 `this.audio?.error` 为空（如 `NotSupportedError`/`NotAllowedError`）时，走入错误分支设置 `s.error`，但**未调用 `this.release()`**，导致 `this.relay` 留在 Rust `Relay.streams` 哈希表中泄漏。
  2. `player.ts:82-84` `successor()` 在 `shuffle` 模式下过滤掉 `t.id === current?.id`，当队列只有 1 首歌时返回 `undefined`，导致点击下一首或播完自动切歌（`player.ts:260-261`）静默无反应。
- **建议**：`load()` 最终错误收口前调用 `this.release()`；`successor()` 在 `ids.length === 0` 时返回 `index`（单曲重播）。

### P2-07：`player.ts` 喜马拉雅播完未强制清零续播断点，且长音频/B站/YouTube 链接过期禁止刷新重试
- **位置**：`src/core/player.ts:185-190, 231`
- **现象**：
  1. `audio.onended` 调用 `this.savePosition()` 时未先同步 `s.positionSec = s.durationSec` 或显式清零 `xm.resume.<id>`；若最后一次 `ontimeupdate` 停留在距离结尾 >5s 处，下次打开会错误续播到结尾前而非从头播放（对照 iOS `AudioPlayerManager.swift:2481` 播完显式 `clear`）。
  2. `player.ts:231` 将 `ximalaya`、`bilibili`、`youtube` 一律排除出重试，导致喜马拉雅长节目或暂停后的 B 站/YouTube 签名直链过期后直接报错中断（对照 iOS `XimalayaDirectRefreshPolicy` 支持最多 5 次续期刷新）。
- **建议**：`onended` 对喜马拉雅显式将 `xm.resume.<id>` 置 `0`；对 `ximalaya`/`bilibili`/`youtube` 允许在播放中途出错（已有有效播放进度且非权益拒绝/试听淘汰）时刷新直链重试（上限 3~5 次）。

### P2-08：`lyrics.ts` QQ QRC 遇未转义双引号截断、KRC 遇 `<` 截断、AMLL 变体词子串误匹配、B站字幕泄露全量 Cookie
- **位置**：`src/core/lyrics.ts:14, 36, 120, 180`
- **现象**：
  1. `lyrics.ts:14` `LyricContent\s*=\s*"([\s\S]*?)"` 遇到歌词正文含未转义 `"` 时提前截断整首歌词（对照 iOS `LyricsClient.swift:1291-1297`）。
  2. `lyrics.ts:36` `([^<]*)` 遇到正文含字面 `<`（如 `<3`）时截断该词剩余内容（对照 iOS `LyricsClient.swift:1395`）。
  3. `lyrics.ts:120` `!b.includes(v)` 为子串判断而非词边界判断，导致请求歌名 `"Alive"` 含 `"live"` 而错误放行 `"Live"` 现场版歌词（对照 iOS `LyricsClient.swift:1494` 词集合对比）。
  4. `lyrics.ts:180` 向 `hdslb.com` 字幕 CDN 发送了完整 B 站 Cookie（含 `bili_jct` CSRF Token），对照 iOS `BiliSubtitleLoader.swift:28-38` 应仅提取 `SESSDATA=...` 且未登录时跳过。
- **建议**：按 iOS 实现修复 QRC 属性提取、KRC 逐词切片、AMLL 词级变体判定及 B 站 `SESSDATA` 最小化 Cookie 策略。

### P2-09：`youtube.ts` 缺失 `ANDROID_VR` 的 `,gzip(gfe)` 后缀，且未链接歌手时会把“歌曲/Song”当成歌手名
- **位置**：`src/core/youtube.ts:53, 113`
- **现象**：
  1. `youtube.ts:113` `ANDROID_VR` 的 `context.client.userAgent` 传入原始 UA，漏掉 Android `YouTubePlayerRequestComposer.kt:343, 558` 的 `,gzip(gfe)` 后缀。
  2. `youtube.ts:53` 当结果行没有 `UC` 开头的歌手 `browseId` 时，回退 `parts[0]?.text` 会拿到 YouTube Music 副标题首项 `"歌曲"` / `"Song"` / `"视频"` 作为 `artist`。
- **建议**：`ANDROID_VR` 补齐 `,gzip(gfe)`；`parts` 回退过滤类型标签（`歌曲`/`Song`/`视频`/`Video`/`单曲`/`Album` 等）及 `" • "` 分隔符。

### P2-10：`search.ts` 酷狗歌单多段 ` - ` 标题被截断、`biliPart` 未校验 `code === 0`
- **位置**：`src/core/search.ts:39-43, 75`
- **现象**：
  1. `search.ts:75` `String(r.filename || '').split(' - ')` 后取 `parts.at(-1)`，当酷狗歌单曲目为 `"周杰伦 - 晴天 - Live"` 时标题会被截成 `"Live"`（移动端 `LxPlaylist.kt:91`、`KugouAccountClient.swift:667` 均为按首个 `' - '` 切分）。
  2. `search.ts:39` `biliPart` 未检查 `code === 0`，B 站接口返回非 0 错误（HTTP 200）时 `data` 为 `undefined`，直接抛未捕获 `TypeError`；第 42 行按数组下标 `pages[p - 1]` 取分 P 而非按 `p.page === Number(...)` 匹配（对照 `BiliVideoPart.swift:59`）。
- **建议**：改为按首次出现的 `' - '` 拆分歌手与标题；`biliPart` 校验 `code === 0` 并按 `page` 字段匹配分 P。

### P2-11：`search.ts` 酷我/酷狗/咪咕歌单错误静默返回空数组（假成功），B 站收藏夹整页失效视频导致提前截断分页（假成功）
- **位置**：`src/core/search.ts:212-216, 230-253`
- **现象**：
  1. `search.ts:212-215` 若酷我/酷狗/咪咕歌单接口返回错误 JSON（不含 `info`/`musiclist`/`songList`），`rows` 退化为 `[]` 并直接 `break` 返回 `[]`，调用方误以为歌单为空（假成功；对照 `LxPlaylist.kt:80-86` 缺失列表字段即抛错）。
  2. `search.ts:230, 253` B 站收藏夹单页 20 条全部为 `"已失效视频"` 且 `has_more === true` 时，`seen.size === before` 立即 `return`，丢失后续所有页（假成功；对照 iOS `SearchAndDetailExtensions.swift:318` 仅在原始页为空或全部重复时停止）。
- **建议**：校验响应体列表字段存在性（缺失则抛错）；B 站收藏夹分页判断改用 `r.data.medias.length === 0` 与原始条数去重，而非过滤失效视频后的 `seen.size === before`。

### P2-12：`signing.ts` 酷狗 `20028` 失效 `dfid` 未同步清除持久化存储，且并发注册无互斥锁
- **位置**：`src/core/signing.ts:84-94`
- **现象**：收到 `code === 20028` 时仅将局部变量 `d.dfid = '-'`，若随后 `register(d)` 失败，旧的无效 `dfid` 仍留在 `localStorage['echo.kg.device']` 中，下次请求会重复踩坑；且缺少 Android `registration.withLock` / iOS `actor` 的并发保护，并发调用会重复注册设备。
- **建议**：在 `code === 20028` 时立即 `saveJSON('kg.device', { ...d, dfid: '-' })`，并用模块级单例 Promise 串行化 `register()`。

### P2-13：`store.ts` `saveJSON` 无 `QuotaExceededError` 防护，18 个默认脚本存入 `localStorage` 易撑爆 5MB 配额
- **位置**：`src/core/store.ts:10-14`、`src/core/sources.ts:23, 55-73`
- **现象**：`sources.ts:23` 单脚本上限 2 MB，默认源 18 个全部序列化进单一 `localStorage` 键 `echo.sources`，而 WebView `localStorage` 总配额通常仅 5 MB；`saveJSON` 无 `try/catch` 降级，超限时 `restoreDefaultSources`、`saveAccount`、`recordPlay` 会直接抛未捕获 `QuotaExceededError`。
- **建议**：将音源脚本本体迁至 Tauri 桌面本地文件存储（或 IndexedDB），并在 `saveJSON` 中捕获配额异常给出明确提示。

### P2-14：`search.ts` QQ 账号歌单 `disstid` 用 `Number(id)` 存在大整数精度风险，且 `uin` 前缀去除区分大小写
- **位置**：`src/core/search.ts:234, 238`
- **现象**：`values.get('uin')?.replace(/^o/, '')` 漏处理大写 `O`；`disstid: Number(id)` 若遇到超过 `Number.MAX_SAFE_INTEGER` 的 64 位 ID 会丢精度（应校验或保留安全整数/原始数值序列化）。
- **建议**：改为 `replace(/^o/i, '')` 并校验 `Number.isSafeInteger`。

---

## P3（低危 / 改进建议）

### P3-01：`src-tauri/src/main.rs:87` 下载 MIME 校验区分大小写且未拦截 `application/xml`
- **位置**：`src-tauri/src/main.rs:86-89`
- **现象**：`mime.starts_with("text/") || mime.contains("json")` 未转小写，且部分对象存储（COS/OSS）出错时返回 `application/xml` 或 `application/xhtml+xml` 可能被误存为损坏音频文件。
- **建议**：先 `mime.to_ascii_lowercase()`，并拦截 `text/`、`json`、`xml`、`html`。

### P3-02：`search.ts:197` 网易云歌单补全使用旧版 GET 接口，且未校验 `detail.code`
- **位置**：`src/core/search.ts:195-199`
- **现象**：使用未加密 `GET /api/song/detail?ids=[...]`（移动端为 `POST /weapi/v3/song/detail` 批量 200 首）且不检查 `detail.code === 200`，接口限流返回错误时会被静默忽略导致歌单缺歌（假成功）。
- **建议**：校验 `detail.code === 200` 并在有登录态时对齐 `POST /weapi/v3/song/detail`。

### P3-03：`sources.ts:48` 默认音源仅单源（Gitee），缺少移动端 4 镜像回退
- **位置**：`src/core/sources.ts:48-73`
- **现象**：仅硬编码 Gitee 单个前缀；Gitee 限流或临时不可用时恢复默认源直接失败（对照 iOS `LxDefaultSources.swift:8-13` 的 4 域名健康度降级回退）。
- **建议**：同步 iOS 的多镜像候选与会话内失败降级逻辑。

### P3-04：`signing.ts:23` `weapi` 使用 `JSON.stringify(data, Object.keys(data).sort())` 对嵌套对象有丢字段隐患
- **位置**：`src/core/signing.ts:23`
- **现象**：`JSON.stringify` 第二参数传入顶层 key 数组作为 `replacer` 时，若未来 `data` 包含嵌套对象，嵌套对象中未出现在顶层的键会被静默丢弃。
- **建议**：改为递归排序键后序列化，避免 `replacer` 数组误删嵌套字段。

### P3-05：`src/core/ximalaya.ts:81-96` `xmAlbum` 末页空数组触发冗余回退请求且无页数上限
- **位置**：`src/core/ximalaya.ts:81-96`
- **现象**：`mobile/v1/album/track/` 返回空 `list` 时 `if (!box.list?.length) throw Error()` 会对每一本专辑的末页（或空专辑）多发一次 `revision/play/v1/show`；且 `for (let page = 1; ; page++)` 无最大页数上限，遇到数千集长有声书会一次性串行发上百次请求触发风控。
- **建议**：仅在 `page === 1` 或明确网络/解析失败时回退 `show` 接口，并增加合理分页上限或改为按页懒加载。
