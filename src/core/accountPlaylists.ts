import type { Fields, PlaylistResult } from './types'
import { clean, cover, json, type Row } from './http'

export async function biliFolders(headers: Fields, checkAccount?: () => void): Promise<PlaylistResult[]> {
  if (!headers.Cookie) throw Error('请先登录 B 站以搜索自己的收藏夹')
  const root = 'https://api.bilibili.com/x/'
  const nav = await json(root + 'web-interface/nav', { headers, redirect: false })
  checkAccount?.()
  if (+nav.code !== 0 || !nav.data?.isLogin || !(Number(nav.data.mid) > 0)) throw Error('请重新登录 B 站')
  const r = await json(root + 'v3/fav/folder/created/list-all?up_mid=' + Number(nav.data.mid), { headers, redirect: false })
  if (+r.code !== 0) throw Error(r.message || 'B 站收藏夹读取失败')
  return (r.data?.list || []).flatMap((item: Row) => {
    const title = clean(item.title)
    return title && Number(item.id) > 0 ? [{
      platform: 'bilibili', id: String(item.id), title, trackCount: Number(item.media_count) || 0
    }] : []
  })
}

export function qqAccount(headers: Fields) {
  const values = new Map<string, string>()
  for (const pair of (headers.Cookie || '').split(';')) {
    const separator = pair.indexOf('=')
    if (separator > 0) values.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim())
  }
  const uin = (values.get('qqmusic_uin') || values.get('uin'))?.replace(/^o?0*(?=\d+$)/, '')
  const authst = values.get('qqmusic_key') || values.get('qm_keyst')
  if (!uin || uin === '0' || !authst) throw Error('请先登录 QQ 音乐以访问自己的歌单')
  const comm = { g_tk: 5381, platform: 'yqq', ct: 24, cv: 4747474, uin, authst, tmeLoginType: values.get('tmeLoginType') || '1' }
  async function request(module: string, method: string, param: Row): Promise<Row> {
    const root = await json('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST', body: JSON.stringify({ comm, req: { module, method, param } }), redirect: false,
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' }
    })
    if (+root.code || +root.req?.code !== 0 || !root.req.data) throw Error(root.req?.msg || 'QQ 音乐歌单读取失败')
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
  // RemotePlaylistRef persists a single opaque id. Keep both CgiGetDiss arguments.
  return { platform: 'qq', id: dir > 0 ? id + ':' + dir : String(id), title,
    cover: cover(pick('picurl', 'picUrl', 'pic_url', 'logo', 'cover', 'coverUrl', 'cover_url', 'pic', 'imgurl')),
    trackCount: count >= 0 ? count : undefined }
}

export async function qqPlaylists(headers: Fields, checkAccount?: () => void) {
  const { request, uin } = qqAccount(headers)
  const playlists = new Map<string, PlaylistResult>()
  function append(data: Row) {
    const raw = rows(data)
    if (!raw) throw Error('QQ 音乐未返回歌单列表')
    const parsed = raw.map(summary).filter((item): item is PlaylistResult => !!item)
    if (raw.length && !parsed.length) throw Error('QQ 音乐歌单格式异常')
    for (const item of parsed) playlists.set(item.id, item)
    return raw.length
  }
  append(await request('music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin }))
  for (let offset = 0, page = 0; page < 100; page++) {
    checkAccount?.()
    const before = playlists.size
    const count = append(await request('music.musicasset.PlaylistFavRead', 'GetPlaylistFavInfo', { uin, offset, size: 50 }))
    if (count < 50) return [...playlists.values()]
    if (playlists.size === before) throw Error('QQ 音乐收藏歌单分页重复')
    offset += count
  }
  throw Error('QQ 音乐收藏歌单未能完整加载')
}
