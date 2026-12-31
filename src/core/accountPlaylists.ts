import { cookieFields, cookieHeader, qqCredentials, windows } from './credentials'
import type { Fields, PlaylistResult, AccountPlaylist } from './types'
import { clean, cover, json, query, type Row } from './http'

export async function biliFolders(headers: Fields, checkAccount?: () => void, collected = false): Promise<AccountPlaylist[]> {
  if (!headers.Cookie) throw Error('请先登录 B 站以搜索自己的收藏夹')
  const root = 'https://api.bilibili.com/x/'
  const nav = await json(root + 'web-interface/nav', { headers, redirect: false })
  checkAccount?.()
  const up_mid = Number(nav.data?.mid)
  if (+nav.code !== 0 || !nav.data?.isLogin || !(up_mid > 0)) throw Error('请重新登录 B 站')
  async function folders(favorite: boolean) {
    const out = new Map<string, AccountPlaylist>()
    let total = 0
    let rawSeen = 0
    for (let pn = favorite ? 1 : 0; pn <= 500; pn++) {
      checkAccount?.()
      const path = favorite ? 'collected/list' : pn ? 'created/list' : 'created/list-all'
      const params = { up_mid, ...(favorite ? { platform: 'web' } : { web_location: '333.1387' }), ...(pn ? { pn, ps: 20 } : {}) }
      const r = await json(root + 'v3/fav/folder/' + path + '?' + query(params), { headers, redirect: false })
      checkAccount?.()
      if (+r.code !== 0) throw Error(r.message || 'B 站收藏夹读取失败 ' + r.code)
      // Bilibili returns `data: null` or `data: { count: 0, list: null }` when empty.
      if (r.data == null) {
        if (pn <= 1) return [...out.values()]
        throw Error('B 站收藏夹分页不完整')
      }
      const rawList = r.data.list
      const list = Array.isArray(rawList) ? rawList : (rawList == null && Number(r.data.count || 0) === 0 ? [] : undefined)
      if (!Array.isArray(list)) throw Error('B 站未返回收藏夹列表')
      total = Math.max(total, Number(r.data.count) || 0)
      const before = out.size
      let validInPage = 0
      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const title = clean(item.title || item.name)
        const mid = Number(item.mid || item.upper?.mid || 0)
        const season = Number(item.season_id || item.series_id || 0)
        const itemId = Number(item.id || season || 0)
        const collection = +item.type === 21 || (!item.type && season > 0)
        const valid = Boolean(title) && (collection ? mid > 0 && (season > 0 || itemId > 0) : itemId > 0)
        if (!valid) continue
        validInPage++
        const id = collection ? 'season:' + mid + ':' + (season || itemId) : String(itemId)
        const count = item.media_count ?? item.total
        out.set(id, { platform: 'bilibili', id, title, kind: favorite ? 'favorite' : 'created',
          cover: cover(item.cover), trackCount: count != null && +count >= 0 ? +count : undefined })
      }
      if (list.length > 0 && validInPage === 0) {
        // Only treat as protocol error when no deleted/invalid marker is present and every item is malformed.
        const looksDeleted = list.every(item =>
          !item || Number(item.state) === 1 || Number(item.id || 0) === 0 || !clean(item.title || item.name) ||
          (+item.type === 21 && !(Number(item.mid || item.upper?.mid || 0) > 0))
        )
        if (!looksDeleted) throw Error('B 站收藏夹字段异常')
      }
      if (pn > 0) rawSeen += list.length
      else rawSeen = list.length
      const hasMore = Boolean(r.data.has_more)
      if (!hasMore && (rawSeen >= total || out.size >= total || (pn > 0 && list.length < 20))) return [...out.values()]
      if (pn === 0 && list.length >= total) return [...out.values()]
      // list-all may be truncated. Page 1 can overlap it entirely.
      if (pn && (!list.length || (before === out.size && validInPage > 0 && (favorite || pn > 1)))) {
        if (!hasMore && list.length === 0) return [...out.values()]
        throw Error('B 站收藏夹分页不完整')
      }
    }
    throw Error('B 站收藏夹分页超限')
  }
  const created = await folders(false)
  return collected ? [...created, ...await folders(true)] : created
}

export function qqAccount(headers: Fields) {
  const { uin, authst, tmeLoginType, values } = qqCredentials(cookieFields(headers.Cookie || ''))
  const comm = { g_tk: 5381, platform: 'yqq', ct: 24, cv: 4747474, uin, authst, tmeLoginType }
  headers = { ...headers, Cookie: cookieHeader(values), 'User-Agent': windows }
  async function request(module: string, method: string, param: Row): Promise<Row> {
    const root = await json('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST', body: JSON.stringify({ comm, req: { module, method, param } }), redirect: false,
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' }
    })
    const detailCode = method === 'GetLoginUserInfo' ? Number(root.req?.data?.code ?? 0) : 0
    if (Number(root.code ?? 0) !== 0 || root.req?.code == null || +root.req.code !== 0 || !root.req.data || detailCode !== 0) {
      const code = detailCode || root.req?.code || root.code
      const msg = root.req?.msg || root.req?.data?.errMsg || root.req?.data?.errtip || root.req?.data?.msg || root.message || '请检查登录状态'
      throw Error('QQ 音乐 ' + method + ' 失败 ' + code + ' ' + msg)
    }
    return root.req.data
  }
  return { request, uin }
}

function rows(data: Row, depth = 0): Row[] | undefined {
  if (depth > 4) return
  for (const key of ['v_playlist', 'playlist', 'list', 'disslist', 'v_fav_playlist', 'fav_playlist', 'diss_list', 'cdlist', 'v_diss', 'playlists']) {
    if (Array.isArray(data[key])) return data[key]
  }
  for (const key of ['mymusic', 'mydiss', 'data', 'info', 'fav', 'favorite']) {
    const child = data[key] && rows(data[key], depth + 1)
    if (child) return child
  }
  if (Number(data.total ?? data.total_num ?? data.totalNum ?? data.sum ?? data.count) === 0) return []
}

function summary(item: Row): PlaylistResult | undefined {
  if (!item || typeof item !== 'object') return
  const parts = [item, item.info, item.base, item.baseInfo, item.base_info, item.playlist, item.playlistInfo,
    item.playlist_info, item.dissInfo, item.diss_info, item.dirInfo, item.dir_info, item.data].filter(Boolean)
  const pick = (...keys: string[]) => parts.flatMap(p => keys.map(k => p[k])).find(v => v != null && String(v).trim())
  const positive = (...keys: string[]) => parts.flatMap(p => keys.map(k => Number(p[k])))
    .find(n => Number.isSafeInteger(n) && n > 0) ?? 0
  const dir = positive('dirid', 'dir_id')
  const id = positive('tid', 'disstid', 'id', 'dissid')
  const title = clean(pick('name', 'title', 'diss_name', 'dissname', 'dirName', 'dir_name'))
  if (!title || (!id && !dir)) return
  const count = Number(pick('song_cnt', 'songnum', 'songNum', 'song_num', 'song_count', 'songCount', 'songCnt', 'total_song_num', 'trackCount'))
  const pic = pick('picurl', 'picUrl', 'pic_url', 'logo', 'cover', 'coverUrl', 'cover_url', 'pic', 'imgurl')
  // RemotePlaylistRef persists a single opaque id. Keep both CgiGetDiss arguments.
  return { platform: 'qq', id: dir > 0 ? id + ':' + dir : String(id), title,
    cover: cover(typeof pic === 'object' ? pic.url || pic.picurl || pic.picUrl || pic.default_url : pic),
    trackCount: count >= 0 ? count : undefined }
}

export async function qqPlaylists(headers: Fields, checkAccount?: () => void) {
  const { request, uin } = qqAccount(headers)
  const playlists = new Map<string, AccountPlaylist>()
  function append(data: Row, kind: 'created' | 'favorite') {
    const raw = rows(data)
    if (!raw) throw Error('QQ 音乐未返回歌单列表')
    const parsed = raw.map(summary).filter((item): item is PlaylistResult => !!item)
    if (raw.length && !parsed.length) throw Error('QQ 音乐歌单格式异常')
    for (const item of parsed) playlists.set(kind + ':' + item.id, {
      ...item, kind: kind === 'created' && (item.id.endsWith(':201') || /^我喜欢(的音乐)?$/.test(item.title)) ? 'liked' : kind
    })
    return raw.length
  }
  append(await request('music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin }), 'created')
  for (let offset = 0, page = 0; page < 100; page++) {
    checkAccount?.()
    const before = playlists.size
    const count = append(await request('music.musicasset.PlaylistFavRead', 'GetPlaylistFavInfo', { uin, offset, size: 50 }), 'favorite')
    if (count < 50) return [...playlists.values()]
    if (playlists.size === before) throw Error('QQ 音乐收藏歌单分页重复')
    offset += count
  }
  throw Error('QQ 音乐收藏歌单未能完整加载')
}
