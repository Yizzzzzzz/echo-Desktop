import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { version } from '../../package.json'
import { native, request } from './http'
import { loadJSON, saveJSON } from './store'

export const currentVersion = version
export const updateUrl = 'https://43.226.36.54/echo/pc/latest-pc.json'
export const IGNORED_UPDATE_VERSION_KEY = 'echo.pc.ignoredUpdateVersion.v1'
export const UPDATE_PROGRESS_EVENT = 'update-download-progress'

export function validDownloadUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !/^https:\/\/43\.226\.36\.54(?::443)?(?:[/?#]|$)/i.test(value)) return false
  try {
    const url = new URL(value)
    return url.origin === new URL(updateUrl).origin && !url.username && !url.password
  } catch { return false }
}

export interface PcUpdate {
  version: string
  versionCode: number
  downloadUrl: string
  notes: string
  publishedAt: string
  sha256?: string
}

export interface UpdateDownloadProgress {
  phase: 'downloading' | 'verifying' | 'launching'
  downloadedBytes: number
  totalBytes: number | null
  percent: number | null
}

function parts(value: string) {
  if (typeof value === 'string' && /^v?\d+\.\d+\.\d+$/.test(value)) {
    const numbers = value.replace(/^v/, '').split('.').map(Number)
    if (numbers.every(Number.isSafeInteger)) return numbers
  }
  throw Error('版本号格式异常')
}

export function compareVersions(left: string, right: string): number {
  const a = parts(left), b = parts(right)
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return Math.sign(a[i] - b[i])
  }
  return 0
}

export function getIgnoredUpdateVersion(): string | null {
  const raw = loadJSON<unknown>(IGNORED_UPDATE_VERSION_KEY, null)
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

export function setIgnoredUpdateVersion(ver: string | null): void {
  saveJSON(IGNORED_UPDATE_VERSION_KEY, ver && ver.trim() ? ver.trim() : null)
}

export function shouldPromptUpdate(update: PcUpdate | null, ignoredVersion: string | null = getIgnoredUpdateVersion()): boolean {
  if (!update) return false
  if (ignoredVersion && update.version === ignoredVersion) return false
  return true
}

export async function checkUpdate(): Promise<PcUpdate | null> {
  const { status, body } = await request(updateUrl, { redirect: false })
  if (status !== 200) throw Error('HTTP ' + status)
  let data: PcUpdate
  try {
    data = JSON.parse(body)
  } catch {
    throw Error('更新清单不是有效的 JSON')
  }
  if (!data || !Number.isSafeInteger(data.versionCode) || data.versionCode < 0 ||
      !validDownloadUrl(data.downloadUrl) || typeof data.notes !== 'string' ||
      typeof data.publishedAt !== 'string' || !Number.isFinite(Date.parse(data.publishedAt)) ||
      (data.sha256 !== undefined && (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(data.sha256)))) {
    throw Error('更新清单字段异常')
  }
  return compareVersions(data.version, currentVersion) > 0 ? data : null
}

/** 启动静默检查更新：有未忽略的新版本才返回，任意网络或格式错误静默返回 null */
export async function checkStartupUpdate(): Promise<PcUpdate | null> {
  try {
    const update = await checkUpdate()
    return shouldPromptUpdate(update) ? update : null
  } catch {
    return null
  }
}

/** 应用内流式下载安装包 + SHA-256 校验 + 拉起安装程序并退出应用（仅桌面端可用，绝不走浏览器下载） */
export async function startInAppUpdate(
  update: PcUpdate,
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<string> {
  if (!validDownloadUrl(update.downloadUrl)) {
    throw Error('下载域名不在白名单内，仅允许三丰云 (43.226.36.54) 的 HTTPS 更新链接')
  }
  if (!update.sha256 || !/^[a-f0-9]{64}$/i.test(update.sha256)) {
    throw Error('更新清单缺少有效的 SHA-256 校验值，无法安全安装')
  }
  if (!native()) {
    throw Error('应用内更新仅在桌面端可用，请在桌面客户端中执行更新')
  }

  let unlisten: UnlistenFn | undefined
  if (onProgress) {
    try {
      unlisten = await listen<UpdateDownloadProgress>(UPDATE_PROGRESS_EVENT, (event) => {
        if (event.payload) onProgress(event.payload)
      })
    } catch {
      // 进度事件订阅失败不阻断下载本身
    }
  }

  try {
    return await invoke<string>('download_and_install_update', {
      url: update.downloadUrl,
      version: update.version,
      sha256: update.sha256,
    })
  } finally {
    unlisten?.()
  }
}

export async function cancelInAppUpdate(): Promise<void> {
  if (!native()) return
  await invoke('cancel_update_download')
}
