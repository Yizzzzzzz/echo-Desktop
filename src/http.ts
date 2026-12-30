import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Fields, Platform, Resolved, Song } from './types'
import { asBase64, fromBase64, isHttp } from './utils'

export interface RequestOptions {
  method?: string
  headers?: Fields
  body?: string
  bodyBase64?: string
  timeoutMs?: number
  followRedirects?: boolean
}
export interface Reply {
  status: number
  headers: Fields
  setCookies: string[]
  bodyText: string
  bodyBase64: string
  finalUrl: string
}

export const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const origins: Record<Platform, string> = {
  kugou: 'https://www.kugou.com', kuwo: 'https://www.kuwo.cn', netease: 'https://music.163.com',
  bilibili: 'https://www.bilibili.com', migu: 'https://music.migu.cn', qq: 'https://y.qq.com',
  ximalaya: 'https://www.ximalaya.com', youtube: 'https://www.youtube.com',
}
export function platformHeaders(platform: Platform, cookie = ''): Fields {
  const origin = origins[platform]
  return {
    'User-Agent': platform === 'ximalaya'
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' : ua,
    Referer: origin + '/', Accept: 'application/json, text/plain, */*',
    ...(['bilibili', 'qq', 'youtube'].includes(platform) ? { Origin: origin } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

export function parseSetCookies(lines: string[]): Fields {
  const jar: Fields = Object.create(null)
  for (const line of lines) {
    // Expires 的日期里也有逗号，仅在下一个 name= 前拆分。
    for (const item of line.split(/,(?=\s*[^=;,\s]+=)/)) {
      const [first, ...attributes] = item.split(';')
      const sep = first.indexOf('=')
      const name = first.slice(0, sep).trim()
      if (sep < 1 || !name) continue
      const expiry = attributes.find(s => /^\s*expires=/i.test(s))
      const age = attributes.find(s => /^\s*max-age=/i.test(s))
      const expired = age ? Number(age.split('=')[1]) <= 0 : expiry && Date.parse(expiry.split('=')[1]) <= Date.now()
      jar[name] = expired ? '' : first.slice(sep + 1).trim()
    }
  }
  return jar
}
export function parseCookieHeader(line: string) {
  return parseSetCookies(line.split(/[;\n]/).filter(s => !/^\s*(path|domain|expires|max-age|samesite|priority)=/i.test(s)))
}
export function mergeCookies(...parts: Fields[]): Fields {
  const result: Fields = Object.assign(Object.create(null), ...parts)
  for (const name in result) if (!result[name]) delete result[name]
  return result
}
export function cookieHeader(jar: Fields) {
  return Object.entries(jar).filter(([, v]) => v).map(([k, v]) => k + '=' + v).join('; ')
}

export async function request(url: string, options: RequestOptions = {}): Promise<Reply> {
  if (!isHttp(url)) throw new Error('仅支持 HTTP 或 HTTPS 地址')
  const input = { method: 'GET', headers: {}, timeoutMs: 15000, followRedirects: false, ...options, url }
  if (isTauri()) {
    try { return await invoke<Reply>('http_request', { input }) }
    catch { throw new Error('网络请求失败，请检查连接或稍后重试') }
  }
  // 浏览器预览受 CORS 及 Cookie、Referer 等受限请求头约束。
  try {
    const res = await fetch(url, {
      method: input.method, headers: input.headers,
      body: input.bodyBase64 ? fromBase64(input.bodyBase64).buffer : input.body,
      signal: AbortSignal.timeout(input.timeoutMs),
      redirect: input.followRedirects ? 'follow' : 'manual',
    })
    const bytes = new Uint8Array(await res.arrayBuffer())
    return {
      status: res.status, headers: Object.fromEntries(res.headers),
      setCookies: res.headers.getSetCookie?.() ?? [], finalUrl: res.url,
      bodyText: new TextDecoder().decode(bytes), bodyBase64: asBase64(bytes),
    }
  } catch { throw new Error('浏览器请求受限或超时，请在桌面端重试') }
}

export function readJson(response: Reply) {
  if (response.status < 200 || response.status >= 300) throw new Error('平台响应异常（HTTP ' + response.status + '）')
  try { return JSON.parse(response.bodyText) }
  catch { throw new Error('平台未返回有效的 JSON 数据') }
}
export async function getJson(url: string, headers: Fields, options: RequestOptions = {}) {
  return readJson(await request(url, { headers, followRedirects: true, ...options }))
}
export function postForm(url: string, fields: Fields, headers: Fields) {
  return request(url, {
    method: 'POST', body: new URLSearchParams(fields).toString(),
    headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
  })
}
export function postJson(url: string, body: unknown, headers: Fields) {
  return request(url, {
    method: 'POST', body: JSON.stringify(body),
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
  })
}
export function download(song: Song, audio: Resolved) {
  if (song.platform === 'ximalaya') throw new Error('喜马拉雅仅支持在线播放')
  if (!isTauri()) throw new Error('请在 Echo 桌面端下载')
  const ext = audio.extension || new URL(audio.url).pathname.match(/\.(mp3|flac|m4a|aac|ogg|wav|webm|opus)$/i)?.[1] || 'mp3'
  return invoke<string>('download_file', { input: {
    url: audio.url, headers: audio.headers || {}, source: song.platform,
    fileName: `${song.artist} - ${song.title}.${ext}`,
  } })
}
