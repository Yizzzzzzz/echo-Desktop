import Spark from 'spark-md5'
import { invoke } from '@tauri-apps/api/core'
import { enc, json, native, query, validUrl, type Row } from './http'
import { bili, biliHeaders, biliPart, searchTracks } from './search'
import { gdMatches, GdLimit, preview, prompt, race, ranked, type Lane } from './race'
import { listSources, probeSources, scriptAudio } from './sources'
import { kgSignature } from './signing'
import type { Track, ResolvedAudio } from './types'
import { xmDirect } from './ximalaya'
import { ytDirect } from './youtube'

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
  if (preview(expected, duration)) throw Error('音频仅提供试听')
  return audio
}
async function netease(t: Track, q: string, signal: AbortSignal): Promise<ResolvedAudio> {
  const br = q === 'flac' ? 999000 : q === '128k' ? 128000 : 320000
  const url = 'https://music.163.com/api/song/enhance/player/url?ids=%5B' + enc(t.platformId) + '%5D&br=' + br
  const r = (await json(url, { headers: { Referer: 'https://music.163.com/' }, timeout: 5000, signal })).data?.[0]
  if (+r?.code !== 200 || r.freeTrialInfo != null || /^(1|true)$/i.test(r.isTrial) || preview(t.durationSec, r.time / 1000)) throw Error('网易云未返回完整音频')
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
    if (!r || +r.status !== 1 || +r.error_code || +r.is_free_part === 1) continue
    const n = Number(r.timeLength || r.timelength)
    if (preview(expected, n > 10000 ? n / 1000 : n)) continue
    const [url, ...backups] = [r.url, r.backup_url].flat().filter(u => usable(u) && !excluded.has(u))
    if (url) return { url, backups, kind: 'direct', sourceName: '酷狗', extension: quality === 'flac' ? 'flac' : 'mp3' }
  }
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
async function gd(t: Track, signal: AbortSignal, excluded: Set<string>) {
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
    return validate({ url, kind: 'gd', sourceName: 'GD音乐台' }, excluded)
  }))
}
async function first<T, V>(items: T[], limit: number, parent: AbortSignal, job: (item: T, s: AbortSignal) => Promise<V>) {
  parent.throwIfAborted()
  const local = new AbortController(), stop = () => local.abort()
  let i = 0
  parent.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.any(Array.from({ length: Math.min(items.length, limit) }, async () => {
      while (i < items.length && !local.signal.aborted) {
        try { return await job(items[i++], local.signal) } catch { /* try next */ }
      }
      throw Error('候选耗尽')
    }))
  } finally { stop(); parent.removeEventListener('abort', stop) }
}
const negative = new Map<string, number>()
export async function resolveOnce(t: Track, quality = '320k', prefetch = false, signal?: AbortSignal, excluded = new Set<string>(), download = false): Promise<ResolvedAudio> {
  signal?.throwIfAborted()
  if (t.platform === 'ximalaya') return xmDirect(t)
  if (t.platform === 'bilibili') return biliAudio(t)
  if (t.platform === 'youtube') return ytDirect(t.platformId)
  const scripts = listSources().filter(s => s.enabled)
  const checked = (audio: ResolvedAudio, s: AbortSignal) => inspect(validate(audio, excluded), t.durationSec || 0, s, prefetch || download)
  const lanes: Lane[] = []
  const wy = t.platform === 'netease'
  if (wy || t.platform === 'kugou') lanes.push({
    best: 0, run: async s => ({
      priority: 0,
      audio: await checked(await (wy ? netease(t, quality, s) : kugou(t, quality, s, excluded)), s)
    })
  })
  const imported = (track: Track, s: AbortSignal, n: number) => first(scripts, prefetch ? 1 : n, s, async (script, child) =>
    checked(await scriptAudio(script, track, quality, child, n === 4), child))
  if (scripts.length) lanes.push({ best: wy ? 2 : 1, run: async s => ({ priority: wy ? 2 : 1, audio: await imported(t, s, 3) }) })
  const key = JSON.stringify([t.id, t.title, t.artist, quality, scripts.map(x => x.id).sort()])
  if (excluded.size || prefetch || (negative.get(key) || 0) <= Date.now()) lanes.push({
    best: 1, run: async signal => {
      const order = (['kugou', 'kuwo', 'netease', 'migu'] as const).filter(p => p !== t.platform && (p === 'kugou' || scripts.length))
      let failed = false
      const groups = await Promise.all(order.map(async p => {
        try { return ranked(t, await searchTracks(p, t.title + ' ' + t.artist, 1, false)) }
        catch { failed = true; return [] }
      }))
      const candidates = [0, 1, 2].flatMap(i => groups.flatMap(group => group[i] || []))
      try {
        return await first(candidates, prefetch ? 1 : 4, signal, async ({ track, exact }, s) => {
          let audio: ResolvedAudio | undefined
          if (track.platform === 'kugou') {
            const timeout = AbortSignal.timeout(10000)
            audio = await kugou(track, quality, AbortSignal.any([timeout, s]), excluded, t.durationSec).then(a => checked(a, s)).catch(() => undefined)
          }
          audio ??= await imported(track, s, 4)
          return { priority: exact ? 1 as const : 2 as const, audio: { ...audio, kind: 'cross' as const } }
        })
      } catch (e) {
        if (!signal.aborted && !prefetch && !excluded.size) {
          if (negative.size >= 500) negative.delete(negative.keys().next().value!)
          negative.set(key, Date.now() + (!failed && !candidates.length ? 300000 : 60000))
        }
        throw e
      }
    }
  })
  return race(lanes, prefetch ? undefined : async s => checked(await gd(t, s, excluded), s), signal)
}
export function resetNegativeCache() { negative.clear() }
export const canProbe = (t: Track) => !['bilibili', 'youtube', 'ximalaya'].includes(t.platform) && listSources().length > 0
export async function resolveTrack(t: Track, quality = '320k'): Promise<ResolvedAudio> {
  try { return await resolveOnce(t, quality) }
  catch (e) {
    if (!canProbe(t)) throw e
    await probeSources()
    negative.clear()
    return resolveOnce(t, quality)
  }
}
export async function downloadTrack(t: Track): Promise<string> {
  if (t.platform === 'ximalaya') throw Error('喜马拉雅仅支持在线播放，禁止下载')
  if (!native()) throw Error('网页预览不支持下载，请使用桌面端')
  const a = await resolveOnce(t, '320k', false, undefined, new Set(), true)
  const guessed = a.extension || new URL(a.url).pathname.split('.').pop() || ''
  const ext = /^(mp3|flac|m4a|aac|ogg|webm|wav|opus|mp4)$/i.test(guessed) ? guessed : 'mp3'
  return invoke<string>('download_file', { url: a.url, headers: a.headers || {}, name: t.artist + ' - ' + t.title + '.' + ext })
}
