import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString, type SSRContext } from 'vue/server-renderer'
import { loadJSON, removeAccount, saveAccount, type PlatformId, type Track } from '../src/core'
import { addTracksToLiked, appStore, refreshAccounts, savePlatformAccount, syncPlatformPlaylists, type LibrarySection } from '../src/ui/state/appStore'
import LibraryView from '../src/ui/views/LibraryView.vue'
import DownloadsView from '../src/ui/views/DownloadsView.vue'
import PlaylistView from '../src/ui/views/PlaylistView.vue'
import AddToPlaylistModal from '../src/ui/components/AddToPlaylistModal.vue'

const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const reply = (data: unknown) => fetch.mockResolvedValueOnce(Response.json({ code: 0, req: { code: 0, data } }))
const sync = () => syncPlatformPlaylists('qq', { silent: true })
function render(platform: PlatformId, section?: LibrarySection) {
  appStore.history = [{ name: 'library', tab: `platform:${platform}`, section }]
  return renderToString(createSSRApp(LibraryView))
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetch.mockReset())
  saveAccount({ platform: 'qq', cookie: 'uin=o42; qm_keyst=test' })
  refreshAccounts()
})
afterEach(() => {
  vi.unstubAllGlobals()
  removeAccount('qq')
  refreshAccounts()
  appStore.syncedPlaylists = {}
  appStore.history = [{ name: 'home' }]
})

test('library keeps all mobile account categories selectable without login', async () => {
  removeAccount('qq')
  refreshAccounts()
  const platforms = { qq: 'QQ音乐', kugou: '酷狗', netease: '网易云', bilibili: '哔哩哔哩', ximalaya: '喜马拉雅' }
  for (const id of Object.keys(platforms) as (keyof typeof platforms)[]) {
    const html = await render(id)
    const tabs = html.slice(html.indexOf('aria-label="资料库分类"'), html.indexOf('class="empty-box platform-login"'))
    for (const name of ['本地', '收藏', ...Object.values(platforms)]) expect(tabs).toContain(name)
    expect(tabs).not.toContain('下载')
    expect(html).toContain('登录' + platforms[id] + '后即可同步')
    expect(html).toContain('扫码登录')
    expect(html).not.toContain('刷新歌单')
    expect(html).not.toContain('该账号暂无')
  }
  expect(fetch).not.toHaveBeenCalled()
})

test('QQ displays favorites when created fails, warns on partial load and clears the warning after retry', async () => {
  fetch.mockResolvedValueOnce(new Response('', { status: 403 }))
  reply({ v_custom_fav: [{ disstid: 11, name: '保留收藏' }] })
  expect(await sync()).toMatchObject([{ kind: 'favorite', id: '11' }])
  const html = await render('qq')
  expect(html).toMatch(/自建歌单.*GetPlaylistByUin.*HTTP 403/)
  expect(html).toContain('保留收藏')
  expect(html).toContain('重试')
  expect(html).not.toContain('platform-login')
  reply({ v_playlist: [{ tid: 12, name: '新的自建' }] })
  reply({ total: 0 })
  await sync()
  expect(appStore.syncedPlaylists.qq).toMatchObject({ error: '', items: [{ id: '12' }] })
})

test('QQ retains created and earlier favorite pages when the next page fails', async () => {
  reply({ list: [{ dirid: 201, name: '我喜欢' }] })
  reply({ list: Array.from({ length: 50 }, (_, i) => ({ tid: i + 1, name: '收藏' + i })) })
  reply({ code: 10006, message: 'session timeout', total: 0 })
  const items = await sync()
  expect(items).toHaveLength(51)
  expect(items[0].kind).toBe('liked')
  expect(appStore.syncedPlaylists.qq.error).toMatch(/收藏歌单第 2 页.*GetPlaylistFavInfo.*req.data.code=10006.*重新登录/)
})

test('QQ reports both failures, suppresses false empty state and keeps the last successful list on refresh failure', async () => {
  const failBoth = async () => {
    fetch.mockResolvedValueOnce(new Response('bad json'))
    fetch.mockResolvedValueOnce(Response.json({ code: 0, req: { code: 1001 } }))
    await sync()
  }
  await failBoth()
  const html = await render('qq')
  expect(html).toMatch(/自建歌单.*GetPlaylistByUin.*JSON.*收藏歌单.*GetPlaylistFavInfo.*req.code=1001/)
  expect(html).not.toContain('该账号暂无')
  reply({ list: [{ tid: 77, name: '有效的旧列表' }] })
  reply({ total: 0 })
  await sync()
  await failBoth()
  expect(await render('qq')).toContain('有效的旧列表')
})

test('replacing a QQ account cannot expose the previous list when both new requests fail', async () => {
  reply({ list: [{ tid: 77, name: '上一账号' }] })
  reply({ total: 0 })
  await sync()
  fetch.mockResolvedValueOnce(new Response(''))
  fetch.mockResolvedValueOnce(new Response('', { status: 503 }))
  savePlatformAccount({ platform: 'qq', cookie: 'uin=o53; qm_keyst=new' })
  await vi.waitFor(() => expect(appStore.syncedPlaylists.qq.loading).toBe(false))
  const html = await render('qq')
  expect(html).toMatch(/GetPlaylistByUin.*响应为空.*GetPlaylistFavInfo.*HTTP 503/)
  expect(html).not.toContain('上一账号')
})

test('QQ sections do not mix created, favorite and liked playlists', async () => {
  reply({ list: [{ tid: 11, name: '自己的歌单' }, { dirid: 201, name: '红心列表' }] })
  reply({ list: [{ tid: 22, name: '别人的歌单' }] })
  await sync()
  const created = await render('qq')
  expect(created).toContain('自己的歌单')
  expect(created).not.toMatch(/别人的歌单|红心列表|>专辑</)
  const saved = await render('qq', 'favorite')
  expect(saved).toContain('别人的歌单')
  expect(saved).not.toMatch(/自己的歌单|红心列表/)
  const liked = await render('qq', 'liked')
  expect(liked).toContain('红心列表')
  expect(liked).toContain('QQ音乐喜欢')
  expect(liked).not.toMatch(/自己的歌单|别人的歌单/)
})

test('platform tabs follow the available account resources', async () => {
  for (const platform of ['netease', 'kugou', 'bilibili', 'ximalaya'] as const) {
    appStore.accounts[platform] = { platform, cookie: 'test' }
    const html = await render(platform)
    const tabs = html.slice(html.indexOf('aria-label="内容类型"'), html.indexOf('class="kind-actions"'))
    const expected = {
      netease: ['自建', '收藏', '喜欢', '专辑', '关注歌手', '云盘'],
      kugou: ['自建', '收藏', '喜欢'],
      bilibili: ['自建收藏夹', '收藏', '稍后再看'],
      ximalaya: ['订阅', '收藏', '关注', '历史', '自建专辑'],
    }
    expect([...tabs.matchAll(/>([^<>]+)<\/button>/g)].map(m => m[1].trim())).toEqual(expected[platform])
  }
})

const song: Track = { platform: 'bilibili', id: 'a', platformId: 'BV1', title: '测试歌曲', artist: '歌手' }

test('batch likes preserve existing tracks and distinguish Bili parts across repeated saves', async () => {
  vi.stubGlobal('window', { setTimeout: vi.fn() })
  const part = { ...song, raw: { p: '2', cid: '222' } }
  appStore.likedTracks = [song]
  appStore.addToPlaylistTracks = [song, part, part]
  const context: SSRContext = {}
  await renderToString(createSSRApp(AddToPlaylistModal), context)
  expect(context.teleports?.body).toContain('我喜欢')
  expect(addTracksToLiked(appStore.addToPlaylistTracks)).toBe(true)
  expect(addTracksToLiked([part, song])).toBe(true)
  expect(appStore.likedTracks).toEqual([part, song])
  expect(loadJSON('echo.pc.likedTracks.v1', [])).toEqual([part, song])
  appStore.history = [{ name: 'liked' }]
  const html = await renderToString(createSSRApp(PlaylistView))
  expect(html.match(/title="更多操作"/g)).toHaveLength(2)
  expect(html).not.toMatch(/title="(添加到歌单|下载|删除)"/)
  appStore.likedTracks = []
  appStore.addToPlaylistTracks = null
})

test('local songs only include completed downloads with a saved path', async () => {
  appStore.downloads = [
    { id: '1', track: song, status: 'done', updatedAt: 1, savedPath: '/Echo/song.mp3' },
    { id: '2', track: { ...song, title: '未完成' }, status: 'downloading', updatedAt: 2 },
    { id: '3', track: { ...song, title: '缺路径' }, status: 'done', updatedAt: 3 },
  ]
  const html = await renderToString(createSSRApp(DownloadsView))
  expect(html).toContain('本地播放')
  expect(html).toContain('下载管理')
  expect(html).toContain('/Echo/song.mp3')
  expect(html).not.toMatch(/未完成|缺路径/)
  appStore.downloads = []
})

test('local bookmarks recover platform likes by identity when old records lack a kind', async () => {
  const item = { platform: 'qq' as const, id: '0:201', title: '心选' }
  appStore.favoritePlaylists = [item]
  appStore.history = [{ name: 'library', tab: 'favorites' }]
  appStore.syncedPlaylists.qq = { items: [{ ...item, kind: 'liked' }], loading: false, error: '', syncedAt: 1 }
  expect(await renderToString(createSSRApp(LibraryView))).toContain('QQ音乐喜欢')
  appStore.favoritePlaylists = []
})
