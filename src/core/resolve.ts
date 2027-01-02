import { neteaseCookie, neteasePlayerRow } from './netease'
import { cookieFields } from './credentials'
import Spark from 'spark-md5'
import { invoke } from '@tauri-apps/api/core'
import { abortable, enc, json, native, query, validUrl, type Row } from './http'
import { bili, biliHeaders, biliPart, searchTracks } from './search'
import { gdMatches, GdLimit, maxPreviewRetryRounds, preview, PreviewOnlyError, prompt, race, ranked, type Lane } from './race'
import { listSources, probeSources, scriptAudio } from './sources'
import { kgSignature } from './signing'
import { resolveLocalAudioUrl } from './localMusic'
import type { Track, ResolvedAudio } from './types'
import { xmDirect } from './ximalaya'
import { ytDirect } from './youtube'

export type QualityLevel = '128k' | '320k' | 'flac'
export type ManualSourceTarget =
  | { kind: 'auto' }
  | { kind: 'direct' }
  | { kind: 'script'; id: string }
  | { kind: 'gd' }

export interface ManualSourceOption {
  target: ManualSourceTarget
  label: string
  kind: ManualSourceTarget['kind']
}

export function supportedQualitiesForTrack(t: Track | undefined | null): QualityLevel[] {
  if (!t) return []
  if (t.platform === 'local' || t.platform === 'ximalaya' || t.platform === 'bilibili' || t.platform === 'youtube') {
    return []
  }
  const hasEnabledScripts = listSources().some(s => s.enabled)
  if (t.platform === 'kugou' && !hasEnabledScripts) {
    const levels: QualityLevel[] = []
    if (t.raw?.hash) levels.push('128k')
    if (t.raw?.['320hash']) levels.push('320k')
    if (t.raw?.sqhash) levels.push('flac')
    return levels.length ? levels : ['128k']
  }
  return ['128k', '320k', 'flac']
}

export function listManualSourceOptions(t: Track | undefined | null): ManualSourceOption[] {
  if (!t) return []
  if (t.platform === 'local') {
    return [{ target: { kind: 'direct' }, label: '本地音乐', kind: 'direct' }]
  }
  if (t.platform === 'ximalaya') {
    return [{ target: { kind: 'direct' }, label: '喜马拉雅直连', kind: 'direct' }]
  }
  if (t.platform === 'bilibili') {
    return [{ target: { kind: 'direct' }, label: '哔哩哔哩直连', kind: 'direct' }]
  }
  if (t.platform === 'youtube') {
    return [{ target: { kind: 'direct' }, label: 'YouTube 直连', kind: 'direct' }]
  }
  const options: ManualSourceOption[] = [
    { target: { kind: 'auto' }, label: '自动竞速', kind: 'auto' },
  ]
  if (t.platform === 'netease') {
    options.push({ target: { kind: 'direct' }, label: '网易云直连', kind: 'direct' })
  } else if (t.platform === 'kugou') {
    options.push({ target: { kind: 'direct' }, label: '酷狗直连', kind: 'direct' })
  }
  for (const s of listSources()) {
    if (!s.enabled) continue
    options.push({ target: { kind: 'script', id: s.id }, label: s.name, kind: 'script' })
  }
  options.push({ target: { kind: 'gd' }, label: 'GD 音乐台', kind: 'gd' })
  return options
}

function usable(url: string) { return validUrl(url) && !prompt(url) }
function validate(audio: ResolvedAudio, excluded: Set<string>) {
  if (!usable(audio.url) || excluded.has(audio.url)) throw Error('无效音频地址')
  return audio
}
// As in Resolver.swift, an inconclusive metadata probe is never a rejection.
async function inspect(audio: ResolvedAudio, expected: number, signal: AbortSignal, background: boolean) {
  signal.throwIfAborted()
  const url = new URL(audio.url)
  if (typeof Audio === 'undefined' || expected < 60 || audio.headers ||
    (!background && (url.search || /\.m3u8?$/i.test(url.pathname)))) return audio
  const duration = await new Promise<number>(resolve => {
    const element = new Audio()
    const stop = () => {
      const n = element.duration
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      element.onloadedmetadata = element.onerror = null
      element.removeAttribute('src')
      element.load()
      resolve(n)
    }
    const timer = setTimeout(stop, background ? 2000 : 250)
    signal.addEventListener('abort', stop, { once: true })
    element.preload = 'metadata'
    element.onerror = element.onloadedmetadata = stop
    element.src = audio.url
  })
  signal.throwIfAborted()
  if (preview(expected, duration)) throw new PreviewOnlyError('音频仅提供试听', audio.url)
  return audio
}
async function netease(t: Track, q: string, signal: AbortSignal): Promise<ResolvedAudio> {
  const br = q === 'flac' ? 999000 : q === '128k' ? 128000 : 320000
  const url = 'https://music.163.com/api/song/enhance/player/url?ids=%5B' + enc(t.platformId) + '%5D&br=' + br
  const r = cookieFields(neteaseCookie()).MUSIC_U ? await neteasePlayerRow(t.platformId, q, signal)
    : (await json(url, { headers: { Referer: 'https://music.163.com/' }, timeout: 5000, signal })).data?.[0]
  if (+r?.code !== 200) throw Error('网易云未返回完整音频')
  if (r.freeTrialInfo != null || /^(1|true)$/i.test(r.isTrial) || preview(t.durationSec, r.time / 1000)) throw new PreviewOnlyError('网易云仅提供试听', usable(r.url) ? r.url : undefined)
  return { url: r.url, kind: 'direct', sourceName: '网易云', extension: r.type }
}
export function kgParams(t: Track, hash: string, quality: string, clienttime: number) {
  const dfid = '-', mid = Spark.hash(dfid)
  const params: Row = {
    album_id: t.raw?.albumId || '0', area_code: 1, hash, ssa_flag: 'is_fromtrack', version: 11430,
    page_id: 151369488, quality, album_audio_id: /^\d+$/.test(t.platformId) ? t.platformId : '0', behavior: 'play',
    pid: 2, cmd: 26, pidversion: 3001, IsFreePart: 0, cdnBackup: 1, module: '', clienttime, appid: 3116, clientver: 11440,
    dfid, mid, uuid: Spark.hash(dfid + mid), userid: 0, key: Spark.hash(hash + '57ae12eb6890223e355ccfcb74f4f34d3116' + mid + '0')
  }
  params.signature = kgSignature(params, 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA')
  return params
}
async function kugou(t: Track, q: string, signal: AbortSignal, excluded: Set<string>, expected = t.durationSec): Promise<ResolvedAudio> {
  const levels = [['flac', 'sqhash'], ['320', '320hash'], ['128', 'hash']]
  let previewUrl: string | undefined
  for (const [quality, key] of levels.slice(q === 'flac' ? 0 : q === '128k' ? 2 : 1)) {
    signal.throwIfAborted()
    const hash = t.raw?.[key]
    if (!hash) continue
    const p = kgParams(t, hash, quality, Math.floor(Date.now() / 1000))
    const r = await json('https://gateway.kugou.com/v5/url?' + query(p), {
      signal, timeout: 5000, headers: {
        'x-router': 'tracker.kugou.com', dfid: p.dfid, clienttime: String(p.clienttime), mid: p.mid,
        'User-Agent': 'Android12-1070-11440-130-0-NetMusic-wifi'
      }
    }).catch(() => null)
    if (!r || +r.status !== 1 || +r.error_code) continue
    const n = Number(r.timeLength || r.timelength)
    if (+r.is_free_part === 1 || preview(expected, n > 10000 ? n / 1000 : n)) {
      previewUrl ??= [r.url, r.backup_url].flat().find(u => usable(u))
      continue
    }
    const [url, ...backups] = [r.url, r.backup_url].flat().filter(u => usable(u) && !excluded.has(u))
    if (url) return { url, backups, kind: 'direct', sourceName: '酷狗', extension: quality === 'flac' ? 'flac' : 'mp3' }
  }
  if (previewUrl) throw new PreviewOnlyError('酷狗仅提供试听', previewUrl)
  throw Error('酷狗未返回完整音频')
}
async function biliAudio(t: Track): Promise<ResolvedAudio> {
  const { aid, bvid, cid } = await biliPart(t)
  const r = await bili('player/wbi/playurl', { cid, fnval: 16, qn: 80, fourk: 1, ...(bvid ? { bvid } : { avid: aid }) })
  const streams: Row[] = r.dash?.audio || []
  function score(url: string) {
    const host = new URL(url).hostname
    if (/(^|\.)bilivideo\.(cn|com)$/.test(host)) return host.startsWith('upos-') ? 3 : 2
    return /(^|\.)mountaintoys\.cn$/.test(host) ? 1 : 0
  }
  const urls = streams.sort((a, b) => b.bandwidth - a.bandwidth).flatMap(row =>
    [row.baseUrl || row.base_url, row.backupUrl, row.backup_url].flat().filter(usable).sort((a, b) => score(b) - score(a)))
  const [url, ...backups] = new Set(urls)
  if (!url) throw Error('没有 B 站 DASH 音频')
  return { url, backups, headers: biliHeaders, kind: 'direct', sourceName: '哔哩哔哩', extension: 'm4a' }
}
const limiter = new GdLimit()
type Checked = (audio: ResolvedAudio | Promise<ResolvedAudio>, s: AbortSignal) => Promise<ResolvedAudio>
async function gd(t: Track, signal: AbortSignal, excluded: Set<string>, checked: Checked) {
  if (!t.title.trim() || !t.artist.trim()) throw Error('缺少匹配信息')
  return Promise.any(['netease', 'joox'].map(async source => {
    async function get(params: Row) {
      signal.throwIfAborted()
      if (!limiter.acquire(performance.now())) throw Error('GD 请求达到频率限制')
      return json('https://music-api.gdstudio.xyz/api.php?' + query({ source, ...params }), { signal, timeout: 6000, redirect: false })
    }
    const rows = await get({ types: 'search', name: t.title.trim() + ' ' + t.artist.trim(), count: 10, pages: 1 }) as Row[]
    const matches = rows.filter(r => r.source === source && String(r.id ?? '').trim() && Array.isArray(r.artist) && gdMatches(t, r.name, r.artist))
    const pick = matches.find(r => r.name === t.title && r.artist.join('/') === t.artist) || matches[0]
    if (!pick) throw Error('GD 无精确匹配')
    const { url } = await get({ types: 'url', id: pick.id, br: 320 })
    // Validate inside each branch (iOS GdMusic validator): a preview from
    // one source must not discard the other source's full audio. P1-06.
    return checked({ url, kind: 'gd', sourceName: 'GD音乐台' }, signal)
  }))
}
async function first<T, V>(items: T[], limit: number, parent: AbortSignal, job: (item: T, s: AbortSignal) => Promise<V>) {
  parent.throwIfAborted()
  const local = new AbortController(), stop = () => local.abort()
  let i = 0
  parent.addEventListener('abort', stop, { once: true })
  try {
    return await abortable(Promise.any(Array.from({ length: Math.min(items.length, limit) }, async () => {
      while (i < items.length && !local.signal.aborted) {
        try { return await job(items[i++], local.signal) } catch { /* try next */ }
      }
      throw Error('候选耗尽')
    })), parent)
  } finally { stop(); parent.removeEventListener('abort', stop) }
}
const negative = new Map<string, number>()
// One GD opportunity per resolution cycle: preview-retry rounds, the
// probe-and-retry in resolveTrack, and player recover retries all share it,
// so a retry never spends GD quota twice (Android PlaybackRace). P1-06.
export interface GdAttempt { used: boolean }
interface Ledger {
  rejectedPreview: boolean
  // Cross-platform negative-cache write deferred until the whole race has
  // failed without any preview elimination (iOS !ledger.rejectedPreview).
  pendingNegative?: { key: string, ttl: number }
}
export async function resolveOnce(t: Track, quality = '320k', prefetch = false, signal?: AbortSignal, excluded = new Set<string>(), download = false, gdAttempt: GdAttempt = { used: false }): Promise<ResolvedAudio> {
  signal?.throwIfAborted()
  if (t.platform === 'local') {
    if (download) throw Error('本地音乐已在本地，无需下载')
    const local = await abortable(resolveLocalAudioUrl(t), signal)
    return { url: local.url, kind: 'local', sourceName: '本地音乐', extension: local.extension }
  }
  if (download && t.platform === 'ximalaya') throw Error('喜马拉雅仅支持在线播放，禁止下载')
  // Provider calls that take no signal are still bounded by it at this
  // boundary: aborting unblocks the caller immediately. P1-01.
  if (t.platform === 'ximalaya') return abortable(xmDirect(t), signal)
  if (t.platform === 'bilibili') return abortable(biliAudio(t), signal)
  if (t.platform === 'youtube') return abortable(ytDirect(t.platformId), signal)
  const ledger: Ledger = { rejectedPreview: false }
  const hadExcluded = excluded.size > 0
  for (let round = 0; ; round++) {
    const before = excluded.size
    try {
      return await resolveRound(t, quality, prefetch, signal, excluded, download, gdAttempt, ledger, hadExcluded)
    } catch (e) {
      if (signal?.aborted) throw e
      // Preview eliminated with a newly excluded URL: rerun the race
      // without it, at most maxPreviewRetryRounds extra rounds. P1-01.
      if (round < maxPreviewRetryRounds && ledger.rejectedPreview && excluded.size > before) continue
      if (!ledger.rejectedPreview && ledger.pendingNegative) {
        if (negative.size >= 500) negative.delete(negative.keys().next().value!)
        negative.set(ledger.pendingNegative.key, Date.now() + ledger.pendingNegative.ttl)
      }
      if (ledger.rejectedPreview) throw new PreviewOnlyError()
      throw e
    }
  }
}
async function resolveRound(t: Track, quality: string, prefetch: boolean, signal: AbortSignal | undefined, excluded: Set<string>, download: boolean, gdAttempt: GdAttempt, ledger: Ledger, hadExcluded: boolean): Promise<ResolvedAudio> {
  const scripts = listSources().filter(s => s.enabled)
  const checked: Checked = async (input, s) => {
    let audio: ResolvedAudio | undefined
    try {
      audio = await input
      if (prompt(audio.url)) throw new PreviewOnlyError('音频仅提供试听', audio.url)
      return await inspect(validate(audio, excluded), t.durationSec || 0, s, prefetch || download)
    } catch (e) {
      if (e instanceof PreviewOnlyError) {
        ledger.rejectedPreview = true
        const url = e.url || audio?.url
        if (url) excluded.add(url)
      }
      throw e
    }
  }
  const lanes: Lane[] = []
  const wy = t.platform === 'netease'
  if (wy || t.platform === 'kugou') lanes.push({
    best: 0, run: async s => ({
      priority: 0,
      audio: await checked(wy ? netease(t, quality, s) : kugou(t, quality, s, excluded), s)
    })
  })
  const imported = (track: Track, s: AbortSignal, n: number) => first(scripts, prefetch ? 1 : n, s, async (script, child) =>
    checked(scriptAudio(script, track, quality, child, n === 4), child))
  if (scripts.length) lanes.push({ best: wy ? 2 : 1, run: async s => ({ priority: wy ? 2 : 1, audio: await imported(t, s, 3) }) })
  const key = JSON.stringify([t.id, t.title, t.artist, quality, scripts.map(x => x.id).sort()])
  if (excluded.size || prefetch || (negative.get(key) || 0) <= Date.now()) lanes.push({
    best: 1, run: async signal => {
      const order = (['kugou', 'kuwo', 'netease', 'migu'] as const).filter(p => p !== t.platform && (p === 'kugou' || scripts.length))
      let failed = false
      const groups = await Promise.all(order.map(async p => {
        try { return ranked(t, await abortable(searchTracks(p, t.title + ' ' + t.artist, 1, false), signal)) }
        catch (e) {
          if (signal.aborted) throw e
          failed = true; return []
        }
      }))
      const candidates = [0, 1, 2].flatMap(i => groups.flatMap(group => group[i] || []))
      try {
        return await first(candidates, prefetch ? 1 : 4, signal, async ({ track, exact }, s) => {
          let audio: ResolvedAudio | undefined
          if (track.platform === 'kugou') {
            const timeout = AbortSignal.timeout(10000)
            audio = await checked(kugou(track, quality, AbortSignal.any([timeout, s]), excluded, t.durationSec), s).catch(() => undefined)
          }
          audio ??= await imported(track, s, 4)
          return { priority: exact ? 1 as const : 2 as const, audio: { ...audio, kind: 'cross' as const } }
        })
      } catch (e) {
        // Defer the negative-cache write: a preview elimination anywhere
        // in this race (possibly in another lane) must suppress it.
        if (!signal.aborted && !prefetch && !hadExcluded && !ledger.rejectedPreview) {
          ledger.pendingNegative = { key, ttl: !failed && !candidates.length ? 300000 : 60000 }
        }
        throw e
      }
    }
  })
  return race(lanes, prefetch ? undefined : async s => {
    if (gdAttempt.used) throw Error('GD 本次解析已尝试')
    gdAttempt.used = true
    return gd(t, s, excluded, checked)
  }, signal)
}
export function resetNegativeCache() { negative.clear() }
export const canProbe = (t: Track) => !['bilibili', 'youtube', 'ximalaya', 'local'].includes(t.platform) && listSources().length > 0

export async function resolveFromSource(
  t: Track,
  target: ManualSourceTarget,
  quality: string = '320k',
  signal?: AbortSignal,
): Promise<ResolvedAudio> {
  signal?.throwIfAborted()
  if (target.kind === 'auto') {
    return resolveOnce(t, quality, false, signal)
  }
  if (t.platform === 'local') {
    if (target.kind !== 'direct') {
      throw Error('本地音乐不支持切换到在线音源')
    }
    const local = await abortable(resolveLocalAudioUrl(t), signal)
    return { url: local.url, kind: 'local', sourceName: '本地音乐', extension: local.extension }
  }
  const s = signal ?? new AbortController().signal
  const excluded = new Set<string>()
  const checked: Checked = async (input, sig) => {
    const audio = await input
    if (prompt(audio.url)) throw new PreviewOnlyError('音频仅提供试听', audio.url)
    return inspect(validate(audio, excluded), t.durationSec || 0, sig, false)
  }
  if (target.kind === 'direct') {
    if (t.platform === 'ximalaya') return abortable(xmDirect(t), signal)
    if (t.platform === 'bilibili') return abortable(biliAudio(t), signal)
    if (t.platform === 'youtube') return abortable(ytDirect(t.platformId), signal)
    if (t.platform === 'netease') return checked(netease(t, quality, s), s)
    if (t.platform === 'kugou') return checked(kugou(t, quality, s, excluded), s)
    throw Error('该平台不支持直连解析，请选择自定义音源或自动竞速')
  }
  if (target.kind === 'script') {
    const script = listSources().find(item => item.id === target.id)
    if (!script) throw Error('指定的自定义音源不存在或已删除')
    return checked(scriptAudio(script, t, quality, s, false), s)
  }
  if (target.kind === 'gd') {
    if (['ximalaya', 'bilibili', 'youtube'].includes(t.platform)) {
      throw Error('该平台曲目不支持 GD 音乐台解析')
    }
    return gd(t, s, excluded, checked)
  }
  throw Error('未知音源目标')
}

export async function resolveTrack(t: Track, quality = '320k'): Promise<ResolvedAudio> {
  const gdAttempt: GdAttempt = { used: false }
  try { return await resolveOnce(t, quality, false, undefined, new Set(), false, gdAttempt) }
  catch (e) {
    if (!canProbe(t)) throw e
    await probeSources()
    negative.clear()
    return resolveOnce(t, quality, false, undefined, new Set(), false, gdAttempt)
  }
}
const downloads = new Map<string, { controller: AbortController, sending: boolean }>()

export async function downloadTrack(t: Track, quality = '320k', transferId: string = crypto.randomUUID()): Promise<string> {
  if (t.platform === 'local') throw Error('本地音乐已在本地，无需下载')
  if (t.platform === 'ximalaya') throw Error('喜马拉雅仅支持在线播放，禁止下载')
  if (!native()) throw Error('网页预览不支持下载，请使用桌面端')
  if (!transferId || downloads.has(transferId)) throw Error('下载编号无效或重复')
  const task = { controller: new AbortController(), sending: false }
  downloads.set(transferId, task)
  try {
    const signal = task.controller.signal
    const a = await abortable(resolveOnce(t, quality, false, signal, new Set(), true), signal)
    signal.throwIfAborted()
    const guessed = a.extension || new URL(a.url).pathname.split('.').pop() || ''
    const ext = /^(mp3|flac|m4a|aac|ogg|webm|wav|opus|mp4)$/i.test(guessed) ? guessed : 'mp3'
    task.sending = true
    const path = await invoke<string>('download_file', { transferId, url: a.url, headers: a.headers || {}, name: t.artist + ' - ' + t.title + '.' + ext })
    if (!path?.trim()) throw Error('下载未返回文件路径')
    return path
  } finally { downloads.delete(transferId) }
}

export async function cancelDownload(transferId: string) {
  const task = downloads.get(transferId)
  if (!task) throw Error('下载不存在或已结束')
  if (task.sending) await invoke<void>('cancel_download', { transferId })
  else task.controller.abort(Error('下载已取消'))
}
export async function openDownloadDirectory() {
  if (!native()) throw Error('请在桌面端打开下载目录')
  await invoke<void>('open_download_directory')
}
