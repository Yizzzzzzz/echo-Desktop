# Echo PC

Echo 的原创桌面客户端，一期面向 Windows，版本 0.1.0。界面和桌面实现从空仓库编写，平台请求参数、协议常量和扫码状态参考自有 Echo iOS 和 Android 移动端，使用 TypeScript 重新实现。没有引入 NeriPlayer-Desktop 的源码或资源。

## 可以做什么

- 在顶部搜索框输入关键词或按 Ctrl K，切换酷狗、酷我、网易云、哔哩哔哩、咪咕、QQ 音乐、喜马拉雅、YouTube 和全部。跨平台搜索分别加载和报错。首页热词是内置的快捷搜索词。
- 管理喜欢、最近 100 条播放记录、本地歌单和队列。支持播放全部、进度拖动、音量调节、顺序、随机和单曲循环。听歌统计包含实际播放次数、累计分钟、七日播放次数及最常听歌曲。
- 在设置里管理五个平台的扫码会话和 YouTube Cookie，选择优先音质、管理 LX 音源。播放失败后会探测音源并自动重试一次。
- 支持下载有权保存的音频到系统下载目录下的 Echo 文件夹，重名时自动编号。请遵守各平台使用条款和相关权利限制。
- **喜马拉雅只用于在线播放**。Echo 只保存曲目元数据和续播时间，不建立音频缓存，不提供下载。前端和 Rust 下载命令均拒绝喜马拉雅来源。WebView 播放过程中的内部缓冲由系统管理。
- 一起听提供本地创建和加入房间的界面，显示本机成员和当前歌曲，保存服务器配置。同步协议尚未接入，房间码无法用于跨设备联机。

## 开发

建议使用 Node.js 20.19 以上的 20.x 或 Node.js 24 和 npm。Windows 桌面开发还需要 Rust stable（MSVC）、Visual Studio C++ 构建工具、Windows SDK 和 WebView2。

```sh
npm install
npm run dev
```

浏览器预览使用 Vite 的 1420 端口。浏览器 fetch 受 CORS、重定向、请求头和 Set-Cookie 限制。平台登录、下载和带 Cookie 的请求应在 Tauri 桌面环境验证。关闭已运行的 Vite 开发服务器后启动桌面端。

```sh
npm run tauri dev
```

```sh
npm test
npm run build
npm run tauri build
```

前两条分别运行 Vitest 和前端类型检查、Vite 构建。最后一条生成 Windows NSIS 安装程序，输出在 `src-tauri/target/release/bundle/nsis/`。

## Windows 手动打包

在 GitHub Actions 选择 **Echo Windows**，点击 **Run workflow**，选定分支并启动。工作流仅手动触发，使用 Node 20 和 Rust stable，执行 npm ci、单测和 Tauri 构建。成功后下载 **Echo-Windows-NSIS**，保留 7 天。若源码未带 package-lock.json，工作流会先生成临时锁文件。此时依赖版本可能随构建日期变化。

## 音源与本地数据

首次需要酷我、咪咕或直链不可用时，可在设置的自定义音源区点击“恢复默认音源”。应用从 Gitee 的 a269180/echo-public 仓库查询 sources 目录，依次使用各子目录的 latest.js，保留用户导入项。部分文件获取失败时仅替换为本次成功的默认项，全失败时保留旧列表。

- 粘贴导入会保存脚本全文。探测会重新运行包括停用项在内的所有脚本，按初始化时声明的平台自动启停。探测不验证每首歌的实际可播放性。
- 每次探测或解析启动单独的 Web Worker，8 秒超时。脚本可通过网络桥发送请求，只应使用可信脚本。当前提供 LX 事件、请求、缓冲区和 MD5 等基础接口，依赖其他扩展的脚本可能无法运行。
- 歌单、队列、统计、设置、续播进度、音源和平台登录凭据保存在当前 WebView 的 localStorage。**Cookie 为明文**，属于一期实现的取舍。请避免在共享电脑登录，退出会移除本机保存的该平台凭据。YouTube 的粘贴操作仅保存 Cookie，未验证其有效性。

## 已知限制与验证范围

- 五个平台的扫码登录尚未真机验证。二维码过期后停止轮询，需手动刷新。网易云使用普通 /api/login/qrcode/unikey 和 /api/login/qrcode/client/login 路径，未接入移动端 WEAPI 和设备验证流程，可能被平台拒绝。QQ 包括扫码、check_sig、OAuth 授权和 musicu 登录交换。
- 平台接口、音质、账号权限和风控规则会影响结果，未逐个平台实测搜索、播放、下载或默认音源。B 站优先选最高码率 DASH 音频。HTML audio 无法强制附带自定义 Referer，CDN 可能拒绝直连，Rust 媒体代理待接入。
- YouTube 仅尝试 Innertube 返回的无 signatureCipher 的音频直链。需要 PO Token、额外签名或浏览器验证的内容可能无法播放或下载。
- 本次编写环境没有 Cargo，npm 仓库访问也受限。尚未完成正式 Vitest、Vue 类型检查、Vite 构建、Rust 编译或 Windows 安装测试。模拟响应与固定测试向量不能代表线上服务的可用性。
