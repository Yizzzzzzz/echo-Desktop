import SparkMD5 from 'spark-md5'
import { getJson, parseCookieHeader, platformHeaders, postJson, readJson, request } from './http'
import { lxCodes, lxResolve } from './lx'
import { decryptUrl, xmSign } from './protocol'
import { store } from './store'
import { platforms, type Fields, type Platform, type Quality, type Resolved, type Song } from './types'
import { isHttp } from './utils'

// 外部接口字段各异，所有响应在进入音乐库前统一为 Song。
type Row = Record<string, any>
const query = (fields: Fields) => new URLSearchParams(fields).toString()
const headers = (p: Platform) => platformHeaders(p, store.accounts[p]?.cookie)
const musicu = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const biliBase = 'https://api.bilibili.com/x/'

function clean(value: unknown) {
  return String(value ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim()
}
function names(items: Row[] = []) { return items.map(a => a.name).join('、') }
function label(field?: Row) { return field?.simpleText || field?.runs?.map((r: Row) => r.text).join('') }
function duration(value: unknown) {
  const sec = String(value).split(':').reduce((sum, s) => sum * 60 + Number(s), 0)
  return Number.isFinite(sec) && sec > 0 ? Math.round(sec) : undefined
}

function normalize(p: Platform, r: Row): Song | undefined {
  let id, title, artist, album, cover, length
  let raw: Row = {}
  switch (p) {
    case 'kugou':
      id = r.audio_id || r.hash
      title = r.songname
      artist = r.singername
      album = r.album_name
      cover = (r.imgurl || r.album_img || r.trans_param?.union_cover)?.replace('{size}', '400')
      length = r.duration
      raw = { hash: r.hash, '320hash': r['320hash'], sqhash: r.sqhash, albumId: r.album_id }
      break
    case 'kuwo': {
      id = r.MUSICRID?.replace(/^MUSIC_/, '')
      title = r.SONGNAME || r.NAME
      artist = r.ARTIST
      album = r.ALBUM
      length = r.DURATION
      const image = r.web_albumpic_short || r.web_artistpic_short
      const path = r.web_albumpic_short ? 'albumcover' : 'starheads'
      if (image) cover = `https://img1.kuwo.cn/star/${path}/500/` + image.replace(/^\d+\//, '')
      raw = { albumId: r.ALBUMID, N_MINFO: r.N_MINFO }
      break
    }
    case 'netease':
      id = r.id
      title = r.name
      artist = names(r.ar || r.artists)
      album = r.al?.name
      cover = r.al?.picUrl
      length = r.dt / 1000
      raw = { albumId: r.al?.id }
      break
    case 'bilibili':
      id = r.bvid
      title = r.title
      artist = r.author
      cover = r.pic
      length = r.duration
      break
    case 'migu':
      id = r.id || r.songId || r.copyrightId
      title = r.name || r.songName
      artist = names(r.singers) || r.singerName
      album = r.albums?.[0]?.name
      cover = r.imgItems?.at(-1)?.img
      length = r.duration
      raw = { copyrightId: r.copyrightId, contentId: r.contentId, albumId: r.albums?.[0]?.id,
        formats: r.rateFormats?.map((f: Row) => f.formatType).join(',') }
      break
    case 'qq': {
      id = r.mid || r.songmid
      title = r.title || r.name || r.songname
      artist = names(r.singer)
      album = r.album?.name || r.albumname
      length = r.interval
      const albumId = r.album?.mid || r.albummid
      if (albumId) cover = `https://y.qq.com/music/photo_new/T002R500x500M000${albumId}.jpg`
      raw = { id: r.id || r.songid, strMediaMid: r.file?.media_mid || r.strMediaMid, albumId }
      break
    }
    case 'ximalaya':
      id = r.id || r.trackId || r.track_id
      title = r.title || r.trackName || r.track_title
      artist = r.nickname || r.anchorName || r.anchor_name || r.author
      album = r.albumTitle || r.albumName || r.album_title
      length = r.duration
      cover = r.coverPath || r.cover_path || r.cover || r.trackCoverPath || r.pic
      if (cover && !/^(https?:)?\/\//.test(cover)) cover = 'https://imagev2.xmcdn.com/' + cover.replace(/^\/+/, '')
      break
    case 'youtube':
      id = r.videoId
      title = label(r.title)
      artist = label(r.ownerText || r.longBylineText || r.shortBylineText)
      cover = r.thumbnail?.thumbnails?.at(-1)?.url
      length = label(r.lengthText)
  }
  if (!id || !clean(title)) return
  return {
    id: p + ':' + id, platform: p, platformId: String(id), title: clean(title), artist: clean(artist) || '未知作者',
    album: clean(album), durationSec: duration(length), cover: cover?.replace(/^(http:)?\/\//, 'https://'),
    raw: Object.fromEntries(Object.entries(raw).filter(([,v]) => v != null).map(([k,v]) => [k, String(v)])),
  }
}

export function parseKuwo(text: string) {
  try { return JSON.parse(text) } catch {
    // 仅转换引号包裹的值和键，保留转义字符，不执行接口返回的代码。
    const normalized = text.replace(/"(?:[^"\\]|\\.)*"|'((?:[^'\\]|\\.)*)'/g, (whole, single) =>
      single == null ? whole : '"' + single.replace(/\\'|\\.|"/g, (s: string) => s === "\\'" ? "'" : s === '"' ? '\\"' : s) + '"')
    return JSON.parse(normalized)
  }
}

async function wbi(path: string, params: Fields) {
  const h = headers('bilibili')
  const images = (await getJson(biliBase + 'web-interface/nav', h)).data?.wbi_img
  const key = [images?.img_url, images?.sub_url].map(v => v?.split('/').at(-1)?.split('.')[0]).join('')
  if (key.length < 64) throw new Error('哔哩哔哩未返回 WBI 参数')
  const order = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13]
  const mixin = order.map(n => key[n]).join('')
  const fields: Fields = { ...params, wts: String(Math.floor(Date.now() / 1000)) }
  const args = Object.keys(fields).sort().map(k => k + '=' + encodeURIComponent(fields[k].replace(/[!'()*]/g, ''))).join('&')
  const result = await getJson(biliBase + path + '?' + args + '&w_rid=' + SparkMD5.hash(args + mixin), h)
  if (+result.code !== 0) throw new Error(result.message || '哔哩哔哩请求失败')
  return result.data
}

async function qq(module: string, method: string, param: Row, comm: Row = { ct: 11, cv: '1003006' }) {
  const data = JSON.stringify({ comm, req: { module, method, param } })
  const result = await getJson(musicu + '?format=json&data=' + encodeURIComponent(data), headers('qq'))
  if (+result.code || +result.req?.code !== 0) throw new Error('QQ 音乐请求失败')
  return result.req.data
}

async function innertube(method: string, input: Row) {
  const context = { client: { clientName: 'WEB', clientVersion: '2.20250514.01.00', hl: 'zh-CN', gl: 'US' } }
  const result = await postJson('https://www.youtube.com/youtubei/v1/' + method + '?prettyPrint=false',
    { context, ...input }, { ...headers('youtube'), 'X-YouTube-Client-Name': '1', 'X-YouTube-Client-Version': context.client.clientVersion })
  return readJson(result)
}
function videos(node: unknown, found: Row[] = []): Row[] {
  if (!node || typeof node !== 'object' || found.length >= 20) return found
  if ('videoRenderer' in node) found.push(node.videoRenderer as Row)
  else for (const child of Object.values(node)) videos(child, found)
  return found
}

async function searchRows(p: Platform, keyword: string): Promise<Row[]> {
  const h = headers(p)
  const term = encodeURIComponent(keyword)
  switch (p) {
    case 'kugou': {
      const root = await getJson(`https://mobilecdn.kugou.com/api/v3/search/song?format=json&page=1&pagesize=20&showtype=1&keyword=${term}`, h)
      return root.data?.info
    }
    case 'kuwo': {
      const res = await request(`https://search.kuwo.cn/r.s?ft=music&itemset=web_2013&client=kt&pn=0&rn=20&rformat=json&encoding=utf8&all=${term}`,
        { headers: h, followRedirects: true })
      return parseKuwo(res.bodyText).abslist
    }
    case 'netease': {
      const root = await getJson(`https://music.163.com/api/cloudsearch/pc?type=1&offset=0&limit=20&s=${term}`, h)
      return +root.result?.songCount === 0 ? [] : root.result?.songs
    }
    case 'bilibili':
      return (await wbi('web-interface/wbi/search/type', {
        search_type: 'video', keyword, order: 'totalrank', tids: '3', duration: '0', page: '1',
      })).result || []
    case 'migu': {
      const args = query({ isCopyright: '1', isCorrect: '1', pageNo: '1', pageSize: '20', searchSwitch: '{"song":1}',
        sort: '0', text: keyword, userSortCount: '0', version: '5.0.1' })
      const root = await getJson('https://pd.musicapp.migu.cn/MIGUM3.0/v1.0/content/search_all.do?' + args, h)
      return root.songResultData?.resultList?.flat()
    }
    case 'qq':
      try {
        const { body } = await qq('music.search.SearchCgiService', 'DoSearchForQQMusicMobile',
          { query: keyword, search_type: 0, num_per_page: 20, page_num: 1 })
        const rows = body?.item_song ?? body?.song?.list
        if (!Array.isArray(rows)) throw new Error()
        return rows
      } catch {
        const root = await getJson(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=20&p=1&cr=1&g_tk=5381&w=${term}`, h)
        return root.data?.song?.list
      }
    case 'ximalaya': {
      h['xm-sign'] = await xmSign()
      const root = await getJson(`https://www.ximalaya.com/revision/search?core=track&kw=${term}&page=1&rows=20&spellchecker=true&condition=relation&device=web`, h)
      const d = root.data || root
      if (d.riskLevel > 0) throw new Error('喜马拉雅需要安全验证')
      return d.track?.docs || d.result?.response?.docs || d.response?.docs || d.docs || d.tracks || root.tracks || root.docs
    }
    case 'youtube': {
      const result = await innertube('search', { query: keyword })
      if (!result.contents) throw new Error('YouTube 搜索不可用')
      return videos(result.contents)
    }
  }
}

export async function search(p: Platform, keyword: string) {
  const rows = await searchRows(p, keyword.trim())
  if (!Array.isArray(rows)) throw new Error('平台未返回结果列表')
  const songs = new Map<string, Song>()
  for (const row of rows) {
    const item = normalize(p, row)
    if (item) songs.set(item.id, item)
  }
  if (rows.length && !songs.size) throw new Error('无法识别平台数据')
  return [...songs.values()]
}

async function kugou(song: Song, quality: Quality) {
  const raw = song.raw || {}
  const dfid = '-'
  const mid = SparkMD5.hash(dfid)
  const clienttime = String(Math.floor(Date.now() / 1000))
  const account = parseCookieHeader(store.accounts.kugou?.cookie || '')
  const userid = account.userid || '0'
  const h = { ...headers('kugou'), 'x-router': 'tracker.kugou.com', mid, dfid, clienttime,
    'User-Agent': 'Android12-1070-11440-130-0-NetMusic-wifi' }
  const candidates = [['128', raw.hash], ['320', raw['320hash']], ['flac', raw.sqhash]]
  const count = { '128k': 1, '320k': 2, flac: 3 }[quality]
  for (const [level, hash] of candidates.slice(0, count).reverse()) {
    if (!hash) continue
    const fields: Fields = {
      dfid, mid, clienttime, hash, userid, uuid: SparkMD5.hash(dfid + mid), appid: '3116', clientver: '11440',
      version: '11430', album_id: raw.albumId || '0', album_audio_id: /^\d+$/.test(song.platformId) ? song.platformId : '0',
      area_code: '1', ssa_flag: 'is_fromtrack', quality: level, page_id: '151369488', behavior: 'play',
      pid: '2', cmd: '26', pidversion: '3001', IsFreePart: '0', cdnBackup: '1', module: '',
      key: SparkMD5.hash(hash + '57ae12eb6890223e355ccfcb74f4f34d3116' + mid + userid),
    }
    if (account.token) fields.token = account.token
    const salt = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
    const pairs = Object.keys(fields).sort().map(k => k + '=' + fields[k]).join('')
    fields.signature = SparkMD5.hash(salt + pairs + salt)
    const root = await getJson('https://gateway.kugou.com/v5/url?' + query(fields), h, { timeoutMs: 5500 }).catch(() => null)
    if (+root?.status !== 1 || +root.is_free_part === 1 || +root.error_code > 0) continue
    const url = [root.url, root.backup_url].flat().find(isHttp)
    if (url) return url
  }
  throw new Error('酷狗未提供完整音频地址')
}

function xmAudio(root: Row) {
  if (root.ret != null && +root.ret !== 0) return
  const data = root.trackInfo || root.data || root
  const yes = (v: unknown) => [true, 1, '1', 'true'].includes(v as string)
  const authorized = data.isAuthorized ?? data.is_authorized
  const paid = yes(data.isPaid ?? data.is_paid) || (authorized != null && !yes(authorized))
  const permitted = [authorized, data.userPermission, data.user_permission, data.hasPermission,
    data.albumHasBuy, data.hasBuy, data.has_buy, data.isFree, data.is_free].some(yes)
  if (paid && !permitted) return
  const priority: Row = { M4A_128: 0, MP3_64: 1, MP3_32: 2 }
  const rank = (row: Row) => priority[row.type || row.quality] ?? 3
  const list: Row[] = data.playUrlList || []
  const keys = ['play_path_64', 'play_path_32', 'play_path', 'playPathAacv224', 'playPathAacv164', 'playUrl64', 'playUrl32']
  const values = [...list.sort((a,b) => rank(a) - rank(b)).map(item => item.url || item.playUrl), ...keys.map(k => data[k])]
  return values.filter(v => typeof v === 'string').map(decryptUrl).find(isHttp)
}

async function ximalaya(id: string) {
  const now = Date.now()
  const track = encodeURIComponent(id)
  const endpoints = [
    `https://www.ximalaya.com/mobile-playpage/track/v3/baseInfo/${now}?device=www2&trackQualityLevel=2&trackId=${track}`,
    `https://m.ximalaya.com/tracks/${track}.json`,
    `https://mobile.ximalaya.com/mobile/v1/track/baseInfo?trackId=${track}`,
  ]
  for (const [index, endpoint] of endpoints.entries()) {
    const h = headers('ximalaya')
    h.Referer = `https://${index === 1 ? 'm' : 'www'}.ximalaya.com/sound/${track}`
    if (!index) {
      h['xm-sign'] = await xmSign(now)
      h['User-Agent'] = 'ting_6.7.9(GM1900,Android29)'
    }
    const root = await getJson(endpoint, h, { timeoutMs: 10000 }).catch(() => null)
    if (!root) continue
    if (+root.ret === -3) throw new Error('该声音已下架')
    const url = xmAudio(root)
    if (url) return url
  }
  throw new Error('喜马拉雅暂无可播地址，请检查账号和节目权限')
}

async function direct(song: Song, quality: Quality): Promise<Resolved> {
  const { platform: p, platformId: id } = song
  const sourceName = platforms[p]
  // CDN 只附带公开的站点信息，避免向外部域名转发账户 Cookie。
  const publicHeaders = platformHeaders(p)
  delete publicHeaders.Accept
  let url: string | undefined
  let extension: string | undefined
  switch (p) {
    case 'kugou': url = await kugou(song, quality); break
    case 'netease': {
      const br = { '128k': 128000, '320k': 320000, flac: 999000 }[quality]
      const root = await getJson('https://music.163.com/api/song/enhance/player/url?' +
        query({ ids: '[' + id + ']', br: String(br) }), headers(p))
      const track = root.data?.[0]
      if (!track?.freeTrialInfo) url = track?.url
      extension = track?.type
      break
    }
    case 'bilibili': {
      const pages = await getJson(biliBase + 'player/pagelist?bvid=' + encodeURIComponent(id), headers(p))
      const cid = pages.data?.[0]?.cid
      if (!cid) throw new Error('哔哩哔哩未返回视频分 P 信息')
      const data = await wbi('player/wbi/playurl', { bvid: id, cid: String(cid), fnval: '16', fourk: '1' })
      const tracks: Row[] = data.dash?.audio || []
      const best = tracks.sort((a,b) => b.bandwidth - a.bandwidth)[0]
      url = best?.baseUrl || best?.base_url
      extension = 'm4a'
      break
    }
    case 'qq': {
      const uin = parseCookieHeader(store.accounts.qq?.cookie || '').qqmusic_uin || '0'
      const prefix = { '128k': ['M500'], '320k': ['M800','M500'], flac: ['F000','M800','M500'] }[quality]
      const filename = prefix.map(x => x + (song.raw?.strMediaMid || id) + (x === 'F000' ? '.flac' : '.mp3'))
      const data = await qq('vkey.GetVkeyServer', 'CgiGetVkey', {
        filename, songmid: filename.map(() => id), songtype: filename.map(() => 0),
        uin, guid: String(Math.floor(Math.random()*9e9+1e9)), loginflag: uin === '0' ? 0 : 1, platform: '20',
      }, { uin, ct: 24, cv: 0, format: 'json', platform: 'yqq.json' })
      const path = data.midurlinfo?.find((entry: Row) => entry.purl)?.purl
      if (path) url = new URL(path, data.sip?.find((s: string) => s.startsWith('https:')) || 'https://isure.stream.qqmusic.qq.com/').href
      break
    }
    case 'ximalaya': url = await ximalaya(id); break
    case 'youtube': {
      const root = await innertube('player', { videoId: id })
      const formats: Row[] = root.streamingData?.adaptiveFormats || []
      const best = formats.filter(f => f.mimeType?.startsWith('audio/') && isHttp(f.url) && !f.signatureCipher && !f.cipher)
        .sort((a,b) => b.bitrate - a.bitrate)[0]
      if (!best) throw new Error('YouTube 未提供音频直链，可能需要 PO Token 或签名')
      url = best.url
      extension = best.mimeType.includes('webm') ? 'webm' : 'm4a'
      break
    }
  }
  if (!isHttp(url)) throw new Error(sourceName + ' 暂无可用直链')
  return { url, sourceName, headers: publicHeaders, extension }
}

export async function resolvePlayUrl(song: Song, skipSource?: string): Promise<Resolved> {
  const quality = store.settings.quality
  const name = platforms[song.platform]
  const supportsLx = !!lxCodes[song.platform]
  const scripts = store.scripts.filter(item => item.enabled)
  if (!['kuwo','migu'].includes(song.platform) && !(skipSource === name && supportsLx && scripts.length)) {
    try { return await direct(song, quality) }
    catch (error) { if (!supportsLx) throw error }
  }
  if (!scripts.length) throw new Error(name + ' 需要可用音源，请在设置中恢复或导入音源')
  // 重试时将已返回坏链的音源移到最后。
  scripts.sort((a,b) => Number(a.name === skipSource) - Number(b.name === skipSource))
  for (const script of scripts) {
    try { return { url: await lxResolve(script, song, quality), sourceName: script.name } }
    catch { /* 该脚本不支持此歌曲，继续尝试 */ }
  }
  throw new Error('未找到可播放的音源，请换首歌或检查音源设置')
}
