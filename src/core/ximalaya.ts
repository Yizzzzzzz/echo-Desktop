import { aes, bytes, clean, duration, parse, query, request, unique, validUrl, type Row } from './http'
import { cookie } from './store'
import type { Fields, PlaylistResult, ResolvedAudio, Track } from './types'

const web = 'https://www.ximalaya.com'
const api = web + '/revision/'
const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
export const xmHeaders = {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  Referer: web + '/', Accept: 'application/json, text/plain, */*', 'Accept-Language': 'zh-CN,zh;q=0.9', 'Cache-Control': 'no-store'
}
function randomHex(n: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), x => (x & 15).toString(16)).join('')
}
export async function xmSign(now: number, nonce = randomHex(8), suffix = randomHex(4)) {
  let stamp = ''
  for (let n = now; n > 0; n = Math.floor(n / 62)) stamp = alphabet[n % 62] + stamp
  const head = nonce + suffix + stamp.padStart(8, '0') + '0202'
  let crc = -1
  for (const c of head) {
    crc ^= c.charCodeAt(0)
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  const key = 'y3hbnr8d4s2ztjbc'
  const signed = await aes(head + ((~crc) >>> 0).toString(16).padStart(8, '0'), key, key)
  return '&&' + signed.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '_2'
}
class XmDenied extends Error { }
export async function xmGet(url: string, referer = web + '/', now = Date.now(), v3 = false, auth = cookie('ximalaya')): Promise<Row> {
  const headers: Fields = { ...xmHeaders, Referer: referer, 'xm-sign': await xmSign(now) }
  if (auth) headers.Cookie = auth
  if (v3) headers['User-Agent'] = 'ting_6.7.9(GM1900,Android29)'
  const r = await request(url, { headers, redirect: false })
  if ([403, 407, 429, 999].includes(r.status)) throw new XmDenied('喜马拉雅限制访问，请稍后重试')
  if (r.status !== 200) throw Error('喜马拉雅 HTTP ' + r.status)
  const root = parse(r.body)
  const code = Number(root.ret ?? root.code ?? root.retCode ?? 0)
  const msg = String(root.msg || root.message || root.errorMsg || '') + (root.data?.reason || root.data?.msg || '')
  if ([403, 407, 429, 999, -3].includes(code) || (code >= 3001 && code <= 3008) || /下架|已删除|版权失效|地区|区域限制|仅限.*app|仅.*客户端|仅.*手机|risk|风控|验证码|webtk|安全验证/i.test(msg))
    throw new XmDenied(msg || '喜马拉雅限制访问 ' + code)
  if (![0, 200].includes(code) || root.success === false) {
    if (/VIP|付费|购买/i.test(msg)) throw new XmDenied(msg)
    throw Error(msg || '喜马拉雅请求失败 ' + code)
  }
  return root
}
// Relative cover paths (group1/M00/...) live on the image CDN; the generic
// cover() left them relative and every such cover 404ed (mobile XimalayaParser).
export function xmCover(v: unknown) {
  const s = clean(v).replace('{size}', '400')
  if (!s || s.toLowerCase() === 'null') return undefined
  if (s.startsWith('//')) return 'https:' + s
  if (/^https?:\/\//i.test(s)) return s.replace(/^http:/i, 'https:')
  return 'https://imagev2.xmcdn.com/' + s.replace(/^\/+/, '')
}
// Transcript HTML: <br>/</p> are paragraph breaks, not tags to silently
// drop, and entities must decode fully (mobile cleanHTMLText).
export function xmCleanHtml(v: unknown) {
  return String(v ?? '')
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/\n{3,}/g, '\n\n').trim()
}
export function xmRows(rows: Row[], album = false) {
  return unique(rows.flatMap(r => {
    const platformId = String((album ? r.albumId || r.album_id : r.trackId || r.track_id) || r.id || '')
    const title = clean(r.title || (album ? r.albumTitle || r.album_title : r.trackName || r.trackTitle || r.track_title))
    if (!platformId || !title) return []
    const a = r.anchor || r
    const count = Number(r.trackCount ?? r.tracksCount ?? r.tracks ?? r.track_count)
    return [{
      platform: 'ximalaya' as const, platformId, id: album ? platformId : 'ximalaya:' + platformId, title,
      artist: clean(a.nickname || a.anchorName || a.anchorNickName || a.anchor_name || a.author),
      album: clean(r.albumTitle || r.albumName || r.album_title),
      durationSec: duration(r.duration || r.length || r.trackLength || r.trackDuration),
      trackCount: Number.isSafeInteger(count) && count >= 0 ? count : undefined,
      cover: xmCover(r.coverPath || r.cover_path || r.trackCoverPath || r.cover || r.coverMiddle || r.coverLarge || r.pic),
      raw: { albumId: String(r.albumId || r.album_id || r.albumUrl?.match(/album\/(\d+)/)?.[1] || ''), episode: String(r.orderNo ?? r.index ?? '') }
    }]
  }))
}
export function xmSearch(kw: string, page: number, core: 'track'): Promise<Track[]>
export function xmSearch(kw: string, page: number, core: 'album'): Promise<PlaylistResult[]>
export async function xmSearch(kw: string, page: number, core: 'album' | 'track') {
  const r = await xmGet(api + 'search?' + query({ core, kw: kw.trim(), page, rows: 30, spellchecker: true, condition: 'relation', device: 'web' }))
  const d = r.data || r
  // Probe each known path for a non-empty array: an empty `response: {}`
  // object must not shadow a valid `track.docs` (iOS firstTrackArray).
  const candidates = [
    d[core]?.docs, d.result?.response?.docs, d.response?.docs, d.docs, r.docs,
    d[core + 's'], d.result?.response?.list, d.response?.list, d.list,
    d[core]?.list, d.result?.response?.[core + 's'], d.response?.[core + 's']
  ].filter(Array.isArray)
  const rows = candidates.find(rows => rows.length) || candidates[0]
  if (d.riskLevel > 0 && !rows?.length) throw new XmDenied('喜马拉雅限制访问')
  if (!rows) throw Error('喜马拉雅搜索响应异常')
  return xmRows(rows, core === 'album')
}
export async function xmAlbum(id: string): Promise<Track[]> {
  const out = new Map<string, Track>()
  const ref = web + '/album/' + id + '/'
  for (let page = 1; ; page++) {
    let box: Row
    try {
      const r = await xmGet('https://mobile.ximalaya.com/mobile/v1/album/track/?albumId=' + id + '&pageSize=30&pageId=' + page, ref)
      box = r.data || r
      if (!box.list?.length) throw Error()
    } catch (e) {
      if (e instanceof XmDenied) throw e
      const r = await xmGet(api + 'play/v1/show?id=' + id + '&num=' + page + '&sort=0&size=30&ptype=0', ref)
      box = r.data || r
    }
    const rows = box.list || box.tracksAudioPlay || []
    const before = out.size
    for (const t of xmRows(rows)) {
      t.raw.albumId ||= id
      out.set(t.id, t)
    }
    const pages = box.totalPage ?? box.maxPageId, total = box.numFound ?? box.totalCount ?? box.total
    const more = box.hasMore ?? (pages != null ? page < pages : total != null ? page * 30 < total : rows.length >= 30)
    if (!more || out.size === before) break
  }
  return [...out.values()]
}
export async function transcript(t: Track) {
  const r = await xmGet(api + 'track/simple?trackId=' + encodeURIComponent(t.platformId), web + '/sound/' + encodeURIComponent(t.platformId))
  const d = r.data?.trackInfo
  return xmCleanHtml(d?.draft || d?.richIntro || d?.shortIntro)
}

// Protocol lookup bytes from XimalayaSigner.kt, used only for authorized online playback.
const table = bytes('t65sEIOf+gXvbsHKmYn7sHeWL8xh7QFHsSpY2qZSV14Ow0V/1/Dhxe6OeyzbMr4dtbqpYou5mA2NTAadyIS2MRR0iCubwmXnovKX1TU8GobTOBzfa6HHD+U9YClCnv4Vpf1nWQOoKPZRXzofrE5jLZS73nw3y+tARJW0I3HPdm9bJvfWB9TRvfESc60Z7Hn5SznYCq9w6qRGzsb/jOYMIFMu9QA+40i/nIr4ctxaVKqAExh6klAnJQgiFgtdgj+a9KCQTxeFXDZm0kFDG8TJao80SmTZszDpfnW44lWrp1YCkxGH5PxpHsCBsngkkTOjTc1JBLx96CHzbeBo0N07CQ==')
const mask = bytes('zDWHxSdJOqBPGAxTtPplPM4eCuMkX6EQh5brdPJ0pas=')
function media(raw: string) {
  if (!raw) return
  try {
    if (!validUrl(raw)) {
      const b = bytes(raw), n = b.length - 16
      if (n <= 0) return
      raw = new TextDecoder().decode(b.slice(0, n).map((x, i) => table[x] ^ b[n + i % 16] ^ mask[i % 32]))
    }
    if (!validUrl(raw)) return
    const u = new URL(raw)
    if (!/(^|\.)(xmcdn|ximalaya)\.com$/.test(u.hostname)) return
    u.protocol = 'https:'
    return u.href
  } catch { return }
}
function rate(row: Row) {
  const type = String(row.type || row.quality || '').toUpperCase()
  const n = Number(row.bitrate || row.bitRate || type.split('_').pop()?.replace(/K$/, '')) || 0
  return type.includes('V224') ? 24 : type.includes('V164') ? 64 : n >= 1000 ? n / 1000 : n
}
export function xmAudio(root: Row, loggedIn: boolean, expected = 0) {
  const d = root.data || root, t = d.trackInfo || d
  const flag = (keys: string[], rows = [t, d, root]) => {
    for (const r of rows) for (const k of keys) if (r?.[k] != null) return /^(1|true)$/i.test(String(r[k]))
  }
  const free = flag(['isFree', 'is_free'])
  const paid = flag(['isPaid', 'is_paid']) ?? (free === false)
  const authorized = flag(['isAuthorized', 'is_authorized'])
  const vip = flag(['isVipFree', 'is_vip_free'])
  const allowed = flag(['hasBuy', 'has_buy', 'albumHasBuy']) || flag(['hasBuy', 'has_buy'], [d.albumInfo]) || flag(['userPermission', 'user_permission', 'hasPermission'])
  const full = flag(['canPlayFull']) ?? (!paid || authorized || allowed || free || (vip && loggedIn))
  function deny(): never { throw new XmDenied(!loggedIn ? '请先登录喜马拉雅' : vip ? '需要 VIP 权限' : '需要购买节目') }
  if (authorized === false && !allowed && !free) deny()
  function check(row: Row) {
    const n = Number(row.actualDuration || row.actualDurationSec || row.duration)
    if (flag(['isSample', 'isPreview', 'isTrial'], [row]) || (row.sampleDuration > 0 && !full) ||
      (expected >= 120 && n > 0 && n < expected * .7 && expected - n > 30)) throw new XmDenied('节目仅提供试听')
  }
  for (const row of [root, d, t]) check(row)
  if (paid && !free && !authorized && !allowed && !(vip && loggedIn)) deny()
  for (const row of (t.playUrlList || []).slice().sort((a: Row, b: Row) => rate(b) - rate(a))) {
    const url = media(row.url || row.playUrl)
    if (url) { check(row); return url }
  }
  for (const key of ['playPathAacv164', 'playUrl64', 'play_path_64', 'playUrl32', 'play_path_32', 'playPathAacv224', 'play_path']) {
    const url = media(t[key] || root[key])
    if (url) return url
  }
  if (authorized === false || (paid && !free)) deny()
  throw Error('节目播放地址不可用')
}
export async function xmDirect(t: Track): Promise<ResolvedAudio> {
  const id = t.platformId, now = Date.now(), auth = cookie('ximalaya')
  if (!/^\d+$/.test(id)) throw Error('节目 ID 无效')
  const paths = [web + '/mobile-playpage/track/v3/baseInfo/' + now + '?device=www2&trackQualityLevel=2&trackId=' + id,
  'https://m.ximalaya.com/tracks/' + id + '.json', 'https://mobile.ximalaya.com/mobile/v1/track/baseInfo?trackId=' + id]
  let first: unknown
  for (const [i, path] of paths.entries()) {
    try {
      const r = await xmGet(path, (i === 1 ? 'https://m.ximalaya.com' : web) + '/sound/' + id, now, i === 0, auth)
      const url = xmAudio(r, !!auth, t.durationSec)
      return { url, kind: 'direct', sourceName: '喜马拉雅', headers: { ...xmHeaders, Cookie: auth } }
    } catch (e) {
      if (e instanceof XmDenied) throw e
      first ??= e
    }
  }
  throw first
}
