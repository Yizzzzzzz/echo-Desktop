import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { playlistTracks, removeAccount, saveAccount, searchPlaylists, syncAccountPlaylists } from '../src/core'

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

test('QQ sync reads the mobile nonstandard favorite array and nested playlist metadata', async () => {
  qqReply({ v_playlist: [
    { dirid: 201, name: '我喜欢', song_cnt: -1, count: 1, info: { cover: { url: '//example.org/a' }, songNum: 23 } },
    { tid: '8', name: '空歌单', songnum: 0, total: 9 },
    { tid: 9, name: '自建', song_info: { total: 8 } }
  ] })
  qqReply({ total: 99, v_custom_fav: [
    { disstid: '21', title: '收藏甲', picurl: 'null', cover: {}, num: 'bad' },
    { disstid: 22, title: '收藏乙', dir_info: { dir_picurl: '//example.org/b', song_num: '7' } }
  ] })
  const lists = await syncAccountPlaylists('qq')
  expect(lists).toMatchObject([
    { id: '0:201', kind: 'liked', cover: 'https://example.org/a', trackCount: 23 },
    { id: '8', kind: 'created', trackCount: 0 },
    { id: '9', kind: 'created', trackCount: 8 },
    { id: '21', kind: 'favorite', title: '收藏甲', cover: undefined },
    { id: '22', kind: 'favorite', cover: 'https://example.org/b', trackCount: 7 }
  ])
  expect(lists[3].trackCount).toBeUndefined()
})

test('QQ sync prefers nonempty playlist arrays over empty lists on other paths', async () => {
  qqReply({ list: [], result: { v_playlist: [{ id: 7, name: '自建' }] } })
  qqReply({ info: { list: [] }, v_custom_fav: [{ disstid: 21, name: '收藏' }] })
  expect(await syncAccountPlaylists('qq')).toMatchObject([
    { id: '7', kind: 'created' }, { id: '21', title: '收藏', kind: 'favorite' }
  ])
})

test.each([
  [{ list: [{ id: 7, name: '自建' }], info: { v_playlist: [{ id: 8, name: '其他' }] } }, '7'],
  [{ fav: { list: [{ id: 5, name: '收藏' }] }, result: { v_playlist: [{ id: 8, name: '其他' }] } }, '5'],
  [{ v_custom_fav: [{ disstid: 21, name: '收藏' }], result: { v_playlist: [{ id: 8, name: '其他' }] } }, '21'],
  [{ v_custom_fav: [{ disstid: 21, name: '收藏' }], fav: { list: [{ id: 5, name: '收藏' }] } }, '5'],
  [{ info: { result: { v_playlist: [{ id: 8, name: '其他' }] } }, fav: { list: [{ id: 5, name: '收藏' }] } }, '5']
])('QQ sync ranks arrays by mobile lookup order across competing paths (%#)', async (data, id) => {
  qqReply({ v_playlist: [] })
  qqReply(data)
  expect((await syncAccountPlaylists('qq')).map(p => p.id)).toEqual([id])
})

test.each([
  'v_playlist', 'playlist', 'list', 'disslist', 'v_fav_playlist', 'fav_playlist', 'diss_list', 'cdlist', 'v_diss', 'playlists'
])('QQ sync accepts the mobile top-level array key %s', async key => {
  qqReply({ [key]: [{ id: '17', name: '自建' }] })
  qqReply({ total: 0 })
  expect(await syncAccountPlaylists('qq')).toMatchObject([{ id: '17', title: '自建' }])
})

test('QQ sync trusts generic IDs in known list paths and playlist IDs in other nested lists', async () => {
  qqReply({ list: [{ id: 4, name: '自建' }] })
  qqReply({ fav: { list: [{ id: 5, name: '收藏' }] } })
  expect((await syncAccountPlaylists('qq')).map(p => p.id)).toEqual(['4', '5'])

  qqReply({ mymusic: { mydiss: { data: { info: { list: [{ id: 6, name: '自建' }] } } } } })
  qqReply({ result: { list: [{ disstid: '7', name: '收藏' }] } })
  expect((await syncAccountPlaylists('qq')).map(p => p.id)).toEqual(['6', '7'])
})

test.each([
  { user: { list: [{ id: 4, name: '用户' }] } },
  { songs: { list: [{ id: 5, name: '歌曲' }] } },
  { user: { info: { list: [{ id: 6, name: '用户' }] } } }
])('QQ sync rejects unrelated nested favorite lists (%#)', async data => {
  qqReply({ v_playlist: [] })
  qqReply({ total: 1, ...data })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/未返回歌单列表.*收藏歌单/)
})

test.each(['songInfo', 'song_info', 'songlist', 'songList'])('QQ sync only takes the track count from %s', async key => {
  qqReply({ v_playlist: [{
    dir_info: { dirid: 201, name: '我喜欢', dir_picurl: '//example.org/dir' },
    [key]: { id: 999, name: '歌曲名', picurl: '//example.org/song', total: 8 }
  }, { tid: 8, name: '自建', [key]: { dirid: 202, picurl: '//example.org/song', total: 0 } }] })
  qqReply({ total: 0 })
  expect(await syncAccountPlaylists('qq')).toMatchObject([
    { id: '0:201', kind: 'liked', title: '我喜欢', cover: 'https://example.org/dir', trackCount: 8 },
    { id: '8', title: '自建', cover: undefined, trackCount: 0 }
  ])
})

test.each([
  { tid: 0 }, { disstid: -1 }, { dirid: 'bad' }, { dir_id: '0' }, { dissid: 1.5 },
  { song_info: { id: 42, tid: 43 } }
])('QQ sync rejects custom arrays without a positive playlist identity (%#)', async fields => {
  qqReply({ v_playlist: [] })
  qqReply({ v_custom_fav: [{ ...fields, id: 123, name: '假歌单' }] })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/未返回歌单列表.*收藏歌单/)
})

test.each([
  [{ dir_id: 202, name: '仅目录' }, '0:202', '仅目录'],
  [{ info: { disstid: 88, name: '包裹收藏' } }, '88', '包裹收藏'],
  [{ base: { tid: '21', name: '收藏' } }, '21', '收藏'],
  [{ base_info: { dissid: 22, name: '收藏' } }, '22', '收藏'],
  [{ playlist_info: { tid: 23, name: '收藏' } }, '23', '收藏'],
  [{ diss_info: { disstid: 24, name: '收藏' } }, '24', '收藏'],
  [{ dir_info: { tid: 0, dirid: '201', name: '目录' } }, '0:201', '目录']
])('QQ sync recognizes custom favorite arrays by playlist metadata (%#)', async (item, id, title) => {
  qqReply({ v_playlist: [] })
  qqReply({ v_custom_fav: [item] })
  expect(await syncAccountPlaylists('qq')).toMatchObject([{ id, title, kind: 'favorite' }])
})

test('QQ sync searches nested objects before treating a zero count as an empty playlist page', async () => {
  qqReply({ info: { count: 0 }, result: { groups: [{ tid: 7, name: '自建' }] } })
  qqReply({ total: '0' })
  expect(await syncAccountPlaylists('qq')).toMatchObject([{ id: '7', kind: 'created' }])
})

test('QQ sync keeps generic IDs in a recognized custom array and advances by the full page', async () => {
  qqReply({ v_playlist: [] })
  qqReply({ v_custom_fav: [{ id: 999, name: '泛用ID收藏' }, ...favorites.slice(1)] })
  qqReply({ v_fav_playlist: [{ disstid: 150, name: '末页' }] })
  const lists = await syncAccountPlaylists('qq')
  expect(lists).toHaveLength(51)
  expect(lists[0]).toMatchObject({ id: '999', title: '泛用ID收藏', kind: 'favorite' })
  expect(lists[1].id).toBe('101')
  expect(lists.at(-1)?.id).toBe('150')
  expect(body(2).req.param.offset).toBe(50)
})

test('QQ sync counts null and untitled custom rows for pagination but skips their summaries', async () => {
  qqReply({ v_playlist: [] })
  qqReply({ v_custom_fav: [null, { disstid: 999 }, ...favorites.slice(2)] })
  qqReply({ v_fav_playlist: [] })
  const lists = await syncAccountPlaylists('qq')
  expect(lists).toHaveLength(48)
  expect(lists[0].id).toBe('102')
  expect(body(2).req.param.offset).toBe(50)
})

test.each([
  { code: 0, req: { code: 0, data: { code: 10006, message: '登录已失效', total: 0 } } },
  { code: 0, req: { code: 10006, message: '登录已失效' } },
  { code: 10006, msg: '登录已失效', req: { code: 0 } }
])('QQ sync propagates the failed favorite call and its server error at each level (%#)', async reply => {
  qqReply({ v_playlist: [{ tid: 7, name: '自建' }] })
  fetch.mockResolvedValueOnce(Response.json(reply))
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/GetPlaylistFavInfo.*10006.*登录已失效/)
})

test('QQ sync rejects a missing payload or an unrelated array and retains the HTTP status', async () => {
  fetch.mockResolvedValueOnce(Response.json({ code: 0, req: { code: 0 } }))
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/GetPlaylistByUin.*req\.data/)
  qqReply({ total: 1, result: { users: [{ id: 4, name: '用户' }] } })
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('未返回歌单列表')
  fetch.mockResolvedValueOnce(new Response('', { status: 403 }))
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('HTTP 403')
})

test('QQ sync only accepts an empty page when it does not contradict the reported total', async () => {
  qqReply({ total: '' })
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('未返回歌单列表')
  qqReply({ v_playlist: [], total: 2 })
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('QQ 音乐歌单返回空页')
  qqReply({ total: 0 })
  qqReply({ v_custom_fav: favorites, total: 50 })
  qqReply({ v_fav_playlist: [], total: 50 })
  expect(await syncAccountPlaylists('qq')).toHaveLength(50)
})

test.each([
  { fav: { list: [], total: 2 } },
  { fav: { list: [], total: 'bad', total_num: '2' } },
  { favorite: { total: 2, data: { list: [] } } },
  { total: 2, info: { list: [], count: 0 } },
  { total: 2, result: { v_fav_playlist: [] }, info: { count: 0 } }
])('QQ sync checks the favorite list against its own or an ancestor total (%#)', async data => {
  qqReply({ v_playlist: [] })
  qqReply(data)
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('收藏歌单返回空页，已读取 0/2')
})

test('QQ sync skips invalid total aliases and accepts explicit zero totals without arrays', async () => {
  qqReply({ v_playlist: [], total: '', total_num: 2 })
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('QQ 音乐歌单返回空页，已读取 0/2')
  qqReply({ total: '', total_num: 0 })
  qqReply({ fav: { total: 0 } })
  expect(await syncAccountPlaylists('qq')).toEqual([])
})

test('QQ sync does not borrow totals from a sibling or the created page', async () => {
  qqReply({ total: 99, v_playlist: [{ tid: 7, name: '自建' }] })
  qqReply({ info: { count: 2 }, result: { v_fav_playlist: [] } })
  expect(await syncAccountPlaylists('qq')).toMatchObject([{ id: '7', kind: 'created' }])
})

test('QQ sync retains the favorite total when the next empty page omits it', async () => {
  qqReply({ total: 0 })
  qqReply({ v_fav_playlist: favorites, total: 51 })
  qqReply({ v_fav_playlist: [] })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('收藏歌单返回空页，已读取 50/51')

  qqReply({ total: 0 })
  qqReply({ v_fav_playlist: favorites, total: 50 })
  qqReply({ v_fav_playlist: [] })
  expect(await syncAccountPlaylists('qq')).toHaveLength(50)
  expect(fetch).toHaveBeenCalledTimes(6)
})

test('QQ does not mistake a nested zero or a conflicting later total for an empty account', async () => {
  qqReply({ total: 2, info: { count: 0 } })
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/^歌单加载失败，.*未返回歌单列表/)
  qqReply({ total: 0 })
  qqReply({ v_fav_playlist: favorites, total: 51 })
  qqReply({ total: 0 })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/收藏歌单第 2 页.*50\/51/)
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

test.each([
  ['qqmusic_uin=o0042; uin=o51; p_uin=63; musicid=88; wxuin=99; tmeLoginType=1', '42', '1'],
  ['uin=O0051; p_uin=63; musicid=88; wxuin=99; tmeLoginType=invalid', '51', '2'],
  ['p_uin=63; wxuin=99; musicid=88', '63', '2'],
  ['wxuin=99; musicid=88', '99', '2']
])('QQ restores the mobile cookie ID order on both playlist calls (%#)', async (cookie, uin, tmeLoginType) => {
  saveAccount({ platform: 'qq', cookie: cookie + '; qm_keyst=abc==' })
  qqReply({ list: [] })
  qqReply({ total: 0 })
  await syncAccountPlaylists('qq')
  for (const i of [0, 1]) {
    expect(body(i)).toMatchObject({ comm: { uin, tmeLoginType }, req: { param: { uin } } })
    const sent = new Headers(fetch.mock.calls[i][1].headers).get('cookie')?.split('; ')
    expect(sent).toEqual(expect.arrayContaining(['uin=o' + uin, 'qqmusic_uin=' + uin, 'tmeLoginType=' + tmeLoginType]))
  }
})

test('QQ reports the missing login field before sending requests and does not expose the credential', async () => {
  saveAccount({ platform: 'qq', cookie: 'p_skey=secret; skey=backup; uin=o42' })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/登录凭据.*qm_keyst/)
  saveAccount({ platform: 'qq', cookie: 'qm_keyst=secret; uin=o0' })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow(/^QQ 音乐登录凭据缺少有效 musicid\/uin，请重新登录$/)
  expect(fetch).not.toHaveBeenCalled()
})

test('QQ account changes take precedence over partial playlists and prevent the next request', async () => {
  fetch.mockImplementationOnce(async () => {
    removeAccount('qq')
    return new Response('', { status: 403 })
  })
  await expect(syncAccountPlaylists('qq')).rejects.toThrow('账号已切换')
  expect(fetch).toHaveBeenCalledTimes(1)
})
