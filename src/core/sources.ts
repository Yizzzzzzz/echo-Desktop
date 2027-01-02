import Spark from 'spark-md5'
import type { Track, SourceScript, Probe, ResolvedAudio } from './types'
import { enc, fields, form, json, query, request, validUrl, type Row } from './http'
import { loadJSON, saveJSON } from './store'

export const listSources = () => loadJSON<SourceScript[]>('sources', [])
const listeners = new Set<(items: SourceScript[]) => void>()
export function onSourcesChanged(listener: (items: SourceScript[]) => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function save(items: SourceScript[]) {
  saveJSON('sources', items)
  for (const listener of listeners) listener(items)
  return items
}
export function deleteSources(ids: string[]) {
  const removed = new Set(ids)
  return save(listSources().filter(s => !removed.has(s.id)))
}
export function setSourceEnabled(id: string, enabled: boolean) {
  const current = listSources()
  if (!current.some(s => s.id === id)) throw Error('音源已不存在')
  save(current.map(s => s.id === id ? { ...s, enabled, autoDisabled: false } : s))
}
function metadata(text: string) {
  const get = (key: string) => text.match(new RegExp('@' + key + '\\s+([^\\r\\n*]+)'))?.[1].trim() || ''
  return { name: get('name'), description: get('description'), version: get('version'), author: get('author'), homepage: get('homepage'), rawScript: text }
}
function source(text: string, origin: string, fallback: string): SourceScript {
  if (new TextEncoder().encode(text).length > 2 * 1024 * 1024) throw Error('脚本超过 2 MB')
  const normalized = text.replace(/\\u006c\\u0078|\\x6c\\x78/gi, 'lx')
  if (/^\s*[<{]/.test(text) || !/\blx\b/.test(normalized) || !/inited|EVENT_NAMES/.test(text)) throw Error('无效的 LX 音源脚本')
  const id = Spark.hash(origin || text)
  return { id, name: metadata(text).name || fallback || id.slice(0, 8), text, origin, enabled: true }
}
async function read(url: string) {
  const r = await request(url, { script: true })
  if (r.status !== 200) throw Error('下载音源失败 HTTP ' + r.status)
  return r.body
}
export async function importSource(textOrUrl: string) {
  const value = textOrUrl.trim()
  const url = /^https?:\/\/\S+$/i.test(value) && validUrl(value) ? value : ''
  const item = source(url ? await read(url) : value, url, url.split('/').pop() || '')
  const old = listSources()
  const found = old.find(s => s.id === item.id || s.text === item.text)
  if (found) {
    item.id = found.id
    item.enabled = found.enabled
    item.autoDisabled = found.autoDisabled
  }
  save([...old.filter(s => s.id !== item.id), item])
  return item
}
const base = 'https://gitee.com/a269180/echo-public/raw/master/sources/'
const defaults = 'changqing doubao feichangdao fish flower grass helloworld huanyin huibq hyw jiexiang juhe qdy qingliang suyin xinghai xinglan yuningxi'.split(' ')
export function directories(entries: Row[]) {
  return [...new Set(entries.filter(r => r.type === 'dir' && typeof r.name === 'string' && r.name.trim() &&
    !/^(?:\.|\.\.)$|[\/\\]/.test(r.name)).map(r => String(r.name)))].sort()
}
async function pool<T>(items: T[], task: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (next < items.length) await task(items[next++])
  }))
}
export async function restoreDefaultSources() {
  const names = await json('https://gitee.com/api/v5/repos/a269180/echo-public/contents/sources?ref=master')
    .then(r => directories(r as Row[])).catch(() => [])
  const slugs = names.length ? names : defaults
  const loaded = new Map<string, SourceScript>()
  await pool(slugs, async slug => {
    const url = base + enc(slug) + '/latest.js'
    try { loaded.set(slug, source(await read(url), url, slug)) } catch { /* keep existing copy */ }
  })
  if (!loaded.size) throw Error('未能获取默认音源，已保留现有脚本')
  const merge = new Map(listSources().map(s => [s.id, s]))
  for (const slug of slugs) {
    const item = loaded.get(slug)
    if (item) {
      const current = merge.get(item.id)
      if (current?.text !== item.text) merge.set(item.id, { ...item, enabled: current?.enabled ?? true, autoDisabled: current?.autoDisabled })
    }
  }
  return save([...merge.values()])
}
export function musicInfo(t: Track): Row {
  const r = t.raw || {}, types: Row[] = []
  const source = ({ kugou: 'kg', kuwo: 'kw', netease: 'wy', qq: 'tx', migu: 'mg', ximalaya: 'xm', bilibili: 'bilibili', youtube: 'youtube', local: 'local' })[t.platform]
  const add = (type: string, hash?: string) => types.push(hash ? { type, hash } : { type })
  if (source === 'kg') {
    add('128k', r.hash)
    if (r['320hash']) add('320k', r['320hash'])
    if (r.sqhash) add('flac', r.sqhash)
  } else if (source === 'kw') {
    if (/bitrate:2000|format:flac/.test(r.N_MINFO)) add('flac')
    if (/bitrate:320/.test(r.N_MINFO)) add('320k')
    if (/bitrate:128/.test(r.N_MINFO)) add('128k')
  } else if (source === 'mg') {
    if (/LQ|PQ/.test(r.formats)) add('128k')
    if (/HQ/.test(r.formats)) add('320k')
    if (/SQ/.test(r.formats)) add('flac')
  } else if (source === 'wy' || source === 'tx') for (const q of ['128k', '320k', 'flac']) add(q)
  if (!types.length) add('128k')
  const n = Math.floor(t.durationSec || 0)
  const info: Row = {
    source, name: t.title, singer: t.artist, songmid: t.platformId, albumName: t.album || '', albumId: r.albumId || '',
    img: t.cover || '', types, _types: Object.fromEntries(types.map(v => [v.type, v])), typeUrl: {},
    interval: n ? Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0') : ''
  }
  if (source === 'tx' && r.id) info.songId = r.id
  for (const key of ['hash', 'copyrightId', 'contentId', 'strMediaMid']) if (r[key]) info[key] = r[key]
  return info
}
async function workerHttp(url: string, options: Row, signal: AbortSignal) {
  const headers = fields(options.headers || {})
  const requested = String(options.method || 'GET').toUpperCase()
  const method = ['POST', 'PUT', 'PATCH'].includes(requested) ? requested : 'GET'
  let body = options.body
  if (options.form) { body = query(options.form); Object.assign(headers, form) }
  else if (body != null) {
    if (typeof body !== 'string') body = JSON.stringify(body)
    if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json; charset=utf-8'
  }
  return request(url, {
    script: true, method, headers, body: ['GET', 'HEAD'].includes(method) ? undefined : body,
    timeout: Math.min(Number(options.timeout) || 5000, 5000), signal
  })
}
function execute(s: SourceScript, t?: Track, quality?: string, signal?: AbortSignal): Promise<Row> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const worker = new Worker(new URL('./lx.worker.ts', import.meta.url), { type: 'module' })
    const pending = new Map<number, AbortController>()
    const finish = (error?: Error, result?: Row) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      for (const controller of pending.values()) controller.abort()
      worker.terminate()
      if (error) reject(error)
      else resolve(result!)
    }
    const abort = () => finish(Error('已取消'))
    const timer = setTimeout(() => finish(Error('音源超时')), 5000)
    signal?.addEventListener('abort', abort, { once: true })
    worker.onerror = e => finish(Error(e.message || 'Worker 启动失败'))
    worker.onmessage = ({ data }) => {
      const { id, tag } = data
      if (tag === 'done') return finish(undefined, data)
      if (tag === 'failure') return finish(Error(data.message))
      if (tag === 'cancel') return pending.get(id)?.abort()
      if (tag !== 'http') return
      const controller = new AbortController()
      pending.set(id, controller)
      workerHttp(data.url, data.options, controller.signal).then(reply => worker.postMessage({ id, reply }),
        e => worker.postMessage({ id, error: String(e) })).finally(() => pending.delete(id))
    }
    worker.postMessage({ tag: 'start', text: s.text, metadata: metadata(s.text), musicInfo: t ? musicInfo(t) : undefined, quality })
  })
}
// Resolver.ScriptLane shares four worker slots across all playback attempts.
// A queued request starts its five-second timer only after it has a slot.
type Ticket = () => void
const regular: Ticket[] = [], cross: Ticket[] = []
let occupied = 0, burst = 0
function grant() {
  while (occupied < 4 && (regular.length || cross.length)) {
    const preferCross = cross.length && (!regular.length || burst < 3)
    burst = preferCross && regular.length ? burst + 1 : 0
    occupied++
    const start = (preferCross ? cross : regular).shift()!
    start()
  }
  if (occupied < 4) burst = 0
}
function acquire(isCross: boolean, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const queue = isCross ? cross : regular
    const cancel = () => {
      const index = queue.indexOf(start)
      if (index >= 0) queue.splice(index, 1)
      reject(signal.reason)
    }
    const start = () => { signal.removeEventListener('abort', cancel); resolve() }
    signal.addEventListener('abort', cancel, { once: true })
    queue.push(start)
    grant()
  })
}
export async function scriptAudio(s: SourceScript, t: Track, quality: string, signal: AbortSignal, isCross = false): Promise<ResolvedAudio> {
  await acquire(isCross, signal)
  try {
    const { result: r } = await execute(s, t, quality, signal)
    if (!r || !validUrl(r.url) || r.freeTrialInfo || [r.isTrial, r.isPreview, r.is_free_part, r.restricted].some(x => /^(true|1)$/i.test(String(x)))) throw Error('音源未返回完整音频')
    const headers = fields(r.headers || {})
    for (const key in headers) if (key.toLowerCase() === 'cookie') delete headers[key]
    return { url: r.url, sourceName: s.name, kind: 'import', headers: Object.keys(headers).length ? headers : undefined, extension: r.extension }
  } finally {
    occupied--
    grant()
  }
}
export function applyProbes(items: SourceScript[], results: Map<string, Probe>) {
  // Anti-mass-disable (iOS LxProbeDecision): auto-disabling failures is only
  // allowed when at least one source probed available and will end up enabled
  // (already enabled, or auto-disabled and about to recover). Offline / DNS
  // failures report 'unavailable', not 'timeout', so an all-failed round of any
  // mix — or one whose only available source was manually switched off — must
  // preserve every enabled flag and the existing order.
  const manualOff = (s: SourceScript) => !s.enabled && !s.autoDisabled
  const hasUsableEnabled = items.some(s => results.get(s.id)?.status === 'available' && !manualOff(s))
  const updated = items.map(s => {
    const probe = results.get(s.id)
    if (!probe) return s
    if (!hasUsableEnabled || manualOff(s)) return { ...s, probe }
    const enabled = probe.status === 'available'
    return { ...s, probe, enabled, autoDisabled: !enabled }
  })
  if (!hasUsableEnabled) return updated
  const score = (s: SourceScript) => s.probe?.status === 'available' ? s.probe.elapsedMs : Infinity
  return updated.sort((a, b) => score(a) - score(b))
}
async function probeAll() {
  const items = listSources(), results = new Map<string, Probe>()
  await pool(items, async s => {
    const start = Date.now()
    try {
      const { platforms } = await execute(s)
      results.set(s.id, { status: 'available', elapsedMs: Date.now() - start, platforms: platforms.map((v: string) => v.toUpperCase()).sort() })
    } catch (e) {
      results.set(s.id, { status: String(e).includes('超时') ? 'timeout' : 'unavailable', elapsedMs: Date.now() - start, platforms: [], message: String(e) })
    }
  })
  const current = listSources()
  for (const item of current) if (!items.some(s => s.id === item.id && s.text === item.text)) results.delete(item.id)
  return save(applyProbes(current, results))
}
let probing: Promise<SourceScript[]> | undefined
export function probeSources() {
  return probing ??= probeAll().finally(() => { probing = undefined })
}
