import { cookieFields, cookieHeader, qqCredentials, windows } from './credentials'
import type { Fields, PlaylistResult, AccountPlaylist } from './types'
import { clean, cover, json, parse, query, request as httpRequest, type Reply, type Row } from './http'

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

function isRow(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function integer(value: unknown) {
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) value = Number(value)
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined
}

export const qqMusicuEndpoint = 'https://u.y.qq.com/cgi-bin/musicu.fcg'

export function qqMusicuData(reply: Reply, scene: string, exchange = false): Row {
  if (reply.status < 200 || reply.status >= 300) throw Error(scene + ' HTTP ' + reply.status)
  if (!reply.body.trim()) throw Error(scene + ' 响应为空')
  let root: Row
  try { root = parse(reply.body, qqMusicuEndpoint) }
  catch { throw Error(scene + ' 响应格式异常，无法解析 JSON') }
  function checkCode(node: Row, field: string) {
    const code = integer(node.code)
    if (code === 0) return
    const msg = [node, root.req?.data, root.req, root].filter(isRow)
      .flatMap(r => [r.msg, r.message, r.errMsg, r.errtip, r.errTip2]).find(v => typeof v === 'string' && v.trim())
    const reason = code == null ? field + ' 缺失或无效' : field + '=' + code
    const hint = !exchange && (code === 10006 || code === 1000 || code === 1001) ? '，请重新登录 QQ 音乐' : ''
    throw Error(scene + ' 失败（' + reason + '）' + (msg || '') + hint)
  }
  if (exchange || root.code !== undefined) checkCode(root, 'code')
  if (!isRow(root.req)) throw Error(scene + ' 响应缺少 req')
  checkCode(root.req, 'req.code')
  if (!isRow(root.req.data)) throw Error(scene + ' 响应缺少 req.data')
  if (root.req.data.code !== undefined) checkCode(root.req.data, 'req.data.code')
  return root.req.data
}

const errorMessage = (err: unknown) => err instanceof Error ? err.message : String(err)

export function qqAccount(headers: Fields) {
  const { uin, authst, tmeLoginType, values } = qqCredentials(cookieFields(headers.Cookie || ''))
  const comm = { g_tk: 5381, platform: 'yqq', ct: 24, cv: 4747474, uin, authst, tmeLoginType }
  headers = { ...headers, Cookie: cookieHeader(values), 'User-Agent': windows }
  async function request(module: string, method: string, param: Row): Promise<Row> {
    const scene = 'QQ 音乐 ' + method
    const reply = await httpRequest(qqMusicuEndpoint, {
      method: 'POST', body: JSON.stringify({ comm, req: { module, method, param } }), redirect: false,
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' }
    }).catch(err => { throw Error(scene + ' 请求失败，' + errorMessage(err)) })
    return qqMusicuData(reply, scene)
  }
  return { request, uin }
}

const containers = ['mymusic', 'mydiss', 'data', 'info', 'fav', 'favorite']
const playlistKeys = ['v_playlist', 'playlist', 'disslist', 'v_fav_playlist', 'fav_playlist', 'diss_list', 'cdlist', 'v_diss', 'playlists']

function playlistParts(item: Row) {
  return [item, item.info, item.base, item.baseInfo, item.base_info, item.playlist, item.playlistInfo,
    item.playlist_info, item.dissInfo, item.diss_info, item.extra, item.dirInfo, item.dir_info, item.data].filter(isRow)
}

function hasPlaylistIdentity(item: unknown) {
  return isRow(item) && playlistParts(item).some(part =>
    ['tid', 'disstid', 'dissid', 'dirid', 'dir_id'].some(key => (integer(part[key]) ?? 0) > 0))
}

type PlaylistPage = { items: unknown[], rawCount: number, total: number | undefined }

function rows(data: Row): PlaylistPage | undefined {
  const rank = { root: 0, container: 1, inferred: 2, recursive: 3 }
  const candidates: (PlaylistPage & { rank: number })[] = []
  let empty: PlaylistPage | undefined

  function visit(node: Row, depth: number, trusted: boolean, parentTotal?: number) {
    if (depth > 4) return
    const reported = ['total', 'total_num', 'totalNum', 'sum', 'count']
      .map(key => integer(node[key])).find(n => n != null && n >= 0) ?? parentTotal
    // An unrelated info.count=0 must not turn a positive page total into an empty success.
    const total = reported === 0 && parentTotal ? parentTotal : reported
    if (trusted && total === 0) empty ??= { items: [], rawCount: 0, total }
    const directRank = depth === 0 ? rank.root : trusted ? rank.container : rank.recursive
    for (const key of playlistKeys) {
      const items = node[key]
      if (Array.isArray(items)) candidates.push({ rank: directRank, items, rawCount: items.length, total })
    }
    // A generic list can use plain IDs only along a known path from the page root.
    if (trusted && Array.isArray(node.list)) {
      candidates.push({ rank: directRank, items: node.list, rawCount: node.list.length, total })
    }
    const entries = Object.entries(node)
    for (const [key, value] of entries) {
      if (!Array.isArray(value) || playlistKeys.includes(key) || (trusted && key === 'list')) continue
      // One playlist identity qualifies the whole array. Summary parsing handles each row.
      if (value.some(hasPlaylistIdentity)) {
        candidates.push({ rank: trusted ? rank.inferred : rank.recursive, items: value, rawCount: value.length, total })
        break
      }
    }
    for (const key of containers) {
      if (isRow(node[key])) visit(node[key], depth + 1, trusted, total)
    }
    for (const [key, value] of entries) {
      if (isRow(value) && !containers.includes(key)) visit(value, depth + 1, false, total)
    }
  }
  visit(data, 0, true)
  // Stable sorting preserves discovery order within each rank. Empty pages are fallbacks only.
  candidates.sort((a, b) => a.rank - b.rank)
  return candidates.find(page => page.rawCount) ?? candidates[0] ?? empty
}

function summary(item: unknown): PlaylistResult | undefined {
  if (!isRow(item)) return
  const parts = playlistParts(item)
  const values = (...keys: string[]) => parts.flatMap(p => keys.map(k => p[k]))
  const text = (v: unknown) => typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null'
  const positive = (...keys: string[]) => values(...keys).map(integer).find(n => n != null && n > 0) ?? 0
  const dir = positive('dirid', 'dir_id')
  const id = positive('tid', 'disstid', 'id', 'dissid')
  const title = clean(values('name', 'title', 'diss_name', 'dissname', 'dirName', 'dir_name').find(text))
  if (!title || (!id && !dir)) return
  // Prefer a nested song count to a generic outer count, including an explicit zero.
  const countParts = [...parts, ...[item.songInfo, item.song_info, item.songlist, item.songList].filter(isRow)]
  const trackCount = ['song_cnt', 'songnum', 'songNum', 'song_num', 'song_count', 'songCount', 'songCnt',
    'total_song_num', 'trackCount', 'track_count', 'total', 'count', 'num']
    .flatMap(key => countParts.map(p => integer(p[key]))).find(n => n != null && n >= 0)
  const pic = values('picurl', 'picUrl', 'pic_url', 'logo', 'cover', 'coverUrl', 'cover_url', 'pic',
    'imgurl', 'imgUrl', 'diss_cover', 'dir_picurl', 'dirPicUrl', 'dir_pic_url')
    .map(v => isRow(v) ? [v.url, v.picurl, v.picUrl, v.default_url].find(text) : v).find(text)
  // RemotePlaylistRef persists a single opaque id. Keep both CgiGetDiss arguments.
  return { platform: 'qq', id: dir > 0 ? id + ':' + dir : String(id), title,
    cover: cover(pic), trackCount }
}

// Strict callers (search, favorite checks) must never treat incomplete data as
// a complete list. The library can render the successful parts with this error.
export class QQPlaylistSyncError extends Error {
  readonly items: AccountPlaylist[]
  constructor(message: string, items: AccountPlaylist[]) {
    super(message)
    this.items = items
  }
}

export async function qqPlaylists(headers: Fields, checkAccount?: () => void) {
  const { request, uin } = qqAccount(headers)
  const playlists = new Map<string, AccountPlaylist>()
  function append(data: Row, kind: 'created' | 'favorite', offset = 0, knownTotal?: number) {
    const scene = kind === 'created' ? '自建歌单' : '收藏歌单'
    const page = rows(data)
    if (!page) throw Error('QQ 音乐未返回歌单列表（' + scene + ' req.data）')
    const { items, rawCount } = page
    const total = Math.max(page.total ?? 0, knownTotal ?? 0)
    if (!rawCount && total > offset) throw Error('QQ 音乐' + scene + '返回空页，已读取 ' + offset + '/' + total)
    const parsed = items.map(summary).filter((item): item is PlaylistResult => !!item)
    if (rawCount && !parsed.length) throw Error('QQ 音乐歌单格式异常（' + scene + '缺少有效 ID 或名称）')
    for (const item of parsed) playlists.set(kind + ':' + item.id, {
      ...item, kind: kind === 'created' && (item.id.endsWith(':201') || /^我喜欢(的音乐)?$/.test(item.title)) ? 'liked' : kind
    })
    return { rawCount, total }
  }
  const failures: string[] = []
  try {
    append(await request('music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin }), 'created')
  } catch (err) {
    failures.push('自建歌单加载失败，' + errorMessage(err))
  }
  let offset = 0
  let knownTotal: number | undefined
  for (let page = 1; page <= 100; page++) {
    checkAccount?.()
    try {
      const before = playlists.size
      const data = await request('music.musicasset.PlaylistFavRead', 'GetPlaylistFavInfo', { uin, offset, size: 50 })
      const { rawCount, total } = append(data, 'favorite', offset, knownTotal)
      if (rawCount < 50) break
      if (playlists.size === before) throw Error('QQ 音乐收藏歌单分页重复')
      if (page === 100) throw Error('QQ 音乐收藏歌单未能完整加载，已达分页上限')
      knownTotal = total
      offset += rawCount
    } catch (err) {
      failures.push(`收藏歌单第 ${page} 页加载失败，${errorMessage(err)}`)
      break
    }
  }
  checkAccount?.()
  const items = [...playlists.values()]
  if (failures.length) throw new QQPlaylistSyncError(failures.join('；'), items)
  return items
}
