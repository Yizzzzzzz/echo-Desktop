import { accountGuard, wyAgent } from './credentials'
import { clean, cover, form, json, query, type Row } from './http'
import { eapi } from './signing'
import { netease } from './netease'
import { neteaseProfile } from './accounts'
import { bili, biliHeaders, playlistTracks, tracks } from './search'
import { cookie } from './store'
import type { PlaylistResult, Track } from './types'
import { xmCleanHtml, xmCover, xmGet } from './ximalaya'

type CreatorPlatform = 'netease' | 'bilibili' | 'ximalaya'
export interface Creator {
  platform: CreatorPlatform, id: string, name: string, avatar?: string, description?: string
}
export interface AlbumInfo {
  platform: 'netease' | 'ximalaya', id: string, title: string, cover?: string, artist: string,
  description: string, trackCount?: number, artistId?: string
}
function numeric(id: string) {
  if (!/^[1-9]\d*$/.test(id)) throw Error('无效的资源 ID')
  return id
}
function array(items: unknown): Row[] {
  if (!Array.isArray(items)) throw Error('平台未返回有效列表')
  return items
}
const wy = 'https://music.163.com'
async function plain(path: string, params?: Row) {
  const auth = cookie('netease')
  const root = await json(wy + '/api/' + path, {
    ...(params ? { method: 'POST', body: query(params) } : {}), redirect: false,
    headers: { ...form, 'User-Agent': wyAgent, Referer: wy + '/', Origin: wy, Cookie: auth }
  })
  if (auth !== cookie('netease')) throw Error('账号已切换，请重新加载')
  if (+root.code !== 200) throw Error(root.message || '网易云请求失败 ' + root.code)
  return root
}
function creator(platform: CreatorPlatform, r: Row): Creator {
  const id = String(r.mid || r.uid || r.anchorUid || r.id)
  const name = clean(r.name || r.uname || r.anchorNickName || r.nickname)
  if (!name) throw Error('平台未返回创作者名称')
  return { platform, id: numeric(id), name,
    avatar: platform === 'ximalaya' ? xmCover(r.coverPath || r.avatar || r.headImg || r.logoPic)
      : cover(r.img1v1Url || r.picUrl || r.face || r.upic || r.cover),
    description: clean(r.briefDesc || r.sign || r.description || r.personalSignature) }
}
export async function searchCreators(platform: 'netease' | 'bilibili', keyword: string, page = 1) {
  if (!keyword.trim()) return []
  const p = Math.max(1, Math.trunc(page))
  const rows = platform === 'bilibili'
    ? (await bili('web-interface/wbi/search/type', { search_type: 'bili_user', keyword, page: p })).result
    : (await plain('cloudsearch/pc?' + query({ s: keyword, type: 100, limit: 20, offset: (p - 1) * 20 }))).result?.artists
  return array(rows).map(r => creator(platform, r))
}
export async function neteaseArtist(id: string) {
  const root = await plain('artist/head/info/get', { id: numeric(id) })
  return creator('netease', root.data?.artist || root.artist || {})
}
export async function neteaseArtistSongs(id: string, order: 'hot' | 'time' = 'hot', offset = 0, limit = 50) {
  const r = await plain('v1/artist/songs', { id: numeric(id), private_cloud: true, work_type: 1, order, offset, limit })
  return tracks('netease', array(r.songs))
}
function wyAlbum(r: Row): AlbumInfo {
  if (!clean(r?.name)) throw Error('网易云未返回专辑资料')
  return { platform: 'netease', id: numeric(String(r.id)), title: clean(r.name), cover: cover(r.picUrl),
    artist: clean(r.artist?.name), artistId: r.artist?.id ? String(r.artist.id) : undefined,
    description: clean(r.description || r.briefDesc), trackCount: r.size >= 0 ? +r.size : undefined }
}
export async function neteaseArtistAlbums(id: string, offset = 0, limit = 30) {
  const r = await plain('artist/albums/' + numeric(id), { offset, limit, total: true })
  return array(r.hotAlbums).map(wyAlbum)
}
export async function neteaseAlbum(id: string): Promise<AlbumInfo & { tracks: Track[] }> {
  const r = await netease('v1/album/' + numeric(id), { n: '100000', s: '8' })
  return { ...wyAlbum(r.album), tracks: tracks('netease', array(r.songs)) }
}
// Android Mine uses the resource list's album page, separate from user playlists.
export async function neteaseSavedAlbums(): Promise<AlbumInfo[]> {
  const { auth, check } = accountGuard('netease')
  const userId = numeric(String((await neteaseProfile()).userId))
  check()
  const path = '/eapi/mine/rn/resource/list'
  const body = await eapi(path, {
    userId, offset: '0', limit: '1000', pageType: '3', needRcmd: '0', isVistor: 'false', includeStarPodcast: 'true'
  })
  check()
  const result = await json('https://interface3.music.163.com' + path, {
    method: 'POST', body, redirect: false,
    headers: { ...form, 'User-Agent': wyAgent, Cookie: auth, Referer: wy + '/' }
  })
  check()
  if (+result.code !== 200) throw Error(result.message || '网易云专辑读取失败 ' + result.code)
  const rows = array(result.data?.mainCollectInfo?.mineAllTabDto?.dataList)
  return rows.flatMap(row => {
    const info = row?.dataInfo
    const album = info?.data
    if (!(album?.id > 0) || !clean(album.name)) return []
    return [wyAlbum({ ...album, picUrl: info.picUrl || album.picUrl })]
  })
}

export async function neteaseFollowedArtists(offset = 0, limit = 50) {
  const r = await netease('artist/sublist', { offset: String(offset), limit: String(limit), total: 'true' }, true)
  return array(r.data).map(r => creator('netease', r))
}
export async function neteaseLikedSongIds(): Promise<string[]> {
  const { check } = accountGuard('netease')
  const uid = String((await neteaseProfile()).userId)
  check()
  const r = await netease('song/like/get', { uid }, true)
  return array(r.ids).map(id => numeric(String(id)))
}
export async function setNeteaseSongLiked(id: string, like: boolean) {
  await netease('radio/like', { alg: 'itembased', trackId: numeric(id), like, time: '3' }, true)
}
export async function neteasePlaylistTags() {
  const r = await netease('playlist/highquality/tags', {})
  return array(r.tags).map(item => clean(item.name)).filter(Boolean)
}
export async function neteaseToplists(): Promise<PlaylistResult[]> {
  const r = await plain('toplist')
  return array(r.list).map(row => ({ platform: 'netease', id: numeric(String(row.id)), title: clean(row.name),
    cover: cover(row.coverImgUrl || row.picUrl), trackCount: row.trackCount >= 0 ? +row.trackCount : undefined }))
}
export const neteaseChartIds = { top_soaring: '19723756', top_hot: '3778678', top_new: '3779629', personal_radar: '3136952023' } as const
export const neteaseChartTracks = (chart: keyof typeof neteaseChartIds) => playlistTracks('netease', neteaseChartIds[chart])

export async function biliUploader(mid: string) {
  return creator('bilibili', await bili('space/wbi/acc/info', { mid: numeric(mid), platform: 'web', web_location: '1550101' }))
}
export async function biliUploaderVideos(mid: string, page = 1) {
  const r = await bili('space/wbi/arc/search', { mid: numeric(mid), pn: page, ps: 30, order: 'pubdate' })
  return tracks('bilibili', array(r.list?.vlist).map(v => ({ ...v, duration: v.length || v.duration })))
}
export async function biliUploaderLists(mid: string, page = 1): Promise<PlaylistResult[]> {
  const r = await bili('polymer/web-space/seasons_series_list', { mid: numeric(mid), page_num: page, page_size: 20, web_location: '333.999' })
  const lists = r.items_lists
  if (!lists || !(Array.isArray(lists.seasons_list) || Array.isArray(lists.series_list))) throw Error('B 站未返回合集或系列')
  return (['season', 'series'] as const).flatMap(kind =>
    array((kind === 'season' ? lists.seasons_list : lists.series_list) || []).map((item): PlaylistResult => {
      const meta = item.meta || item
      return { platform: 'bilibili', title: clean(meta.name || meta.title), cover: cover(meta.cover),
        id: kind + ':' + numeric(String(meta.mid || mid)) + ':' + numeric(String(meta[kind + '_id'])),
        trackCount: meta.total >= 0 ? +meta.total : undefined }
    }))
}
export async function biliWatchLater(page = 1) {
  const { check } = accountGuard('bilibili')
  const r = await bili('v2/history/toview/web', { pn: page, ps: 20, viewed: 0, key: '', asc: false, need_split: true, web_location: '333.881' })
  check()
  return tracks('bilibili', array(r.list).filter(v => !v.is_pgc && !v.is_pugv).map(v => ({ ...v, author: v.owner?.name })))
}

export async function ximalayaAlbumInfo(id: string): Promise<AlbumInfo> {
  const { data } = await xmGet('https://www.ximalaya.com/revision/album/v1/simple?albumId=' + numeric(id),
    'https://www.ximalaya.com/album/' + id + '/')
  const r = data?.albumPageMainInfo || data
  const title = clean(r?.albumTitle || r?.title || r?.albumName)
  if (!title) throw Error('喜马拉雅未返回专辑资料')
  const a = data.anchorInfo || {}
  const count = data.tracksInfo?.trackTotalCount ?? data.tracksInfo?.totalCount ?? r.trackCount ?? r.tracks ?? r.includeTrackCount
  return { platform: 'ximalaya', id, title, cover: xmCover(r.cover || r.coverPath || r.albumCoverPath),
    artist: clean(r.anchorName || r.nickname || r.anchorNickName || a.anchorName || a.nickname || a.anchorNickName),
    artistId: clean(r.anchorUid || r.anchorId || r.uid || a.anchorUid || a.uid || a.id) || undefined,
    trackCount: count >= 0 ? +count : undefined, description: xmCleanHtml(r.richIntro || r.intro || r.detailRichIntro) }
}
export async function ximalayaFollowing(page = 1) {
  const { check } = accountGuard('ximalaya')
  const base = 'https://www.ximalaya.com/revision/'
  const { data } = await xmGet(base + 'main/getCurrentUser')
  check()
  const uid = numeric(String(data?.uid || data?.id))
  const r = await xmGet(base + 'user/following?' + query({ uid, page, pageSize: 20 }))
  check()
  return array(r.data?.followingsPageInfo).map(row => creator('ximalaya', row))
}

export async function neteaseCloudSongs(offset = 0, limit = 200) {
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw Error('云盘分页参数无效')
  const root = await netease('v1/cloud/get', { offset: String(offset), limit: String(limit) }, true)
  const rows = array(root.data)
  const items = tracks('netease', rows.map(r => {
    const s = r.simpleSong || {}
    return { ...s, id: s.id > 0 ? s.id : r.songId, name: s.name || r.songName || clean(r.fileName).replace(/\.[^.]+$/, ''),
      dt: s.dt || r.duration, ar: s.ar || s.artists || [{ name: r.artist }], al: s.al || s.album || { name: r.album },
      picUrl: r.cover, cloud: true }
  }))
  const total = Number(root.count ?? rows.length)
  const more = root.hasMore ?? offset + rows.length < total
  if ((!items.length && rows.length) || (!rows.length && more)) throw Error('网易云云盘分页异常')
  return { tracks: items, nextOffset: more ? offset + rows.length : undefined, total,
    usedBytes: Number(root.size) || 0, maxBytes: Number(root.maxSize) || 0 }
}

export async function addNeteasePlaylistTracks(id: string, songIds: string[], checkToken?: string) {
  const ids = [...new Set(songIds.map(numeric))]
  if (!ids.length) throw Error('未选择歌曲')
  const tracks = ids.join(',')
  const root = await netease('playlist/manipulate/tracks', { op: 'add', pid: numeric(id), id, tracks,
    trackIds: '[' + tracks + ']', imme: 'true', ...(checkToken ? { checkToken } : {}) }, true)
  if (root.body?.code != null && +root.body.code !== 200) throw Error(root.body.message || '加入歌单失败 ' + root.body.code)
}
export async function biliVideoParts(bvid: string): Promise<Track[]> {
  if (!/^BV[a-zA-Z0-9]+$/.test(bvid)) throw Error('BV 号无效')
  const { data, code, message } = await json('https://api.bilibili.com/x/web-interface/view?bvid=' + bvid,
    { headers: { ...biliHeaders, Cookie: cookie('bilibili') }, redirect: false })
  if (+code !== 0 || !data?.aid) throw Error(message || 'B 站视频读取失败')
  return array(data.pages).map((row, i) => {
    const p = String(row.page || i + 1), cid = numeric(String(row.cid))
    return { id: 'bilibili:' + bvid + (p === '1' ? '' : ':' + cid), platform: 'bilibili', platformId: bvid,
      title: clean(data.pages.length > 1 && row.part || data.title), artist: clean(data.owner?.name),
      cover: cover(row.first_frame || data.pic), durationSec: +row.duration || undefined,
      raw: { aid: String(data.aid), cid, p } }
  })
}
export type SharedLink =
  | { platform: 'netease', kind: 'playlist' | 'artist' | 'song', id: string }
  | { platform: 'bilibili', kind: 'uploader' | 'video', id: string, page?: number }
  | { platform: 'youtube', kind: 'video', id: string }
  | { platform: 'qq', kind: 'song', id: string }
  | { platform: 'kugou', kind: 'share', url: string }
export function recognizeSharedLink(text: string): SharedLink | undefined {
  const yt = /\b(?:youtu\.be\/|youtube\.com\/watch\?(?:[^\s#]*&)?v=)([\w-]{11})(?![\w-])/i.exec(text)
  if (yt) return { platform: 'youtube', kind: 'video', id: yt[1] }
  const space = /\bspace\.bilibili\.com\/(\d+)/i.exec(text)
  if (space) return { platform: 'bilibili', kind: 'uploader', id: space[1] }
  const wy = /\b163\.com\/[^\s?]*?(playlist|artist|song)\b[^\s]*?[?&]id=(\d+)/i.exec(text)
  if (wy) return { platform: 'netease', kind: wy[1].toLowerCase() as 'playlist' | 'artist' | 'song', id: wy[2] }
  const qq = /\bqq\.com\/\S*?(?:songDetail\/|[?&]songmid=)([a-zA-Z0-9]+)/i.exec(text)
  if (qq) return { platform: 'qq', kind: 'song', id: qq[1] }
  const kg = /https?:\/\/(?:[\w-]+\.)*kugou\.com\/[^\s]+/i.exec(text)
  if (kg) return { platform: 'kugou', kind: 'share', url: kg[0] }
  const bv = /(?:^|[^a-zA-Z0-9])(BV1[a-zA-Z0-9]{9})(?![a-zA-Z0-9])([^\s#]*)/.exec(text)
  if (bv) return { platform: 'bilibili', kind: 'video', id: bv[1], page: Number(/[?&]p=(\d+)/.exec(bv[2])?.[1]) || undefined }
}
