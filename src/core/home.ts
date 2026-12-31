import { clean, cover, desktop, enc, form, json, query, type Row } from './http'
import { biliHeaders, biliSession, tracks } from './search'
import { weapi } from './signing'
import { cookie } from './store'
import type { PlaylistResult, Track } from './types'

const positiveId = (id: unknown) => /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id))
const rows = (items: unknown): Row[] => Array.isArray(items) ? items.filter(r => r && typeof r === 'object') : []

class NeteaseLoginError extends Error {}
const neteaseCookie = () => cookie('netease').trim()
async function netease(path: string, params: Row, login = false) {
  const auth = neteaseCookie()
  const signedIn = /(?:^|;\s*)MUSIC_U=[^;\s]+/.test(auth)
  if (login && !signedIn) throw new NeteaseLoginError('请先登录网易云音乐')
  const csrf = auth.match(/(?:^|;\s*)__csrf=([^;]*)/)?.[1] || ''
  const origin = 'https://music.163.com'
  const root = await json(origin + '/weapi/' + path + '?csrf_token=' + enc(csrf), {
    method: 'POST', body: await weapi({ ...params, csrf_token: csrf }), redirect: false,
    headers: { ...form, 'User-Agent': desktop, Referer: origin + '/', Origin: origin, ...(auth ? { Cookie: auth } : {}) }
  })
  if (login && auth !== neteaseCookie()) throw new NeteaseLoginError('网易云账号已切换，请刷新')
  if (+root.code === 301) throw new NeteaseLoginError('请重新登录网易云音乐')
  if (+root.code !== 200) throw Error(root.message || root.msg || '网易云音乐请求失败 ' + root.code)
  return root
}

function songs(root: Row): Track[] {
  const list = [root.data?.dailySongs, root.data?.songs, root.data, root.result, root.songs, root.playlist?.tracks].find(Array.isArray)
  return tracks('netease', rows(list).map(r => r.song
    ? { ...r.song, picUrl: clean(r.song.picUrl) || r.picUrl } : r).filter(r => positiveId(r.id)))
}

export interface NeteaseHomePlaylist extends PlaylistResult {
  playCount?: number
  updateTime?: number
}

function counter(...values: unknown[]) {
  for (const value of values) {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) continue
    const n = Number(value)
    if (Number.isSafeInteger(n) && n >= 0) return n
  }
}

function playlists(root: Row): NeteaseHomePlaylist[] {
  const list = [root.result, root.recommend, root.playlists, root.data?.playlists, root.data?.list].find(Array.isArray)
  const seen = new Set<string>()
  const result: NeteaseHomePlaylist[] = []
  for (const r of rows(list)) {
    const id = String(r.id), title = clean(r.name)
    if (!positiveId(id) || !title || seen.has(id)) continue
    seen.add(id)
    result.push({
      platform: 'netease', id, title, cover: cover(r.picUrl) || cover(r.coverImgUrl) || cover(r.coverUrl),
      trackCount: counter(r.trackCount, r.songCount), playCount: counter(r.playCount, r.playcount),
      updateTime: positiveId(r.updateTime) ? Number(r.updateTime) : undefined
    })
  }
  return result
}

export async function neteaseDailySongs(afresh = true) {
  return songs(await netease('v3/discovery/recommend/songs', { afresh: String(afresh) }, true))
}
/** Android fills the home section from short FM batches until there are no new songs. */
export async function neteasePersonalFM(limit = 30): Promise<Track[]> {
  const result = new Map<string, Track>()
  const auth = neteaseCookie()
  for (let batch = 0; batch < 10 && result.size < limit; batch++) {
    const before = result.size
    let root: Row
    try {
      root = await netease('v1/radio/get', {}, true)
    } catch (error) {
      if (auth !== neteaseCookie()) throw new NeteaseLoginError('网易云账号已切换，请刷新')
      if (error instanceof Error && /^HTTP (301|401)$/.test(error.message)) throw new NeteaseLoginError('请重新登录网易云音乐')
      if (!before || error instanceof NeteaseLoginError) throw error
      break
    }
    for (const song of songs(root)) {
      if (!result.has(song.id)) result.set(song.id, song)
      if (result.size >= limit) break
    }
    if (result.size === before) break
  }
  return [...result.values()]
}
export async function neteaseNewSongs(limit = 30) {
  return songs(await netease('personalized/newsong', { type: 'recommend', limit: String(limit), areaId: '0' }))
}
export async function neteaseDailyPlaylists() {
  return playlists(await netease('v1/discovery/recommend/resource', {}, true))
}
export async function neteasePersonalizedPlaylists(limit = 30) {
  return playlists(await netease('personalized/playlist', { limit: String(limit) }))
}
export async function neteaseHighQualityPlaylists(cat = '全部', limit = 30, before = 0) {
  return playlists(await netease('playlist/highquality/list', { cat, limit, lasttime: before, total: true }))
}
export async function neteaseTopPlaylists(cat = '全部', order: 'hot' | 'new' = 'hot', limit = 30, offset = 0) {
  return playlists(await netease('playlist/list', { cat, order, limit: String(limit), offset: String(offset), total: 'true' }))
}

const toplist = 'https://api.bilibili.com/x/copyright-music-publicity/toplist/'
async function biliMusic(url: string, params: Row) {
  const auth = cookie('bilibili')
  const root = await json(url + '?' + query(params), {
    headers: { ...biliHeaders, ...(auth ? { Cookie: auth } : {}) }, redirect: false
  })
  if (root.code == null || +root.code !== 0 || root.data == null) throw Error(root.message || 'B 站音乐榜请求失败')
  return root.data
}

export interface BiliMusicRankPeriod {
  id: number
  periodNumber: number
  publishTimeSec: number
}

/** 1 热门榜，2 原创榜。最新一期排在最前。 */
export async function biliMusicRankPeriods(listType: 1 | 2 = 1): Promise<BiliMusicRankPeriod[]> {
  const data = await biliMusic(toplist + 'all_period', { list_type: listType })
  const periods = new Map<number, BiliMusicRankPeriod>()
  for (const year of Object.values(data.list ?? {})) {
    for (const r of rows(year)) {
      if (!positiveId(r.ID)) continue
      const id = Number(r.ID)
      periods.set(id, { id, periodNumber: Number(r.priod) || 0, publishTimeSec: Number(r.publish_time) || 0 })
    }
  }
  return [...periods.values()].sort((a, b) => b.publishTimeSec - a.publishTimeSec || b.id - a.id)
}

const videoId = (value: unknown) => /^BV[0-9a-zA-Z]+$/.test(clean(value)) ? clean(value) : ''

// Like Android, stop issuing video lookups if an entire batch fails. A
// failed lookup must not discard a complete MV identity from the ranking.
async function officialVideos(list: Row[]) {
  const ids = [...new Set(list.map(r => videoId(r.mv_bvid)).filter(Boolean))]
  const videos = new Map<string, Row>()
  if (!ids.length) return videos
  const lookup = await biliSession().catch(() => null)
  if (!lookup) return videos
  for (let i = 0; i < ids.length; i += 4) {
    const before = videos.size
    await Promise.all(ids.slice(i, i + 4).map(async bvid => {
      const video = await lookup('web-interface/wbi/view', { bvid }).catch(() => null)
      if (video && positiveId(video.aid) && (!video.bvid || video.bvid === bvid)) videos.set(bvid, video)
    }))
    if (videos.size === before) break
  }
  return videos
}

/** Only return playable videos. A creation's CID never belongs to its official MV. */
export async function biliMusicRankTracks(listId: number | string): Promise<Track[]> {
  if (!positiveId(listId)) throw Error('B 站音乐榜期数 ID 无效')
  const list = rows((await biliMusic(toplist + 'music_list', { list_id: listId })).list)
  const videos = await officialVideos(list)
  const result: Track[] = []
  for (const [index, r] of list.entries()) {
    const mv = videoId(r.mv_bvid), video = videos.get(mv)
    const official = !!mv && positiveId(video?.aid ?? r.mv_aid)
    const bvid = official ? mv : videoId(r.creation_bvid)
    const aid = official ? video?.aid ?? r.mv_aid : r.creation_aid
    if (!bvid || !positiveId(aid)) continue
    const cid = official ? video?.pages?.[0]?.cid ?? video?.cid : r.creation_first_cid
    const [track] = tracks('bilibili', [{
      bvid, aid, cid: positiveId(cid) ? cid : undefined,
      title: clean(r.music_title) || clean(r.creation_title) || clean(r.album),
      author: official ? clean(video?.owner?.name) || clean(r.singer) || clean(r.creation_nickname)
        : clean(r.creation_nickname) || clean(r.singer),
      mid: official ? video?.owner?.mid : r.creation_up,
      cover: cover(video?.pic) || (official && cover(r.mv_cover)) || cover(r.creation_cover) || cover(r.mv_cover),
      duration: official ? video?.duration : r.creation_duration,
      musicId: r.music_id, rank: r.rank ?? index + 1, singer: clean(r.singer), heat: r.heat,
      source: official ? 'mv' : 'upload'
    }])
    if (track) {
      track.album = clean(r.album)
      result.push(track)
    }
  }
  return result
}

// The mobile region ranking supplies only AV numbers. Use BigInt because
// JavaScript's number bitwise operators truncate the provider's 51-bit IDs.
function aidToBvid(aid: string) {
  const alphabet = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf'
  let value = ((1n << 51n) | BigInt(aid)) ^ 23442827791579n
  const chars = [...'BV1000000000']
  for (const index of [11, 10, 3, 8, 4, 6, 5, 7, 9]) {
    chars[index] = alphabet[Number(value % 58n)]
    value /= 58n
  }
  return chars.join('')
}

export async function biliMusicHot(): Promise<Track[]> {
  const list = await biliMusic('https://app.bilibili.com/x/v2/rank/region', { rid: 3, type: 'all', pn: 1, ps: 100 })
  if (!Array.isArray(list)) throw Error('B 站音乐热门响应格式异常')
  return tracks('bilibili', rows(list).flatMap(r => {
    const aid = String(r.param).trim()
    if (!positiveId(aid) || Number(aid) >= 2 ** 51) return []
    return [{
      aid, bvid: aidToBvid(aid), cid: positiveId(r.cid) ? r.cid : undefined, title: r.title,
      cover: r.cover, duration: r.duration, author: r.name, mid: r.mid, play: r.play,
      danmaku: r.danmaku, pubdate: r.pub_date, tname: r.rname
    }]
  }))
}
