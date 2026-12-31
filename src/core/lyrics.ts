import type { LyricLine, Track } from './types'
import { bytes, clean, enc, json, query, request, type Row } from './http'
import { bili, biliHeaders, biliPart, qq, searchTracks } from './search'
import { ranked } from './race'
import { transcript } from './ximalaya'
import { ytLyrics } from './youtube'
import { cookie } from './store'

function decode(s: string) {
  if (!s) return ''
  try { return new TextDecoder().decode(bytes(s)) } catch { return s }
}
export function parseLyrics(raw: string): LyricLine[] {
  const content = (raw.match(/LyricContent\s*=\s*"([\s\S]*?)"/i)?.[1] ?? raw)
    .replace(/&#(?:10|x0?a);/gi, '\n').replace(/&#(?:13|x0?d);/gi, '\r')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  const lines: LyricLine[] = []
  let offset = 0
  for (const row of content.split(/[\r\n]+/).map(s => s.trim())) {
    const off = row.match(/^\[offset:\s*([+-]?\d+)\]/i)
    if (off) { offset = Number(off[1]) / 1000; continue }
    const timed = row.match(/^\[(\d+),\s*\d+\](.*)$/)
    if (!timed) {
      const pattern = /\[(\d+):(\d{1,2})(?:[.:](\d+))?\]/g
      const text = row.replace(pattern, '').trim()
      if (text) for (const m of row.matchAll(pattern)) {
        const timeSec = Math.max(0, +m[1] * 60 + (+m[2]) + Number('0.' + (m[3] || 0)) + offset)
        lines.push({ timeSec, text })
      }
      continue
    }
    const start = +timed[1], body = timed[2], timeSec = Math.max(0, start / 1000 + offset)
    const words: NonNullable<LyricLine['words']> = []
    const add = (ms: number, text: string) => { if (text) words.push({ timeSec: Math.max(0, ms / 1000 + offset), text }) }
    if (/^<\d+,/.test(body)) {
      for (const m of body.matchAll(/<(\d+),\d+,-?\d+>([^<]*)/g)) add(start + (+m[1]), m[2])
    } else if (/^\(\d+,\s*\d+,\s*-?\d+\)/.test(body)) {
      for (const m of body.matchAll(/\((\d+),\s*\d+,\s*-?\d+\)(.*?)(?=\(\d+,\s*\d+,\s*-?\d+\)|$)/g)) add(+m[1], m[2])
    } else {
      let pos = 0, end = start
      for (const m of body.matchAll(/\((\d+),\s*(\d+)(?:,\s*-?\d+)?\)/g)) {
        add(+m[1], body.slice(pos, m.index))
        pos = m.index! + m[0].length
        end = Number(m[1]) + Number(m[2])
      }
      if (words.length && body.slice(pos).trim()) add(end, body.slice(pos))
    }
    const text = words.length ? words.map(w => w.text).join('') : body
    if (text.trim()) lines.push({ timeSec, text, words: words.length ? words : undefined })
  }
  return lines.sort((a, b) => a.timeSec - b.timeSec)
}
const hasWords = (lines: LyricLine[]) => lines.some(l => l.words?.length)
async function match(t: Track, platform: 'qq' | 'netease') {
  if (t.platform === platform) return t
  const rows = (await searchTracks(platform, t.title + ' ' + t.artist, 1, false, 5)).slice(0, 5)
  const close = rows.filter(r => !t.durationSec || !r.durationSec ||
    Math.abs(t.durationSec - r.durationSec) <= Math.max(3, .02 * Math.max(t.durationSec, r.durationSec)))
  return t.artist ? ranked(t, close).find(x => x.exact)?.track : close.find(r => r.title.toLowerCase() === t.title.toLowerCase())
}
async function fetchQQ(t: Track) {
  const song = await match(t, 'qq')
  if (!song) return []
  for (const qrc of [1, 0]) {
    const r = await qq('music.musichallSong.PlayLyricInfo', 'GetPlayLyricInfo',
      { songMID: song.platformId, trans: 1, roma: 1, qrc, crypt: 0 }).catch(() => null)
    const lines = parseLyrics(decode(r?.lyric))
    if (lines.length) return lines
  }
  return []
}
async function fetchWY(t: Track) {
  const song = await match(t, 'netease')
  if (!song) return []
  for (const version of ['/v1', '']) {
    const r = await json('https://music.163.com/api/song/lyric' + version + '?id=' + enc(song.platformId) + '&lv=-1&tv=-1&rv=-1&yv=-1&ytv=-1&yrv=-1',
      { headers: { Referer: 'https://music.163.com/' }, timeout: 5000 }).catch(() => null)
    const words = parseLyrics(r?.yrc?.lyric || '')
    const lines = words.length ? words : parseLyrics(r?.lrc?.lyric || '')
    if (lines.length) return lines
  }
  return []
}
async function krc(content: string) {
  const data = bytes(content)
  if (data.length > 8388608 || new TextDecoder().decode(data.slice(0, 4)) !== 'krc1') return []
  const key = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105]
  const compressed = data.slice(4).map((b, i) => b ^ key[i % 16])
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  let size = 0, text = ''
  const utf = new TextDecoder()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > 8388608) { await reader.cancel(); return [] }
    text += utf.decode(value, { stream: true })
  }
  return parseLyrics(text + utf.decode())
}
async function fetchKG(t: Track) {
  const host = 'https://lyrics.kugou.com/'
  const r = await json(host + 'search?' + query({
    ver: 1, man: 'yes', client: 'pc', keyword: t.artist + ' - ' + t.title,
    duration: Math.round((t.durationSec || 0) * 1000), hash: t.raw?.hash || ''
  }))
  if (!r.candidates?.length) return []
  const { id, accesskey } = r.candidates[0]
  const get = (fmt: string, client: string) => json(host + 'download?' + query({ ver: 1, client, id, accesskey, fmt, charset: 'utf8' }), { timeout: 8000 })
  const lines = await get('krc', 'mobi').then(x => krc(x.content)).catch(() => [])
  return hasWords(lines) ? lines : parseLyrics(decode((await get('lrc', 'pc')).content))
}
function amllScore(t: Track, r: Row) {
  const ids = t.platform === 'netease' ? r.ncmIds : t.platform === 'qq' ? r.qqIds : []
  if (ids?.map(String).includes(t.platformId)) return Number.MAX_SAFE_INTEGER
  const norm = (s: string) => String(s || '').normalize('NFKC').toLowerCase().replace(/&/g, ' and ')
    .replace(/\b(feat|ft|featuring)\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const variants = /\b(?:live|remix|instrumental|karaoke|acoustic|unplugged|demo|cover|nightcore|mashup|sped|slowed|reverb|dj)\b|伴奏|纯音乐|现场|翻唱|钢琴版|吉他版|live版|remix版|dj版/g
  function points(a: string, b: string, title = false) {
    if (!a || !b) return 0
    if (title && (a.match(variants) || []).some(v => !b.includes(v))) return 0
    if (a === b) return title ? 90 : 55
    const min = Math.min(a.length, b.length)
    if (min >= 2 && min * 2 >= Math.max(a.length, b.length)) {
      if (title && a.startsWith(b + ' ')) return 78
      if (a.includes(b) || b.includes(a)) return title ? 64 : 40
    }
    return [...new Set(a.split(' '))].filter(x => b.split(' ').includes(x)).length * (title ? 6 : 8)
  }
  const artists: string[] = r.artists?.length ? r.artists : [r.artist]
  const singers = t.artist.split(/[/,，、&+]|\s+x\s+/i).map(norm).filter(Boolean)
  const artist = Math.max(0, ...artists.flatMap(a => singers.map(b => points(norm(a), b))))
  if (singers.length && artist < 30) return 0
  const titles: string[] = r.titles?.length ? r.titles : [r.title]
  return artist + Math.max(...titles.map(x => points(norm(x), norm(t.title), true)))
}
function stamp(t: string | null) {
  if (!t) return 0
  if (t.endsWith('ms')) return parseFloat(t) / 1000
  return t.split(':').reduce((n, v) => n * 60 + parseFloat(v), 0)
}
async function amll(t: Track) {
  if (typeof DOMParser === 'undefined') return []
  const base = 'https://amlldb.bikonoo.com/'
  const headers = { 'User-Agent': 'Echo-PC/1.0' }
  const rows = await json(base + 'api/search-lyrics', {
    method: 'POST', timeout: 6000,
    headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: t.title, type: 'title' })
  }) as Row[]
  const matches = rows.filter(r => /^[^/\\]+\.ttml$/.test(r.file)).map(r => ({ r, score: amllScore(t, r) }))
    .filter(x => x.score >= 70).sort((a, b) => b.score - a.score || b.r.score - a.r.score)
  for (const { r } of matches.slice(0, 5)) {
    const response = await request(base + 'raw-lyrics/' + enc(r.file), { headers, timeout: 8000 }).catch(() => null)
    if (response?.status !== 200) continue
    const doc = new DOMParser().parseFromString(response.body, 'application/xml')
    let end = 0
    const lines = Array.from(doc.getElementsByTagNameNS('*', 'p')).flatMap(p => {
      end = Math.max(end, stamp(p.getAttribute('end')))
      const words = Array.from(p.getElementsByTagNameNS('*', 'span')).flatMap(s => {
        if (!s.hasAttribute('begin') || !s.textContent || s.children.length) return []
        for (let a: Element | null = s; a && a !== p; a = a.parentElement) {
          if (/x-bg|x-translation|x-roman/.test(a.getAttribute('ttm:role') || '')) return []
        }
        return [{ timeSec: stamp(s.getAttribute('begin')), text: s.textContent }]
      })
      return words.length ? [{ timeSec: stamp(p.getAttribute('begin')) || words[0].timeSec, text: words.map(w => w.text).join(''), words }] : []
    })
    const n = t.durationSec
    if (n && (!end || n - end > Math.max(30, n * .5) || end - n > Math.min(30, Math.max(12, n * .1)))) continue
    if (lines.length) return lines
  }
  return []
}
async function subtitles(t: Track) {
  const { aid, bvid, cid } = await biliPart(t)
  const rows: Row[] = (await bili('player/wbi/v2', { aid, cid })).subtitle?.subtitles || []
  const item = rows.find(x => /^zh/.test(x.lan)) || rows[0]
  if (!item?.subtitle_url) return []
  const url = new URL('https://' + String(item.subtitle_url).replace(/^(?:https?:)?\/\//i, ''))
  if (url.username || url.password || url.port || !/(^|\.)(bilibili\.com|hdslb\.com)$/.test(url.hostname)) return []
  const headers = { ...biliHeaders, Referer: 'https://www.bilibili.com/video/' + bvid, Cookie: cookie('bilibili') }
  const r = await json(url.href, { headers, timeout: 8000, redirect: false })
  return (r.body || []).map((x: Row) => ({ timeSec: Number(x.from), text: clean(x.content) }))
}
const plain = (s: string, step = 0) => s.split(/[\r\n]+/).map(v => v.trim()).filter(Boolean).map((text, i) => ({ text, timeSec: i * step }))
export async function fetchLyrics(t: Track): Promise<LyricLine[]> {
  if (t.platform === 'ximalaya') return plain(await transcript(t).catch(() => ''))
  if (t.platform === 'youtube') return plain(await ytLyrics(t.platformId).catch(() => ''))
  if (t.platform === 'bilibili') {
    const lines = await subtitles(t).catch(() => [])
    if (lines.length) return lines
  }
  const jobs = [fetchQQ, amll, t.platform === 'kugou' ? fetchKG : fetchWY, t.platform === 'kugou' ? fetchWY : fetchKG]
  const primary = jobs.slice(0, 2).map(fn => fn(t).catch(() => []))
  let fallback: LyricLine[] = []
  for (const [i, job] of jobs.entries()) {
    const lines = await (primary[i] ?? job(t).catch(() => []))
    if (hasWords(lines)) return lines
    if (!fallback.length) fallback = lines
  }
  if (fallback.length) return fallback
  const params: Row = { track_name: t.title, artist_name: t.artist }
  if (t.album) params.album_name = t.album
  if (t.durationSec) params.duration = Math.round(t.durationSec)
  const r = await json('https://lrclib.net/api/get?' + query(params), { timeout: 8000, headers: { 'User-Agent': 'Echo-PC/1.0' } }).catch(() => null)
  const synced = parseLyrics(r?.syncedLyrics || '')
  return synced.length ? synced : plain(r?.plainLyrics || '', 3)
}
