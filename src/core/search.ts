import Spark from 'spark-md5'
import type { PlatformId, PlaylistResult, Track } from './types'
import { clean, cover, desktop, duration, enc, fields, form, json, query, unique, type Row } from './http'
import { cookie } from './store'
import { xmAlbum, xmSearch } from './ximalaya'
import { ytBrowse, ytSearch, ytLists } from './youtube'

export const qqHeaders = {
  'User-Agent': desktop, Referer: 'https://y.qq.com/', Origin: 'https://y.qq.com',
  Accept: 'application/json, text/plain, */*', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
}
export const windows = desktop.replace('Macintosh; Intel Mac OS X 10_15_7', 'Windows NT 10.0; Win64; x64')
export const biliHeaders = { 'User-Agent': windows, Referer: 'https://www.bilibili.com', Origin: 'https://www.bilibili.com' }
const biliApi = 'https://api.bilibili.com/x/'
export async function qq(module: string, method: string, param: Row): Promise<Row> {
  const data = JSON.stringify({ comm: { ct: 11, cv: '1003006' }, req: { module, method, param } })
  const r = await json('https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=' + enc(data), {
    headers: { ...qqHeaders, Cookie: cookie('qq') }
  })
  if (+r.code || +r.req?.code !== 0) throw Error(r.message || 'QQ音乐请求失败')
  return r.req.data
}
export function wbiQuery(params: Row, key: string, wts = Math.floor(Date.now() / 1000)) {
  if (key.length < 64) throw Error('B站签名参数缺失')
  const indices = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13]
  const args = query({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v).replace(/[!'()*]/g, '')])), wts })
  return args + '&w_rid=' + Spark.hash(args + indices.map(i => key[i]).join(''))
}
export async function bili(path: string, params: Row): Promise<Row> {
  const headers = { ...biliHeaders, Cookie: cookie('bilibili') }
  const images = (await json(biliApi + 'web-interface/nav', { headers })).data.wbi_img
  const key = [images.img_url, images.sub_url].map(url => new URL(url).pathname.split('/').pop()!.split('.')[0]).join('')
  const root = await json(biliApi + path + '?' + wbiQuery(params, key), { headers })
  if (+root.code !== 0) throw Error(root.message || 'B站请求失败')
  return root.data
}
export async function biliPart(t: Track) {
  const param = t.platformId.startsWith('BV') ? { bvid: t.platformId } : { aid: t.raw?.aid || t.platformId }
  const { data } = await json(biliApi + 'web-interface/view?' + query(param), { headers: biliHeaders })
  const cid = t.raw?.subAudioId || t.raw?.cid
  const pages: Row[] = data.pages?.length ? data.pages : [data]
  const page = cid ? pages.find(p => String(p.cid) === cid) : pages[Number(t.raw?.p || t.raw?.page || 1) - 1]
  if (!page?.cid) throw Error('未找到视频分 P')
  return { aid: data.aid, bvid: data.bvid, cid: page.cid }
}

function names(rows?: Row[]) { return rows?.map(r => r.name).join('、') || '' }
export function tracks(platform: PlatformId, rows: Row[] = []): Track[] {
  return unique(rows.flat(3).flatMap((r: Row): Track[] => {
    let id = r.id, title = r.name, artist = '', album = '', albumId = '', image = '', seconds = r.duration
    const raw = fields(r)
    switch (platform) {
      case 'netease':
        artist = names(r.ar || r.artists)
        album = (r.al || r.album)?.name
        albumId = (r.al || r.album)?.id
        image = (r.al || r.album)?.picUrl
        if (image && !image.includes('?')) image += '?param=300y300'
        seconds = (r.dt || r.duration) / 1000
        break
      case 'kuwo': {
        id = String(r.MUSICRID || r.musicrid || id || '').replace(/^MUSIC_/, '')
        title = r.SONGNAME || title
        artist = r.ARTIST || r.artist
        album = r.ALBUM || r.album
        albumId = r.ALBUMID || r.albumid
        seconds = r.DURATION || seconds
        const pic = r.web_albumpic_short || r.web_artistpic_short
        if (pic) image = 'https://img1.kuwo.cn/star/' + (r.web_albumpic_short ? 'albumcover' : 'starheads') + '/500/' + pic.replace(/^\d+\//, '')
        break
      }
      case 'kugou': {
        id = r.audio_id || r.hash
        const parts = String(r.filename || '').split(' - ')
        title = r.songname || parts.at(-1)
        artist = r.singername || (parts.length > 1 ? parts[0] : '')
        album = r.album_name
        albumId = r.album_id
        image = r.imgurl
        break
      }
      case 'migu':
        id = r.songId || id
        title = r.songName || title
        artist = names(r.singers) || r.singerName
        album = r.albums?.[0]?.name || r.albumName
        albumId = r.albums?.[0]?.id || r.albumId
        image = r.imgItems?.slice().sort((a: Row, b: Row) => b.imgSizeType - a.imgSizeType)[0]?.img
        raw.formats = r.rateFormats?.map((x: Row) => x.formatType).join(',') || ''
        break
      case 'bilibili':
        id = r.bvid
        title = r.title
        artist = r.author || r.upper?.name || '哔哩哔哩'
        image = r.pic || r.cover
        if (!raw.p && !raw.page && !raw.subAudioId) raw.p = '1'
        break
      case 'qq':
        id = r.mid || r.songmid
        title = r.title || title || r.songname
        artist = names(r.singer)
        seconds = r.interval
        album = r.album?.name || r.albumname
        albumId = r.album?.mid || r.albummid
        if (albumId) image = 'https://y.qq.com/music/photo_new/T002R800x800M000' + albumId + '.jpg'
        if (r.file?.media_mid) raw.strMediaMid = r.file.media_mid
    }
    if (!id || !clean(title)) return []
    raw.albumId = String(albumId || '')
    return [{
      id: platform + ':' + id, platform, platformId: String(id), title: clean(title), artist: clean(artist),
      album: clean(album), cover: cover(image), durationSec: duration(seconds), raw
    }]
  }))
}

const wy = 'https://music.163.com/'
const kg = 'http://mobilecdn.kugou.com/api/v3/'
const mg = 'https://pd.musicapp.migu.cn/MIGUM3.0/v1.0/content/search_all.do?isCopyright=1&isCorrect=1&pageNo='
const keywordParam = (s: string) => enc(s).replace(/%20/g, '+')
export async function searchTracks(platform: PlatformId, keyword: string, page = 1, includeCovers = true, size = 20): Promise<Track[]> {
  keyword = keyword.trim()
  if (!keyword) return []
  const k = keywordParam(keyword), p = Math.max(1, Math.floor(page) || 1)
  const opts = { headers: { Referer: wy } }
  switch (platform) {
    case 'ximalaya': return xmSearch(keyword, p, 'track')
    case 'youtube': return ytSearch(keyword, p)
    case 'netease':
      return tracks(platform, (await json(wy + 'api/cloudsearch/pc?s=' + k + '&type=1&offset=' + (p - 1) * size + '&limit=' + size, opts)).result?.songs)
    case 'bilibili':
      return tracks(platform, (await bili('web-interface/wbi/search/type', { search_type: 'video', keyword, order: 'totalrank', duration: 0, tids: 3, page: p })).result)
    case 'kuwo':
      return tracks(platform, (await json('http://search.kuwo.cn/r.s?all=' + k + '&ft=music&itemset=web_2013&client=kt&pn=' + (p - 1) + '&rn=' + size + '&rformat=json&encoding=utf8', opts)).abslist)
    case 'migu':
      return tracks(platform, (await json(mg + p + '&pageSize=' + size + '&searchSwitch=%7B%22song%22%3A1%7D&sort=0&text=' + k + '&userSortCount=0&version=5.0.1', opts)).songResultData?.resultList)
    case 'qq':
      try {
        const { body } = await qq('music.search.SearchCgiService', 'DoSearchForQQMusicMobile', { query: keyword, search_type: 0, num_per_page: size, page_num: p })
        return tracks(platform, body.item_song || body.song?.list)
      } catch {
        const r = await json('https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=' + size + '&p=' + p + '&w=' + k + '&cr=1&g_tk=5381', { headers: qqHeaders })
        if (+r.code !== 0) throw Error('QQ音乐搜索失败')
        return tracks(platform, r.data.song.list)
      }
    case 'kugou': {
      const items = tracks(platform, (await json(kg + 'search/song?format=json&keyword=' + k + '&page=' + p + '&pagesize=' + size + '&showtype=1', opts)).data?.info)
      if (includeCovers) await Promise.all([...new Set(items.filter(t => !t.cover).map(t => t.raw?.albumId))].map(async id => {
        if (!id || id === '0') return
        const r = await json(kg + 'album/info?version=9108&albumid=' + enc(id), { timeout: 8000 }).catch(() => null)
        if (r) for (const t of items) if (t.raw?.albumId === id) t.cover = cover(r.data?.imgurl)
      }))
      return items
    }
  }
}
export async function searchPlaylists(platform: PlatformId, keyword: string): Promise<PlaylistResult[]> {
  const k = keywordParam(keyword.trim())
  if (!k) return []
  let rows: Row[]
  switch (platform) {
    case 'ximalaya': return xmSearch(keyword, 1, 'album')
    case 'youtube': return ytLists(keyword)
    case 'netease': rows = (await json(wy + 'api/cloudsearch/pc?s=' + k + '&type=1000&offset=0&limit=20', { headers: { Referer: wy } })).result?.playlists; break
    case 'kuwo': rows = (await json('https://search.kuwo.cn/r.s?all=' + k + '&pn=0&rn=20&rformat=json&encoding=utf8&ver=mbox&plat=pc&ft=playlist&pay=0')).abslist; break
    case 'kugou': rows = (await json('https://msearchretry.kugou.com/api/v3/search/special?keyword=' + k + '&page=1&pagesize=20&showtype=10&filter=0&version=7910&sver=2')).data?.info; break
    case 'migu': {
      const r = (await json(mg + '1&pageSize=20&searchSwitch=%7B%22songlist%22%3A1%7D&sort=0&text=' + k + '&version=5.0.1')).songListResultData
      rows = r?.result || r?.resultList
      break
    }
    default: return [] // No public QQ/Bili playlist keyword search in the reference clients.
  }
  return unique((rows || []).flat(3).map((r: Row): PlaylistResult => ({
    platform, id: String(r.specialid || r.playlistid || r.id || ''), title: clean(r.specialname || r.name),
    cover: cover(r.imgurl || r.hts_pic || r.pic || r.coverImgUrl || r.musicListPicUrl),
    trackCount: [r.songcount, r.songnum, r.trackCount, r.musicNum].map(Number).find(n => n >= 0)
  })).filter(r => r.id && r.title))
}

export async function playlistTracks(platform: PlatformId, id: string): Promise<Track[]> {
  if (platform === 'youtube') return ytBrowse(id)
  if (!/^\d+$/.test(id)) throw Error('歌单 ID 无效')
  if (platform === 'ximalaya') return xmAlbum(id)
  if (platform === 'bilibili' || platform === 'qq') return accountPlaylist(platform, id)
  if (platform === 'netease') {
    const r = await json(wy + 'api/v6/playlist/detail', {
      method: 'POST', body: query({ id, n: 100000, s: 8 }),
      headers: { ...form, Referer: wy, Cookie: cookie(platform) }
    })
    const list = r.playlist || r.result
    if (!list) throw Error(r.message || '获取歌单失败')
    const found = new Map(tracks(platform, list.tracks).map(t => [t.platformId, t]))
    const ids: string[] = list.trackIds?.map((x: Row) => String(x.id)) || []
    const missing = ids.filter(id => !found.has(id))
    for (let i = 0; i < missing.length; i += 100) {
      const detail = await json(wy + 'api/song/detail?ids=' + enc('[' + missing.slice(i, i + 100).join(',') + ']'), { headers: { Referer: wy, Cookie: cookie(platform) } })
      for (const t of tracks(platform, detail.songs)) found.set(t.platformId, t)
    }
    return ids.length ? ids.flatMap(id => found.get(id) ?? []) : [...found.values()]
  }
  const result = new Map<string, Track>()
  for (let page = 1; ; page++) {
    let url: string
    switch (platform) {
      case 'kuwo': url = 'https://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=' + id + '&pn=' + (page - 1) + '&rn=20&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1&newver=1'; break
      case 'kugou': url = kg + 'special/song?specialid=' + id + '&page=' + page + '&pagesize=20&version=9108'; break
      case 'migu': url = 'https://app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0?pageNo=' + page + '&pageSize=20&playlistId=' + id; break
      default: return []
    }
    const root = await json(url), data = root.data || root
    const rows = data.info || data.musiclist || data.songList || []
    const before = result.size
    for (const t of tracks(platform, rows)) result.set(t.id, t)
    if (before === result.size || rows.length < 20 || page * 20 >= Number(data.totalCount || data.total)) break
  }
  return [...result.values()]
}

async function accountPlaylist(platform: 'bilibili' | 'qq', id: string): Promise<Track[]> {
  const auth = cookie(platform)
  const seen = new Map<string, Track>()
  let offset = 0
  for (let page = 1; ; page++) {
    let more: boolean, rows: Row[]
    if (platform === 'bilibili') {
      const url = biliApi + 'v3/fav/resource/list?media_id=' + id + '&pn=' + page + '&ps=20&platform=web'
      const r = await json(url, { headers: { ...biliHeaders, Cookie: auth } })
      if (+r.code !== 0) throw Error(r.message || '收藏夹读取失败')
      rows = (r.data.medias || []).filter((x: Row) => x.title !== '已失效视频')
      more = !!r.data.has_more
    } else {
      const values = new Map(auth.split(/;\s*/).map(pair => [pair.split('=')[0], pair.slice(pair.indexOf('=') + 1)]))
      const uin = values.get('qqmusic_uin') || values.get('uin')?.replace(/^o/, '')
      const authst = values.get('qqmusic_key') || values.get('qm_keyst')
      if (!uin || !authst) throw Error('请先登录 QQ 音乐')
      const comm = { g_tk: 5381, platform: 'yqq', ct: 24, cv: 4747474, uin, authst, tmeLoginType: values.get('tmeLoginType') || '1' }
      const param = { disstid: Number(id), dirid: 0, tag: 1, song_begin: offset, song_num: 200, userinfo: 1, orderlist: 1, onlysonglist: 0 }
      const req = { module: 'music.srfDissInfo.DissInfo', method: 'CgiGetDiss', param }
      const root = await json('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST', body: JSON.stringify({ comm, req }),
        headers: { ...qqHeaders, 'Content-Type': 'application/json; charset=utf-8', Cookie: auth }
      })
      if (+root.code || +root.req?.code !== 0) throw Error(root.req?.msg || 'QQ 音乐歌单读取失败')
      const d = root.req.data, cd = d.cdlist?.[0] || d.cdlist
      rows = d.songlist || cd?.songlist || d.list || []
      offset += rows.length
      const total = d.total_song_num || d.songnum || d.song_num || d.total || d.dirinfo?.songnum || cd?.songnum
      more = total ? offset < total : rows.length >= 200
    }
    const before = seen.size
    for (const item of tracks(platform, rows)) seen.set(item.id, item)
    if (!more || seen.size === before) return [...seen.values()]
  }
}
