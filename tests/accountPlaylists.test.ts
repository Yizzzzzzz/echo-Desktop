import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { playlistTracks, removeAccount, saveAccount, searchPlaylists } from '../src/core'

const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const qqReply = (data: unknown) => fetch.mockResolvedValueOnce(Response.json({ code: 0, req: { code: 0, data } }))
const body = (index: number) => JSON.parse(String(fetch.mock.calls[index][1].body))
const favorites = Array.from({ length: 50 }, (_, i) => ({ disstid: 100 + i, name: '收藏' + i }))

beforeEach(() => {
  fetch.mockReset()
  vi.stubGlobal('fetch', fetch)
  saveAccount({ platform: 'qq', cookie: ' uin = o0012345 ; qm_keyst = abc== ' })
  saveAccount({ platform: 'bilibili', cookie: 'SESSDATA=test' })
})
afterEach(() => {
  removeAccount('qq')
  removeAccount('bilibili')
  vi.unstubAllGlobals()
})

test('QQ trims copied cookies, preserves key padding and opens dir-only playlists with disstid zero', async () => {
  qqReply({ v_playlist: [{ tid: 0, dirid: 201, name: '自建一' }, { dir_id: 202, name: '自建二' }] })
  qqReply({ total: 0 })
  qqReply({ songlist: [] })
  const lists = await searchPlaylists('qq', '自建')
  expect(body(0)).toMatchObject({ comm: { uin: '12345', authst: 'abc==' }, req: { param: { uin: '12345' } } })
  expect(lists.map(p => p.id)).toEqual(['0:201', '0:202'])
  await playlistTracks('qq', lists[0].id)
  expect(body(2).req).toMatchObject({ method: 'CgiGetDiss', param: { disstid: 0, dirid: 201 } })
})

test('QQ advances by raw favorite page size and deduplicates overlapping lists', async () => {
  saveAccount({ platform: 'qq', cookie: ' qqmusic_uin=000123; qqmusic_key=test' })
  qqReply({ v_playlist: [] })
  qqReply({ v_fav_playlist: favorites })
  qqReply({ fav: { list: [favorites[49], { tid: 150, name: '收藏末页' }] } })
  const results = await searchPlaylists('qq', '收藏')
  expect(results).toHaveLength(51)
  expect(results.at(-1)?.id).toBe('150')
  expect([body(1).req.param, body(2).req.param]).toEqual([
    { uin: '123', offset: 0, size: 50 }, { uin: '123', offset: 50, size: 50 }
  ])
  expect(fetch).toHaveBeenCalledTimes(3)
})

test('QQ rejects repeated full pages and malformed favorite responses', async () => {
  qqReply({ v_playlist: [] })
  qqReply({ v_fav_playlist: favorites })
  qqReply({ v_fav_playlist: favorites })
  await expect(searchPlaylists('qq', '收藏')).rejects.toThrow('分页重复')
  expect(fetch).toHaveBeenCalledTimes(3)
  qqReply({ v_playlist: [] })
  qqReply({ list: [null, { name: '无 ID' }] })
  await expect(searchPlaylists('qq', '收藏')).rejects.toThrow('格式异常')
  qqReply({ v_playlist: [] })
  qqReply({ total: 1 })
  await expect(searchPlaylists('qq', '收藏')).rejects.toThrow('未返回歌单列表')
})

test('QQ stops paginating when the signed-in account changes', async () => {
  qqReply({ v_playlist: [] })
  fetch.mockImplementationOnce(async () => {
    removeAccount('qq')
    return Response.json({ code: 0, req: { code: 0, data: { list: favorites } } })
  })
  await expect(searchPlaylists('qq', '收藏')).rejects.toThrow('账号已切换')
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('Bilibili stops after nav on expiry or account switch, and tolerates null folder data', async () => {
  fetch.mockResolvedValueOnce(Response.json({ code: 0, data: { isLogin: false, mid: 123 } }))
  await expect(searchPlaylists('bilibili', '收藏')).rejects.toThrow('重新登录')
  fetch.mockImplementationOnce(async () => {
    saveAccount({ platform: 'bilibili', cookie: 'SESSDATA=changed' })
    return Response.json({ code: 0, data: { isLogin: true, mid: 123 } })
  })
  await expect(searchPlaylists('bilibili', '收藏')).rejects.toThrow('账号已切换')
  expect(fetch).toHaveBeenCalledTimes(2)
  fetch.mockResolvedValueOnce(Response.json({ code: 0, data: null }))
  expect(await playlistTracks('bilibili', '123')).toEqual([])
})
