import { biliFolders, qqPlaylists } from './accountPlaylists'
import { neteaseProfile } from './accounts'
import { accountGuard, kgCredentials } from './credentials'
import { clean, cover, type Row } from './http'
import { netease } from './netease'
import { biliHeaders, qqHeaders } from './credentials'
import { kgRequest } from './signing'
import { loadJSON, saveJSON } from './store'
import type { PlatformId, AccountPlaylist, PlaylistResult, Track } from './types'
import { xmGet, xmRows } from './ximalaya'

type Batch = { items: Row[], total?: number, more?: boolean }
async function pages<T extends { id: string, title: string }>(check: () => void, size: number,
  load: (page: number, offset: number) => Promise<Batch>, parse: (rows: Row[], offset: number) => T[]) {
  const result = new Map<string, T>()
  let total: number | undefined, offset = 0
  for (let page = 1; page <= 500; page++) {
    check()
    const batch = await load(page, offset)
    check()
    const { items, more } = batch
    if (!Array.isArray(items) || items.some(r => !r || typeof r !== 'object')) throw Error('平台未返回有效列表')
    if (batch.total != null && +batch.total >= 0) total = +batch.total
    const before = result.size
    for (const item of parse(items, offset)) {
      if (!item.title || !item.id) throw Error('平台列表条目缺少标题或 ID')
      result.set(item.id, item)
    }
    if (items.length && result.size === before) throw Error('列表解析失败或分页重复')
    offset += items.length
    if (more !== true && (total != null ? result.size >= total : more === false || items.length < size))
      return [...result.values()]
    if (!items.length || more === false) throw Error('列表分页提前结束')
  }
  throw Error('平台列表超出分页上限')
}

function kgBatch(data: Row): Batch {
  const total = data.total ?? data.total_count ?? data.totalcount
  const items = ['info', 'list', 'lists', 'songs', 'songlist', 'song_list', 'files', 'file_list', 'playlist']
    .map(key => data[key]).find(Array.isArray)
  if (!items && Number(total) !== 0) throw Error('酷狗未返回列表')
  return { items: items ?? [], total }
}
const cloud = 'cloudlist.service.kugou.com'
function kgList(r: Row): AccountPlaylist {
  const part = (x: unknown) => x && x !== '0' && /^[\w-]+$/.test(String(x)) ? String(x) : ''
  const list = part(r.listid || r.list_id), global = part(r.global_collection_id || r.globalCollectionId)
  if (!list && !global) throw Error('酷狗歌单缺少 ID')
  const title = clean(r.name || r.listname || r.list_name || r.title || r.specialname)
  const type = String(r.type).toLowerCase(), collect = String(r.collect ?? r.is_collect ?? r.is_collected)
  const kind = ['1', 'true'].includes(collect) ? 'favorite'
    : /^(1|true)$/.test(String(r.is_default ?? r.is_like)) || /^我喜欢(的音乐)?$/.test(title) || type === 'like' ? 'liked'
    : ['2', 'collect', 'favorite'].includes(type) ? 'favorite'
    : ['0', '1', 'created'].includes(type) || ['0', 'false'].includes(collect) ? 'created' : 'other'
  const count = r.count ?? r.song_count ?? r.songcount ?? r.songCount ?? r.songnum ?? r.songNum ?? r.song_num ?? r.file_count ?? r.total
  return { platform: 'kugou', id: 'kg:' + list + ':' + global, title, kind, trackCount: +count >= 0 ? +count : undefined,
    cover: cover(r.pic || r.picurl || r.pic_url || r.img || r.image || r.imgurl || r.img_url || r.cover?.url || r.cover || r.coverurl || r.cover_url || r.coverUrl || r.album_img || r.album_cover) }
}
export async function kgPlaylistRows(id: string) {
  const match = /^kg:([\w-]*):([\w-]*)$/.exec(id)
  if (!match || !(match[1] || match[2])) throw Error('酷狗歌单 ID 无效')
  const [, list, global] = match
  const { auth, check } = accountGuard('kugou'), user = kgCredentials(auth)
  const errors = []
  for (const isCloud of [true, false]) {
    if (!(isCloud ? list : global)) continue
    try {
      return await pages(check, 100, async (page, offset) => kgBatch(isCloud
        ? await kgRequest('/v4/get_list_all_file_v3', user, cloud, {
          listid: Number.isSafeInteger(+list) ? +list : list, ...user, type: 0, page, pagesize: 100, area_code: 1, allplatform: 1, show_cover: 1
        })
        : await kgRequest('/pubsongs/v2/get_other_list_file_nofilt', { ...user, global_collection_id: global, area_code: 1,
          plat: 1, type: 1, mode: 1, personal_switch: 1, extend_fields: 'abtags,hot_cmt,popularization', begin_idx: offset, pagesize: 100 }, '')),
      rows => rows.map(r => ({ id: clean(r.hash || r.filehash || r.file_hash || r.FileHash || r.audio_id || r.audioid || r.Audioid),
        title: clean(r.songname || r.song_name || r.SongName || r.title || r.filename || r.file_name || r.FileName || r.name), row: r })))
    } catch (e) { check(); errors.push(String(e)) }
  }
  throw Error('酷狗曲目读取失败 ' + errors.join(' / '))
}

const xm = 'https://www.ximalaya.com/revision/'
async function xmPage(path: string, key: string, page: number): Promise<Batch> {
  const { data } = await xmGet(xm + 'my/' + path + '?pageNum=' + page + '&pageSize=20')
  return { items: data?.[key], total: data?.totalCount, more: data?.hasMore }
}
export function ximalayaLikedTracks(): Promise<Track[]> {
  return pages(accountGuard('ximalaya').check, 20, p => xmPage('getLikeTracks', 'tracksList', p), rows => xmRows(rows))
}
export function ximalayaSubscriptions(): Promise<PlaylistResult[]> {
  return pages(accountGuard('ximalaya').check, 20, p => xmPage('getSubscriptionSynthesize', 'albumsInfo', p), rows => xmRows(rows, true))
}
export async function ximalayaAnchorAlbums(uid: string) {
  if (!/^[1-9]\d*$/.test(uid)) throw Error('主播 ID 无效')
  const { data } = await xmGet(xm + 'user?uid=' + uid, 'https://www.ximalaya.com/zhubo/' + uid + '/')
  const list = data?.pubPageInfo?.pubInfoList ?? data?.pubInfoList ?? data?.albumList
  if (!Array.isArray(list)) throw Error('喜马拉雅未返回主播专辑列表')
  const albums = xmRows(list, true)
  const total = Number(data.pubPageInfo?.totalCount ?? data.totalCount ?? list.length)
  if (list.length && !albums.length) throw Error('主播专辑无法解析')
  return { albums, total }
}
export async function syncAccountPlaylists(platform: PlatformId): Promise<AccountPlaylist[]> {
  const { auth, check } = accountGuard(platform)
  let result: AccountPlaylist[]
  switch (platform) {
    case 'qq': result = await qqPlaylists({ ...qqHeaders, Cookie: auth }, check); break
    case 'bilibili': result = await biliFolders({ ...biliHeaders, Cookie: auth }, check, true); break
    case 'kugou': {
      const user = kgCredentials(auth)
      result = await pages(check, 100, async page => kgBatch(await kgRequest('/v7/get_all_list', { plat: 1, ...user },
        cloud, { ...user, total_ver: 979, type: 2, page, pagesize: 100 })), rows => rows.map(kgList))
      break
    }
    case 'netease': {
      const uid = String((await neteaseProfile()).userId)
      result = await pages<AccountPlaylist>(check, 30, async (_, offset) => {
        const r = await netease('user/playlist', { uid, offset: String(offset), limit: '30', includeVideo: 'true' }, true)
        return { items: r.playlist, more: r.more }
      }, (rows, offset) => rows.map((r, i) => ({
        platform, id: r.id > 0 ? String(r.id) : '', title: clean(r.name), cover: cover(r.coverImgUrl || r.picUrl),
        trackCount: r.trackCount >= 0 ? +r.trackCount : undefined,
        kind: r.subscribed === true || +r.subscribed === 1 || r.creator?.userId > 0 && String(r.creator.userId) !== uid ? 'favorite'
          : +r.specialType === 5 || offset + i === 0 && /喜欢的音乐/.test(r.name) ? 'liked' : 'created'
      })))
      break
    }
    case 'ximalaya': {
      const { data } = await xmGet(xm + 'main/getCurrentUser')
      const uid = String(data?.uid || data?.id)
      if (!(+uid > 0) || data.isLogin === false || data.isLoginBan) throw Error('喜马拉雅登录失效')
      check()
      const favorites = await ximalayaSubscriptions()
      check()
      const { albums, total } = await ximalayaAnchorAlbums(uid)
      if (total > albums.length) throw Error('喜马拉雅仅返回部分公开自建专辑 ' + albums.length + '/' + total)
      result = [...albums.map(r => ({ ...r, kind: 'created' as const })), ...favorites.map(r => ({ ...r, kind: 'favorite' as const }))]
      break
    }
    default: throw Error('该平台不支持账号歌单同步')
  }
  check()
  return result
}
export async function isAccountPlaylistFavorite(platform: PlatformId, id: string) {
  if (platform === 'ximalaya') return (await ximalayaSubscriptions()).some(r => r.id === id)
  return (await syncAccountPlaylists(platform)).some(r => r.kind === 'favorite' && (r.id === id ||
    platform === 'qq' && id.split(':')[0] !== '0' && r.id.split(':')[0] === id.split(':')[0]))
}

// Mobile FavoritePlaylistRepository stores bookmarks locally, independently of subscriptions.
export const getLocalPlaylistFavorites = () => loadJSON<PlaylistResult[]>('echo.pc.favoritePlaylists.v1', [])
const matches = (a: PlaylistResult, b: PlaylistResult) => a.platform === b.platform && a.id === b.id
export const isLocalPlaylistFavorite = (list: PlaylistResult) => getLocalPlaylistFavorites().some(r => matches(r, list))
export function setLocalPlaylistFavorite(list: PlaylistResult, favorite: boolean) {
  if (!list.id || !list.title) throw Error('缺少歌单 ID 或标题')
  const next = getLocalPlaylistFavorites().filter(r => !matches(r, list))
  if (favorite) next.unshift(list)
  saveJSON('echo.pc.favoritePlaylists.v1', next)
}
