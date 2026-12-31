import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { removeAccount, saveAccount, type PlatformId } from '../src/core'
import { appStore, refreshAccounts, savePlatformAccount, syncPlatformPlaylists } from '../src/ui/state/appStore'
import LibraryView from '../src/ui/views/LibraryView.vue'

const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const reply = (data: unknown) => fetch.mockResolvedValueOnce(Response.json({ code: 0, req: { code: 0, data } }))
const sync = () => syncPlatformPlaylists('qq', { silent: true })
function render(platform: PlatformId) {
  appStore.history = [{ name: 'library', tab: `platform:${platform}` }]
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
    for (const name of ['本地', '收藏', '下载', ...Object.values(platforms)]) expect(tabs).toContain(name)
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
