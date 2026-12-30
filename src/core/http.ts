import { invoke } from '@tauri-apps/api/core'
import type { Fields } from './types'

// Dynamic fields are confined to provider payloads at the wire boundary.
export type Row = Record<string, any>
export interface RequestOptions {
  method?: string, headers?: Fields, body?: string, timeout?: number, binary?: boolean,
  redirect?: boolean, script?: boolean, signal?: AbortSignal
}
export interface Reply { status: number, body: string, headers: Fields, cookies: string[] }
export const native = () => '__TAURI_INTERNALS__' in globalThis
export const mobile = 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
export const desktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
export const enc = (x: unknown) => encodeURIComponent(String(x)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
export const query = (data: Row) => Object.keys(data).sort().map(k => enc(k) + '=' + enc(data[k])).join('&')
export const form = { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }
export function validUrl(s: string) {
  try {
    const u = new URL(s)
    return /^https?:$/.test(u.protocol) && !u.username && !u.password
  } catch { return false }
}
export function base64(input: Uint8Array) {
  let s = ''
  for (let i = 0; i < input.length; i += 8192) s += String.fromCharCode(...input.subarray(i, i + 8192))
  return btoa(s)
}
export const bytes = (v: string) => Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
export async function aes(text: string, secret: string, iv: string) {
  const utf = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', utf.encode(secret), 'AES-CBC', false, ['encrypt'])
  return base64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: utf.encode(iv) }, key, utf.encode(text))))
}
// Reject as soon as `signal` aborts, even when the underlying work (a Tauri
// invoke, or a provider call that takes no signal) cannot be interrupted.
// The underlying request may still finish in the background; callers are
// never blocked on it. P0-03.
export function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? Error('已取消'))
    signal.addEventListener('abort', abort, { once: true })
    work.then(
      value => { signal.removeEventListener('abort', abort); resolve(value) },
      error => { signal.removeEventListener('abort', abort); reject(error) }
    )
  })
}
export async function request(url: string, opts: RequestOptions = {}): Promise<Reply> {
  if (!validUrl(url)) throw Error('无效的 HTTP 地址')
  const { signal, ...options } = opts
  signal?.throwIfAborted()
  const headers = { 'User-Agent': mobile, ...opts.headers }
  if (native()) {
    // Race the invoke against abort: Rust keeps running, but race
    // cancellation and AbortSignal.timeout() unblock the caller at once.
    return abortable(invoke<Reply>('http_request', { request: { url, ...options, headers } }), signal)
  }
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort)
  const timer = setTimeout(abort, opts.timeout || 15000)
  try {
    const r = await fetch(url, {
      method: opts.method, headers, body: opts.body, cache: 'no-store', credentials: 'omit',
      redirect: opts.redirect === false ? 'manual' : 'follow', signal: controller.signal
    })
    return {
      status: r.status, headers: Object.fromEntries(r.headers), cookies: [],
      body: opts.binary ? base64(new Uint8Array(await r.arrayBuffer())) : await r.text()
    }
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e
    throw Error('网页预览网络请求失败，跨域及自定义请求头需要桌面端')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
export function parse(body: string, url = ''): Row {
  if (url.includes('.qq.com/') && !body.trimStart().startsWith('[')) body = body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)
  try { return JSON.parse(body) }
  catch {
    if (url.includes('search.kuwo.cn/')) return JSON.parse(body.replace(/'/g, '"'))
    throw Error('平台响应格式异常')
  }
}
export async function json(url: string, opts?: RequestOptions): Promise<Row> {
  const r = await request(url, opts)
  if (r.status < 200 || r.status >= 300) throw Error('HTTP ' + r.status)
  return parse(r.body, url)
}
export const postJSON = (url: string, data: Row, headers: Fields = {}) => json(url, {
  method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', ...headers }
})
export const clean = (v: unknown) => String(v ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim()
export const cover = (v: unknown) => clean(v).replace(/^(?:http:)?\/\//, 'https://').replace('{size}', '400') || undefined
export const duration = (v: unknown) => String(v ?? '').split(':').reduce((n, s) => n * 60 + Number(s), 0) || undefined
export function fields(row: Row): Fields {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)]))
}
export function unique<T extends { id: string }>(rows: T[]) {
  return Array.from(new Map(rows.map(r => [r.id, r])).values())
}
