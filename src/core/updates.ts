import { version } from '../../package.json'
import { request } from './http'

export const currentVersion = version
export const updateUrl = 'https://43.226.36.54/echo/pc/latest-pc.json'

function validDownloadUrl(value: unknown): boolean {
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
