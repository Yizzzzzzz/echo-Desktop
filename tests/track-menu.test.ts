import { afterEach, expect, test, vi } from 'vitest'
import { createRenderer, h, nextTick, type Component } from 'vue'
import { appStore, requestDownloadTrack, type RouteTarget } from '../src/ui/state/appStore'
import PlaylistView from '../src/ui/views/PlaylistView.vue'
import { biliVideoParts, downloadTrack, player, type Track } from '../src/core'
import AddToPlaylistModal from '../src/ui/components/AddToPlaylistModal.vue'
import BiliPartsModal from '../src/ui/components/BiliPartsModal.vue'
import PlayerBar from '../src/ui/components/PlayerBar.vue'
import VolumeControl from '../src/ui/components/VolumeControl.vue'
import TopSearchBar from '../src/ui/components/TopSearchBar.vue'

vi.mock('../src/core', async importOriginal => ({
  ...await importOriginal<typeof import('../src/core')>(),
  biliVideoParts: vi.fn(),
  downloadTrack: vi.fn(),
}))


// Minimal Vue host for exercising the real row handlers and their teleported menus in Node.
class ElementStub extends EventTarget {
  parent: ElementStub | null = null
  children: ElementStub[] = []
  props: Record<string, unknown> = {}
  constructor(public text = '') { super() }
  getBoundingClientRect() { return { top: 100, bottom: 130, right: 600 } }
  find(predicate: (node: ElementStub) => boolean): ElementStub[] {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap(c => c.find(predicate))]
  }
  async click() {
    const event = new Event('click')
    const path: ElementStub[] = []
    for (let node: ElementStub | null = this; node; node = node.parent) path.push(node)
    Object.assign(event, { detail: 1, composedPath: () => path })
    document.dispatchEvent(event)
    Object.defineProperty(event, 'target', { value: this })
    for (const node of path) {
      Object.defineProperty(event, 'currentTarget', { configurable: true, value: node })
      if (typeof node.props.onClick === 'function') node.props.onClick(event)
      if (event.cancelBubble) break
    }
    await nextTick()
  }
}

function mount(route: RouteTarget, components: Component[] = [PlaylistView]) {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout: vi.fn() }))
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('innerHeight', 700)
  vi.stubGlobal('innerWidth', 900)
  const root = new ElementStub()
  const body = new ElementStub()
  const renderer = createRenderer<ElementStub, ElementStub>({
    createElement: () => new ElementStub(),
    createText: text => new ElementStub(text),
    createComment: () => new ElementStub(),
    setText(node, text) { node.text = text },
    setElementText(node, text) { node.text = text },
    patchProp(node, key, _, value) { node.props[key] = value },
    parentNode: node => node.parent,
    nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
    querySelector: selector => selector === 'body' ? body : null,
    insertStaticContent(text, parent) {
      const node = new ElementStub(text)
      node.parent = parent
      parent.children.push(node)
      return [node, node]
    },
    insert(node, parent, anchor) {
      node.parent = parent
      parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node)
    },
    remove(node) {
      if (node.parent) node.parent.children = node.parent.children.filter(n => n !== node)
    },
  })
  appStore.history = [route]
  const app = renderer.createApp(() => components.map(component => h(component)))
  app.mount(root)
  const triggers = () => root.find(node => node.props.title === '更多操作')
  const menus = () => body.find(node => node.props.class === 'track-menu')
  return { app, root, body, triggers, menus }
}

afterEach(() => {
  vi.unstubAllGlobals()
  player.state.current = undefined
  player.state.volume = 0.8
  appStore.settings.colorMode = 'system'
  appStore.settings.glassTheme = 'midnight'
  appStore.history = [{ name: 'home' }]
  appStore.addToPlaylistTracks = null
  appStore.onAddedToLiked = null
  appStore.biliPartsModal = null
  appStore.downloads = []
  appStore.likedTracks = []
  appStore.localPlaylists = []
})

test.each(['liked', 'playlist'] as const)('%s menus are exclusive, close outside and affect only the chosen row', async mode => {
  const tracks: Track[] = ['1', '2'].map(id => ({ id, platformId: id, platform: 'qq', title: id, artist: 'A' }))
  appStore.likedTracks = tracks.slice()
  appStore.localPlaylists = [{ id: 'list', name: 'list', tracks: tracks.slice() }]
  const { app, root, triggers, menus } = mount(mode === 'liked' ? { name: mode } : { name: mode, playlistId: 'list' })
  await triggers()[0].click()
  expect(menus()).toHaveLength(1)
  await triggers()[1].click()
  expect(menus()).toHaveLength(1)
  await menus()[0].children[0].click()
  expect(appStore.addToPlaylistTracks).toEqual([tracks[1]])
  expect(menus()).toHaveLength(0)
  appStore.addToPlaylistTracks = null
  await triggers()[1].click()
  await root.click()
  expect(menus()).toHaveLength(0)
  await triggers()[0].click()
  await menus()[0].children[2].click()
  expect(appStore.likedTracks).toEqual(mode === 'liked' ? [tracks[1]] : tracks)
  expect(appStore.localPlaylists[0].tracks).toEqual(mode === 'playlist' ? [tracks[1]] : tracks)
  expect(triggers()).toHaveLength(1)
  app.unmount()
})

const song: Track = { id: '1', platformId: '1', platform: 'qq', title: '歌', artist: 'A' }

test('part menu opens a higher body dialog and closing it leaves the parts dialog intact', async () => {
  const part: Track = { ...song, platform: 'bilibili' }
  vi.mocked(biliVideoParts).mockResolvedValueOnce([part])
  appStore.biliPartsModal = { bvid: 'BV1', title: '分P' }
  const { app, root, body, triggers, menus } = mount({ name: 'home' }, [AddToPlaylistModal, BiliPartsModal])
  await vi.waitFor(() => expect(triggers()).toHaveLength(1))
  for (const closeWithButton of [false, true]) {
    await triggers()[0].click()
    await menus()[0].children[0].click()
    expect(appStore.addToPlaylistTracks).toEqual([part])
    const dialog = body.find(n => n.props['aria-label'] === '添加到歌单')[0]
    const backdrop = dialog.parent!
    expect(backdrop.parent).toBe(body)
    expect(Number((backdrop.props.style as Record<string, string>)['z-index'])).toBeGreaterThan(120)
    await dialog.click()
    expect(appStore.addToPlaylistTracks).toHaveLength(1)
    await (closeWithButton ? dialog.find(n => n.props['aria-label'] === '关闭')[0] : backdrop).click()
    expect(appStore.addToPlaylistTracks).toBeNull()
    expect(root.find(n => n.props['aria-label'] === 'B站视频分P列表')).toHaveLength(1)
  }
  app.unmount()
})

test('multi-select keeps selection on dismissal or save failure and resets on liking', async () => {
  const tracks = [song, { ...song, id: '2', platformId: '2' }]
  appStore.localPlaylists = [{ id: 'list', name: 'list', tracks }]
  const { app, root, body } = mount({ name: 'playlist', playlistId: 'list' }, [PlaylistView, AddToPlaylistModal])
  const button = (text: string) => root.find(n => n.text.trim() === text)[0]
  await button('多选管理').click()
  await button('全选').click()
  await button('添加到歌单 (2)').click()
  await body.find(n => n.props['aria-label'] === '关闭')[0].click()
  await button('添加到歌单 (2)').click()
  const like = body.find(n => n.props.class === 'pl-pick-row')[0]
  vi.stubGlobal('localStorage', { setItem() { throw Error('full') } })
  await like.click()
  expect(button('添加到歌单 (2)')).toBeDefined()
  expect(appStore.likedTracks).toHaveLength(0)
  vi.stubGlobal('localStorage', undefined)
  await like.click()
  expect(appStore.likedTracks).toEqual(tracks)
  expect(button('添加到歌单 (2)')).toBeUndefined()
  await button('多选管理').click()
  expect(button('添加到歌单 (0)').props.disabled).toBe(true)
  expect(root.find(n => n.props.checked === true)).toHaveLength(0)
  app.unmount()
})

test('dragging through intermediate volumes to zero restores the pre-drag level', async () => {
  player.setVolume(0.64)
  const { app, root } = mount({ name: 'home' }, [VolumeControl])
  await root.find(n => n.props.title === '音量')[0].click()
  const range = root.find(n => n.props.type === 'range')[0].props
  ;(range.onPointerdown as () => void)()
  for (const valueAsNumber of [40, 1, 0, 0]) {
    (range.onInput as Function)({ target: { valueAsNumber } })
  }
  ;(range.onChange as () => void)()
  await nextTick()
  expect(player.state.volume).toBe(0)
  await root.find(n => n.props.title === '恢复音量')[0].click()
  expect(player.state.volume).toBe(0.64)
  player.setVolume(0.32)
  await root.find(n => n.props.title === '静音')[0].click()
  await root.find(n => n.props.title === '恢复音量')[0].click()
  expect(player.state.volume).toBe(0.32)
  app.unmount()
})

test.each([[true, 'oled'], [false, 'midnight']] as const)('quick switch uses system dark=%s', async (dark, expected) => {
  const { app, root } = mount({ name: 'home' }, [TopSearchBar])
  Object.assign(window, { matchMedia: () => ({ matches: dark }) })
  Object.assign(document, { documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn(), style: { removeProperty: vi.fn() } } })
  appStore.settings.colorMode = 'system'
  appStore.settings.glassTheme = 'oled'
  await root.find(n => n.props['aria-label'] === '切换主题')[0].click()
  expect(appStore.settings.glassTheme).toBe(expected)
  expect(appStore.settings.colorMode).toBe('dark')
  app.unmount()
})

test('download blocks repeated starts and enables the menu again after success and failure', async () => {
  appStore.likedTracks = [song]
  player.state.current = song
  const { app, root, triggers, menus } = mount({ name: 'liked' }, [PlaylistView, PlayerBar])
  const barDownload = root.find(n => n.props.title === '下载当前曲目')[0]
  const download = vi.mocked(downloadTrack)
  for (const fail of [false, true]) {
    let finish!: () => void
    download.mockImplementationOnce(() => new Promise<string>((resolve, reject) => {
      finish = () => fail ? reject(Error('failed')) : resolve('music.mp3')
    }))
    const task = requestDownloadTrack(song)
    const duplicate = requestDownloadTrack({ ...song })
    expect(download).toHaveBeenCalledTimes(1)
    await triggers()[0].click()
    const button = menus()[0].children[1]
    expect(barDownload.props.disabled).toBe(true)
    expect(button.props.disabled).toBe(true)
    finish()
    await Promise.all([task, duplicate])
    expect(barDownload.props.disabled).toBe(false)
    expect(button.props.disabled).toBe(false)
    expect(appStore.downloads[0].status).toBe(fail ? 'error' : 'done')
    await triggers()[0].click()
    download.mockClear()
  }
  app.unmount()
})

test('player bar opens the same add dialog without a parts dialog', async () => {
  player.state.current = song
  const { app, root, body } = mount({ name: 'home' }, [PlayerBar, AddToPlaylistModal])
  await root.find(n => n.props.title === '添加到本地歌单')[0].click()
  expect(appStore.addToPlaylistTracks).toEqual([song])
  await body.find(n => n.props['aria-label'] === '关闭')[0].click()
  expect(appStore.addToPlaylistTracks).toBeNull()
  app.unmount()
})

test('liking a single track from the player bar ignores a stale multi-select callback', async () => {
  const exitMultiSelect = vi.fn()
  appStore.onAddedToLiked = exitMultiSelect
  player.state.current = song
  const { app, root, body } = mount({ name: 'home' }, [PlayerBar, AddToPlaylistModal])
  await root.find(n => n.props.title === '添加到本地歌单')[0].click()
  await body.find(n => n.props.class === 'pl-pick-row')[0].click()
  expect(appStore.likedTracks).toEqual([song])
  expect(exitMultiSelect).not.toHaveBeenCalled()
  app.unmount()
})
