import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  biliMusicHot, biliMusicRankPeriods, biliMusicRankTracks,
  neteaseDailySongs, neteasePersonalFM, neteaseNewSongs, neteaseDailyPlaylists,
  neteasePersonalizedPlaylists, neteaseHighQualityPlaylists, neteaseTopPlaylists,
  saveAccount, removeAccount
} from '../src/core'
import * as signing from '../src/core/signing'
import { biliPart, tracks } from '../src/core/search'
import { desktop } from '../src/core/http'
import { trackIdentity } from '../src/core/store'

const network = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
function reply(data: unknown) {
  network.mockResolvedValueOnce(new Response(JSON.stringify(data)))
}
function request(index = 0) {
  const [url, init] = network.mock.calls[index]
  return { url: new URL(url), headers: new Headers(init.headers), method: init.method, body: String(init.body) }
}
beforeEach(() => {
  network.mockReset()
  vi.stubGlobal('fetch', network)
  vi.spyOn(signing, 'weapi')
})
afterEach(() => {
  removeAccount('netease')
  removeAccount('bilibili')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('private sections reject anonymous and incomplete sessions before requesting data', async () => {
  await expect(neteaseDailySongs()).rejects.toThrow(/请先登录/)
  saveAccount({ platform: 'netease', cookie: 'X_MUSIC_U=guest; MUSIC_U=; __csrf=abc' })
  await expect(neteasePersonalFM()).rejects.toThrow(/请先登录/)
  await expect(neteaseDailyPlaylists()).rejects.toThrow(/请先登录/)
  expect(network).not.toHaveBeenCalled()
})

test('daily songs use the saved WEAPI session and desktop track identity', async () => {
  const cookie = 'MUSIC_U=session; __csrf=token+1'
  saveAccount({ platform: 'netease', cookie })
  reply({ code: 200, data: { dailySongs: [
    null, { id: 0, name: '无效' }, { id: 1, name: '' },
    { id: 42, name: '<em>歌</em>', ar: [{ name: '甲' }, { name: '乙' }], al: { id: 3, name: '专辑', picUrl_str: 'http://img/a' }, dt: 121500 }
  ] } })
  expect(await neteaseDailySongs(true)).toMatchObject([{
    platform: 'netease', platformId: '42', id: 'netease:42', title: '歌', artist: '甲、乙', album: '专辑',
    durationSec: 121.5, cover: 'https://img/a?param=300y300', raw: { albumId: '3' }
  }])
  const { url, method, headers, body } = request()
  expect(method).toBe('POST')
  expect(url.href).toBe('https://music.163.com/weapi/v3/discovery/recommend/songs?csrf_token=token%2B1')
  expect(headers.get('Cookie')).toBe(cookie)
  expect(headers.get('Content-Type')).toContain('application/x-www-form-urlencoded')
  expect(new URLSearchParams(body).get('encSecKey')).toHaveLength(256)
  expect(new URLSearchParams(body).get('params')).toBeTruthy()
  expect(headers.get('User-Agent')).toBe(desktop)
  expect(signing.weapi).toHaveBeenCalledWith({ afresh: 'true', csrf_token: 'token+1' })
})

test('personal FM reads a data array and never substitutes public songs after expiry', async () => {
  saveAccount({ platform: 'netease', cookie: 'MUSIC_U=session' })
  reply({ code: 200, data: [{ id: 7, name: '电台', artists: [{ name: '歌手' }], album: { name: 'A' }, duration: 2000 }] })
  expect(await neteasePersonalFM(1)).toMatchObject([{ id: 'netease:7', album: 'A', artist: '歌手', durationSec: 2 }])
  expect(request().url.pathname).toBe('/weapi/v1/radio/get')
  reply({ code: 301, data: [{ id: 1, name: '过期' }] })
  await expect(neteasePersonalFM()).rejects.toThrow(/重新登录/)
  expect(network).toHaveBeenCalledTimes(2)
})

test('private FM fills short batches in order, stops on duplicates and caps requests at ten', async () => {
  saveAccount({ platform: 'netease', cookie: 'MUSIC_U=session' })
  const batch = (...ids: number[]) => reply({ code: 200, data: ids.map(id => ({ id, name: '歌曲' + id })) })
  batch(3, 2)
  batch(2, 1)
  batch(3)
  expect((await neteasePersonalFM()).map(t => t.platformId)).toEqual(['3', '2', '1'])
  expect(network).toHaveBeenCalledTimes(3)
  for (let id = 1; id <= 10; id++) batch(id)
  expect(await neteasePersonalFM()).toHaveLength(10)
  expect(network).toHaveBeenCalledTimes(13)
})

test('logout during the request discards personal results', async () => {
  saveAccount({ platform: 'netease', cookie: 'MUSIC_U=session' })
  network.mockImplementationOnce(async () => {
    removeAccount('netease')
    return Response.json({ code: 200, recommend: [{ id: 25, name: '个人推荐' }] })
  })
  await expect(neteaseDailyPlaylists()).rejects.toThrow(/账号已切换/)
})

test('FM keeps earlier batches only on transient failures', async () => {
  saveAccount({ platform: 'netease', cookie: 'MUSIC_U=session' })
  const first = { code: 200, data: [{ id: 7, name: '电台' }] }
  reply(first)
  network.mockRejectedValueOnce(Error('offline'))
  expect(await neteasePersonalFM()).toMatchObject([{ id: 'netease:7' }])
  reply({ code: 500, message: '稍后重试' })
  await expect(neteasePersonalFM()).rejects.toThrow('稍后重试')
  reply(first)
  reply({ code: 301 })
  await expect(neteasePersonalFM()).rejects.toThrow('重新登录')
  reply(first)
  network.mockResolvedValueOnce(new Response(null, { status: 301 }))
  await expect(neteasePersonalFM()).rejects.toThrow('重新登录')
  reply(first)
  network.mockImplementationOnce(async () => {
    saveAccount({ platform: 'netease', cookie: 'MUSIC_U=another' })
    throw Error('offline')
  })
  await expect(neteasePersonalFM()).rejects.toThrow('账号已切换')
})

test('login during a public request keeps results and the outer song artwork', async () => {
  network.mockImplementationOnce(async () => {
    saveAccount({ platform: 'netease', cookie: 'MUSIC_U=new' })
    return Response.json({ code: 200, result: [
      { picUrl: '//img/new', song: { id: 7, name: '新歌', album: { picUrl: ' ' } } }
    ] })
  })
  expect(await neteaseNewSongs()).toMatchObject([{ id: 'netease:7', cover: 'https://img/new?param=300y300' }])
})

test('blank counters fall back to aliases, invalid counters stay unknown', async () => {
  reply({ code: 200, playlists: [
    { id: 1, name: '有数量', trackCount: ' ', songCount: '3', playCount: '', playcount: 0 },
    { id: 2, name: '未知', trackCount: '', playCount: -1, updateTime: 'Infinity' }
  ] })
  expect(await neteaseTopPlaylists()).toMatchObject([
    { trackCount: 3, playCount: 0 }, { trackCount: undefined, playCount: undefined, updateTime: undefined }
  ])
})

test('guest new songs use nested song IDs, preserve order and remove duplicates', async () => {
  const song = { id: 8, name: '新歌', ar: [], artists: [{ name: '歌手' }] }
  reply({ code: 200, result: [{ id: 1, song }, { id: 2, song }, { id: 9, name: '第二首' }] })
  expect(await neteaseNewSongs(2)).toMatchObject([{ id: 'netease:8', artist: '歌手' }, { id: 'netease:9' }])
  expect(request().url.pathname).toBe('/weapi/personalized/newsong')
  expect(request().headers.has('Cookie')).toBe(false)
  expect(signing.weapi).toHaveBeenCalledWith({ type: 'recommend', areaId: '0', limit: '2', csrf_token: '' })
})

test('daily and personalized playlists map cover and counters and retain the first valid ID', async () => {
  saveAccount({ platform: 'netease', cookie: 'MUSIC_U=session' })
  const item = { id: 25, name: '日推', picUrl: 'http://img/list', songCount: 12, playcount: 56 }
  reply({ code: 200, recommend: [item, { id: '25', name: '重复' }, { id: -2, name: '无效' }] })
  expect(await neteaseDailyPlaylists()).toMatchObject([{
    platform: 'netease', id: '25', title: '日推', cover: 'https://img/list', trackCount: 12, playCount: 56
  }])
  expect(request().url.pathname).toBe('/weapi/v1/discovery/recommend/resource')
  removeAccount('netease')
  reply({ code: 200, result: [{ id: '26', name: '推荐', coverUrl: '//img/b', trackCount: 0 }] })
  expect(await neteasePersonalizedPlaylists(6)).toMatchObject([{ id: '26', cover: 'https://img/b', trackCount: 0 }])
  expect(request(1).url.pathname).toBe('/weapi/personalized/playlist')
  expect(request(1).headers.has('Cookie')).toBe(false)
  expect(signing.weapi).toHaveBeenLastCalledWith({ limit: '6', csrf_token: '' })
})

test('high quality uses time cursor, top playlists use category, order and offset', async () => {
  const item = { id: 27, name: '精品', coverImgUrl: '//img/c', updateTime: 1200 }
  reply({ code: 200, playlists: [item] })
  expect(await neteaseHighQualityPlaylists('流行', 10, 1350)).toMatchObject([{ id: '27', cover: 'https://img/c', updateTime: 1200 }])
  expect(request().url.pathname).toBe('/weapi/playlist/highquality/list')
  expect(signing.weapi).toHaveBeenCalledWith({ cat: '流行', limit: 10, lasttime: 1350, total: true, csrf_token: '' })
  reply({ code: 200, data: { list: [item] } })
  expect(await neteaseTopPlaylists('ACG', 'hot', 10, 20)).toMatchObject([{ id: '27' }])
  expect(request(1).url.pathname).toBe('/weapi/playlist/list')
  expect(signing.weapi).toHaveBeenLastCalledWith({ cat: 'ACG', order: 'hot', limit: '10', offset: '20', total: 'true', csrf_token: '' })
})

test('empty results stay empty and service errors propagate', async () => {
  reply({ code: 200, result: [] })
  expect(await neteaseNewSongs()).toEqual([])
  reply({ code: -462, message: '请求受限' })
  await expect(neteaseTopPlaylists()).rejects.toThrow('请求受限')
  reply({ code: -412, message: '访问被拒绝' })
  await expect(biliMusicRankPeriods()).rejects.toThrow('访问被拒绝')
  reply({ code: 0, data: { list: [] } })
  await expect(biliMusicHot()).rejects.toThrow(/格式/)
})

test('Bilibili periods flatten year groups, read priod and sort latest first, with ID tie break', async () => {
  saveAccount({ platform: 'bilibili', cookie: 'SESSDATA=abc' })
  reply({ code: 0, data: { list: {
    2025: [{ ID: 5, priod: 52, publish_time: 1 }],
    2026: [{ ID: 0 }, { ID: 6, priod: 1, publish_time: 2 }, { ID: '7', priod: 2, publish_time: 2 }]
  } } })
  expect(await biliMusicRankPeriods(2)).toEqual([
    { id: 7, periodNumber: 2, publishTimeSec: 2 }, { id: 6, periodNumber: 1, publishTimeSec: 2 },
    { id: 5, periodNumber: 52, publishTimeSec: 1 }
  ])
  expect(request().url.href).toBe('https://api.bilibili.com/x/copyright-music-publicity/toplist/all_period?list_type=2')
  expect(request().headers.get('Cookie')).toBe('SESSDATA=abc')
  await expect(biliMusicRankTracks(0)).rejects.toThrow(/期数/)
  expect(network).toHaveBeenCalledTimes(1)
})

const nav = { code: -101, data: { wbi_img: {
  img_url: 'https://img/' + 'a'.repeat(32) + '.png', sub_url: 'https://img/' + 'b'.repeat(32) + '.png'
} } }
const creation = {
  music_title: '<em>榜单歌曲</em>', album: 'A', singer: '歌手', creation_aid: 2, creation_bvid: 'BVupload',
  creation_first_cid: 8, creation_nickname: '投稿人', creation_duration: 120, creation_cover: '//img/upload'
}

test('rank uses official MV metadata and its own CID, falls back per entry and skips unavailable songs', async () => {
  reply({ code: 0, data: { list: [
    { ...creation, mv_bvid: 'BVmv1', music_id: '123', rank: 1 },
    { music_title: '无视频', music_id: '99' },
    { ...creation, mv_bvid: 'BVmv2', music_title: '', creation_title: '投稿' }
  ] } })
  reply(nav)
  reply({ code: 0, data: { aid: 1, bvid: 'BVmv1', duration: 220, pic: 'http://img/mv', owner: { name: '官方', mid: 123 }, pages: [{ cid: 9 }] } })
  reply({ code: -404 })
  const result = await biliMusicRankTracks(7)
  expect(request().url.href).toBe('https://api.bilibili.com/x/copyright-music-publicity/toplist/music_list?list_id=7')
  expect(request(2).url.pathname).toBe('/x/web-interface/wbi/view')
  expect(request(2).url.searchParams.get('w_rid')).toBeTruthy()
  expect(result).toMatchObject([
    { platformId: 'BVmv1', title: '榜单歌曲', artist: '官方', cover: 'https://img/mv', durationSec: 220,
      raw: { aid: '1', cid: '9', source: 'mv', musicId: '123', singer: '歌手', rank: '1' } },
    { platformId: 'BVupload', title: '投稿', artist: '投稿人', durationSec: 120, raw: { aid: '2', cid: '8', source: 'upload', rank: '3' } }
  ])
  expect(network).toHaveBeenCalledTimes(4)
})

test('a failed MV batch cuts off further lookups and retains complete identities without stale upload CID', async () => {
  reply({ code: 0, data: { list: Array.from({ length: 6 }, (_, i) => ({
    ...creation, creation_duration: 600, mv_bvid: 'BVmv' + i, mv_aid: 20 + i
  })) } })
  reply(nav)
  for (let i = 0; i < 4; i++) reply({ code: -412 })
  const result = await biliMusicRankTracks('9')
  expect(network).toHaveBeenCalledTimes(6)
  expect(result).toHaveLength(6)
  expect(result[5].platformId).toBe('BVmv5')
  for (const track of result) {
    expect(track.raw?.cid).toBeUndefined()
    expect(track.durationSec).toBeUndefined()
    expect(track.artist).toBe(creation.singer)
  }
})

test('Bilibili rank, hot and search share the default BV identity without losing the playback CID', async () => {
  const bvid = 'BV17x411w7KC'
  reply({ code: 0, data: { list: [{ ...creation, creation_bvid: bvid }] } })
  reply({ code: 0, data: [{ param: '170001', title: '热门' }] })
  const [rank] = await biliMusicRankTracks(9)
  const [hot] = await biliMusicHot()
  const [search] = tracks('bilibili', [{ bvid, title: '搜索' }])
  expect(rank.raw?.cid).toBe('8')
  expect([rank, hot, search].map(trackIdentity)).toEqual(Array(3).fill('bilibili:' + bvid))
  expect(trackIdentity({ ...rank, raw: { p: '2', cid: '10' } })).toBe('bilibili:' + bvid + ':10')
  expect(trackIdentity({ ...rank, raw: { subAudioId: '10' } })).toBe('bilibili:' + bvid + ':10')
})

test('mobile music hot converts AV to BV locally and produces a resolvable first page', async () => {
  reply({ code: 0, data: [
    { param: '170001', title: '<b>热门</b>', cover: '//img/hot', name: '作者', cid: 0, play: 110, duration: 123 },
    { param: 'bad', title: '损坏' }, { param: 0 }, null
  ] })
  const result = await biliMusicHot()
  const { url } = request()
  expect(url.origin + url.pathname).toBe('https://app.bilibili.com/x/v2/rank/region')
  expect(Object.fromEntries(url.searchParams)).toEqual({ rid: '3', type: 'all', pn: '1', ps: '100' })
  expect(result).toMatchObject([{
    id: 'bilibili:BV17x411w7KC', platformId: 'BV17x411w7KC', artist: '作者', title: '热门',
    durationSec: 123, cover: 'https://img/hot', raw: { aid: '170001', p: '1', play: '110' }
  }])
  expect(network).toHaveBeenCalledTimes(1)
  reply({ code: 0, data: { aid: 170001, bvid: 'BV17x411w7KC', pages: [{ cid: 279786 }] } })
  expect(await biliPart(result[0])).toMatchObject({ aid: 170001, cid: 279786 })
})
