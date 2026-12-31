import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { nextTick } from 'vue'
import { ListeningSession } from '../src/core/listening'
import { getStats, loadJSON, recordSegment, saveJSON, trackIdentity } from '../src/core/store'
import * as resolver from '../src/core/resolve'
import * as youtube from '../src/core/youtube'
import { setSourceEnabled, importSource, deleteSources } from '../src/core/sources'
import { EchoPlayer, player, playlistTracks, searchPlaylists, saveAccount, removeAccount, startQrLogin, fetchLyrics, type Track } from '../src/core'
import {
  appStore, initAppStore, clearLocalRecentTracks, getMergedRecentTracks, clearLocalPlayEvents,
  toggleLikeTrack, clearXimalayaResumes, updateSettings, enqueueTrack, createLocalPlaylist,
  addTracksToPlaylist, toggleFavoritePlaylist, startDownloadTrack, pushSearchHistory,
  removeSearchHistoryItem, clearSearchHistory,
} from '../src/ui/state/appStore'

const song: Track = { id: 'netease:42', platform: 'netease', platformId: '42', artist: '甲', title: '歌', durationSec: 180 }
const xm: Track = { ...song, platform: 'ximalaya', id: 'ximalaya:42' }
class Media {
  static last: Media
  constructor() { Media.last = this }
  paused = true
  seeking = false
  muted = false
  volume = 1
  readyState = 4
  currentTime = 0
  duration = 180
  onloadedmetadata = () => {}
  onplaying = () => {}
  onpause = () => {}
  onwaiting = () => {}
  ontimeupdate = () => {}
  onended = () => {}
  onseeking = () => {}
  onseeked = () => {}
  onvolumechange = () => {}
  async play() { this.paused = false; this.onplaying() }
  pause() { this.paused = true; this.onpause() }
  removeAttribute() {}
  load() {}
}
const start = async (playing = true) => {
  await player.applyRoom({ tracks: [song], index: 0, mode: 'sequence', playing, position: 0,
    audio: { url: 'https://example.org/audio', sourceName: 'test' } })
  return Media.last
}
const tick = (ms: number) => vi.advanceTimersByTime(ms)
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('Audio', Media)
  saveJSON('stats', {})
  initAppStore()
  appStore.playEvents = []
  appStore.localRecent = []
  appStore.toasts = []
})
afterEach(async () => {
  player.room = undefined
  await player.playTracks([])
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('pause, waiting, seek, mute and delayed start do not count, fractional segments survive', async () => {
  const a = await start(false)
  tick(60000)
  expect(getMergedRecentTracks()).toHaveLength(0)
  await player.toggle()
  tick(400)
  a.onwaiting()
  tick(20000)
  a.onplaying()
  tick(600)
  await player.toggle()
  tick(12000)
  await player.toggle()
  player.seek(160)
  a.onseeking()
  tick(10000)
  a.onseeked()
  a.onplaying()
  tick(7000)
  a.muted = true
  a.onvolumechange()
  tick(40000)
  a.muted = false
  a.onvolumechange()
  tick(21999)
  await player.toggle()
  expect(getStats()).toMatchObject({ totalPlays: 0, totalSeconds: 29.999 })
  expect(appStore.playEvents).toHaveLength(0)
  await player.toggle()
  tick(1)
  a.ontimeupdate()
  expect(getStats().totalPlays).toBe(1)
  expect(appStore.playEvents).toHaveLength(1)
  tick(2000)
  player.room = { listener: () => true, allowed: () => true, publish: vi.fn() }
  a.pause()
  expect(appStore.playEvents[0].seconds).toBe(32)
  a.onended()
  expect(getStats().byTrack[song.id]).toEqual({ plays: 1, seconds: 32 })
  expect(getStats().byPlatform.netease).toBe(1)
})

test('natural end after pause callback counts once, repeats use independent sessions', async () => {
  player.room = { listener: () => true, allowed: () => true, publish: vi.fn() }
  for (let i = 0; i < 2; i++) {
    const a = await start()
    tick(1250)
    a.pause()
    a.onended()
    await player.playTracks([])
  }
  expect(getStats()).toMatchObject({ totalPlays: 2, totalSeconds: 2.5 })
  expect(appStore.playEvents.map(x => x.seconds)).toEqual([1.25, 1.25])
  expect(getMergedRecentTracks()).toHaveLength(1)
})

test.each(['volume', 'muted'])('ending silently via %s preserves only the audible time', async method => {
  const volume = player.state.volume
  player.room = { listener: () => true, allowed: () => true, publish: vi.fn() }
  const a = await start()
  tick(1000)
  if (method === 'volume') {
    player.setVolume(0)
    expect(a.volume).toBe(0)
    tick(100) // volumechange is queued asynchronously
  } else a.muted = true
  a.onvolumechange()
  tick(179000)
  a.pause()
  a.onended()
  player.setVolume(volume)
  expect(getStats()).toMatchObject({ totalPlays: 0, totalSeconds: 1 })
  expect(appStore.playEvents).toEqual([])
})

test('timeupdate after a seek to the last fractional second cannot turn it into a natural play', async () => {
  player.room = { listener: () => true, allowed: () => true, publish: vi.fn() }
  const a = await start()
  a.duration = 180.4
  a.onloadedmetadata()
  tick(1000)
  player.seek(180)
  a.onseeking()
  a.onseeked()
  tick(200)
  a.currentTime = 180.2
  a.ontimeupdate()
  tick(200)
  a.pause()
  a.onended()
  expect(getStats()).toMatchObject({ totalPlays: 0, totalSeconds: 1.4 })
})

test('pagehide flushes uncommitted time and the cursor exactly once', async () => {
  const events = new EventTarget()
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events))
  vi.spyOn(resolver, 'resolveOnce').mockResolvedValue({ url: 'https://example.org/audio', sourceName: 'test' })
  const local = new EchoPlayer()
  await local.playTracks([song])
  const a = Media.last
  a.onloadedmetadata()
  tick(1500)
  a.currentTime = 1.5
  a.ontimeupdate()
  events.dispatchEvent(new Event('pagehide'))
  events.dispatchEvent(new Event('pagehide'))
  expect(getStats()).toMatchObject({ totalPlays: 0, totalSeconds: 1.5 })
  expect(loadJSON('playback.cursor', null)).toMatchObject({ id: song.id, seconds: 1.5 })
  await local.playTracks([])
})

test('seek directly to end does not qualify and an old callback cannot count the next song', async () => {
  const a = await start()
  tick(500)
  player.room = { listener: () => true, allowed: () => true, publish: vi.fn() }
  a.onloadedmetadata()
  player.seek(180)
  a.onseeking()
  a.onended()
  await player.playTracks([])
  a.onplaying()
  tick(31000)
  a.ontimeupdate()
  expect(getStats()).toMatchObject({ totalPlays: 0, totalSeconds: 0.5 })
})

test('periodic commits split local midnight and attribute count to threshold, retaining legacy totals', () => {
  saveJSON('stats', { totalPlays: 7, totalSeconds: 80, byPlatform: { qq: 7 }, recent: [] })
  vi.setSystemTime(new Date(2026, 6, 1, 23, 59, 40))
  const s = new ListeningSession(song, vi.fn())
  s.playing()
  tick(15000)
  s.progress()
  expect(getStats().totalSeconds).toBe(95)
  tick(25000)
  s.flush(true)
  s.flush(true)
  expect(getStats()).toMatchObject({
    totalPlays: 8, totalSeconds: 120, byPlatform: { qq: 7, netease: 1 },
    byDay: { '2026-07-01': { plays: 0, seconds: 20 }, '2026-07-02': { plays: 1, seconds: 20 } },
    byHour: { '23': { plays: 0, seconds: 20 }, '0': { plays: 1, seconds: 20 } },
    byTrack: { [song.id]: { plays: 1, seconds: 40 } },
  })
})

test('short skips never combine and a zero-time end gives no play', () => {
  for (const ms of [0, 18000, 17000]) {
    const s = new ListeningSession(song, vi.fn())
    s.playing()
    tick(ms)
    s.flush(ms === 0)
  }
  expect(getStats()).toMatchObject({ totalPlays: 0, totalSeconds: 35 })
})

test('clears both recent lists and cleared rhythm events stay cleared after later flushes', async () => {
  const a = await start()
  a.onloadedmetadata()
  tick(31000)
  a.ontimeupdate()
  clearLocalRecentTracks()
  clearLocalPlayEvents()
  tick(10000)
  a.pause()
  expect(getMergedRecentTracks()).toEqual([])
  expect(getStats().recent).toEqual([])
  expect(appStore.playEvents).toEqual([])
  expect(getStats()).toMatchObject({ totalPlays: 1, totalSeconds: 41 })
})

test('resume setting covers the player and clearing removes legacy keys', () => {
  saveJSON('xm.resume.42', 50)
  updateSettings('ximalayaResumeEnabled', false)
  expect(player.resume!.read(xm)).toBe(0)
  updateSettings('ximalayaResumeEnabled', true)
  expect(player.resume!.read(xm)).toBe(50)
  player.resume!.write(xm, 80, 180)
  expect(appStore.ximalayaResumes[xm.id].positionSec).toBe(80)
  clearXimalayaResumes()
  expect(player.resume!.read(xm)).toBe(0)
})

test('queue splice invalidates prefetched index, empty queue publishes, listener edits rejected', async () => {
  const publish = vi.fn()
  player.room = { publish, allowed: () => true, listener: () => false }
  await start()
  enqueueTrack(xm)
  await nextTick()
  expect(publish).toHaveBeenCalledWith('SET_QUEUE')
  player.room.allowed = () => false
  player.state.queue.splice(1, 1)
  await nextTick()
  expect(player.state.queue).toHaveLength(2)
  player.room.allowed = () => true
  publish.mockClear()
  await player.playTracks([])
  expect(publish).toHaveBeenCalledWith('SET_QUEUE')
})

test('Bilibili parts are distinct in library and listening stats', () => {
  const part = (cid: string): Track => ({ ...song, platform: 'bilibili', raw: { cid } })
  const list = createLocalPlaylist('分P').playlist!
  expect(addTracksToPlaylist(list.id, [part('1'), part('2'), part('1')])).toBe(2)
  expect(loadJSON<{ tracks: Track[] }[]>('echo.pc.localPlaylists.v1', [])[0].tracks).toHaveLength(2)
  for (const cid of ['1', '2']) recordSegment(part(cid), 2000, Date.now(), Date.now())
  expect(getStats().byTrack[trackIdentity(part('2'))].plays).toBe(1)
})

test('a room switching parts of one BV starts a new audio and listening cycle', async () => {
  const part = (cid: string): Track => ({ ...song, platform: 'bilibili', id: 'bilibili:BV1', platformId: 'BV1', raw: { cid } })
  const tracks = [part('11'), part('22')]
  const play = (index: number) => player.applyRoom({
    tracks, index, position: 0, playing: true, mode: 'sequence',
    audio: { url: 'https://example.org/' + index, sourceName: 'test' }
  })
  player.room = { listener: () => true, allowed: () => false, publish: vi.fn() }
  await play(0)
  const old = Media.last
  tick(16000)
  await play(1)
  expect(Media.last).not.toBe(old)
  expect(player.state.current?.raw?.cid).toBe('22')
  tick(17000)
  Media.last.pause()
  expect(getStats().byTrack).toEqual({
    'bilibili:BV1:11': { plays: 0, seconds: 16 }, 'bilibili:BV1:22': { plays: 0, seconds: 17 }
  })
})

test('quota failure never claims that a like or a playlist was saved', () => {
  vi.stubGlobal('localStorage', { setItem() { throw Error('quota') } })
  toggleLikeTrack(song)
  toggleFavoritePlaylist(song)
  expect(createLocalPlaylist('failed').ok).toBe(false)
  expect(appStore.likedTracks).toHaveLength(0)
  expect(appStore.favoritePlaylists).toHaveLength(0)
  expect(appStore.toasts.every(t => t.type === 'error')).toBe(true)
})

test('quota errors keep controls usable and do not report failed clears as successful', () => {
  appStore.searchHistory = ['旧']
  appStore.localRecent = [song]
  player.resume!.write(xm, 40, 180)
  vi.stubGlobal('localStorage', { setItem() { throw Error('quota') } })
  const local = new EchoPlayer()
  local.onStorageError = vi.fn()
  local.setVolume(0)
  local.setMode('shuffle')
  expect(local.onStorageError).toHaveBeenCalledTimes(2)
  expect(local.state).toMatchObject({ volume: 0, mode: 'shuffle' })
  updateSettings('audioQuality', 'high')
  pushSearchHistory('新')
  removeSearchHistoryItem('旧')
  clearSearchHistory()
  clearLocalRecentTracks()
  clearXimalayaResumes()
  clearLocalPlayEvents()
  expect(appStore.searchHistory).toEqual(['旧'])
  expect(appStore.localRecent).toHaveLength(1)
  expect(appStore.ximalayaResumes[xm.id]?.positionSec).toBe(40)
  expect(appStore.toasts.map(t => t.type)).toEqual(['error', 'error', 'error', 'error'])
  vi.unstubAllGlobals()
  appStore.searchHistory = []
  player.resume!.write(xm, 0, 180)
})

test('invalid-only Bilibili page does not hide later songs and provider errors are not empty lists', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ code: 0, data: { has_more: true, medias: [{ title: '已失效视频' }] } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { has_more: false, medias: [{ title: '歌', bvid: 'BV123' }] } }))
    .mockResolvedValueOnce(Response.json({ error: '拒绝访问' }))
  vi.stubGlobal('fetch', fetch)
  expect((await playlistTracks('bilibili', '1'))[0].platformId).toBe('BV123')
  await expect(playlistTracks('kugou', '2')).rejects.toThrow('拒绝访问')
})

test('empty QR data URI is rejected and unknown poll states are errors', async () => {
  const reply = (data: unknown) => ({ body: JSON.stringify(data), cookies: [], status: 200, headers: {} })
  const invoke = vi.fn().mockResolvedValueOnce(reply({ qrId: 'A', img: 'data:image/png;base64,' }))
    .mockResolvedValueOnce(reply({ code: 0, data: { url: 'https://example.org', qrcode_key: 'k' } }))
    .mockResolvedValueOnce(reply({ code: 0, data: { code: -1 } }))
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  await expect(startQrLogin('ximalaya')).rejects.toThrow('二维码')
  expect((await (await startQrLogin('bilibili')).poll()).status).toBe('error')
})

test('Netease QR failures are surfaced instead of waiting indefinitely', async () => {
  const reply = (data: unknown) => ({ body: JSON.stringify(data), cookies: [], status: 200, headers: {} })
  const invoke = vi.fn().mockResolvedValueOnce(reply({ code: 200, unikey: 'key' }))
    .mockResolvedValueOnce(JSON.stringify({ token: '', cookies: '' }))
    .mockResolvedValueOnce(reply({ code: -462, message: '请求受限' }))
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const login = await startQrLogin('netease')
  expect(await login.poll()).toMatchObject({ status: 'error', message: expect.stringContaining('请求受限') })
})

test('invalid synced lyrics fall back to plain lyrics', async () => {
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.includes('lrclib.net')
    ? { syncedLyrics: 'invalid', plainLyrics: '甲\n乙' } : {}))
  expect((await fetchLyrics(song)).map(x => x.text)).toEqual(['甲', '乙'])
})

test('malformed NetEase YRC falls back to LRC from the same response', async () => {
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.includes('/api/song/lyric/v1?')
    ? { yrc: { lyric: 'invalid' }, lrc: { lyric: '[00:01.20]甲\n[00:04]乙' } } : {}))
  expect(await fetchLyrics(song)).toEqual([{ timeSec: 1.2, text: '甲' }, { timeSec: 4, text: '乙' }])
})

test('a blank native download_file path rejects the transfer', async () => {
  const invoke = vi.fn().mockResolvedValue('  ')
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  vi.spyOn(youtube, 'ytDirect').mockResolvedValue({ url: 'https://example.org/a.webm', sourceName: 'test' })
  await expect(resolver.downloadTrack({ ...song, platform: 'youtube', id: 'youtube:42' })).rejects.toThrow('文件路径')
  expect(invoke.mock.calls[0].slice(0, 2)).toMatchObject(['download_file', { name: '甲 - 歌.webm' }])
})

test('concurrent duplicate downloads are ignored and failed downloads persist', async () => {
  await Promise.all([startDownloadTrack(song), startDownloadTrack(song)])
  expect(appStore.downloads).toHaveLength(1)
  expect(loadJSON<{ status: string }[]>('echo.pc.downloads.v1', [])[0].status).toBe('error')
})
test('local queue restores paused at the cursor without saving resolved URLs or counting a play', async () => {
  const resolve = vi.spyOn(resolver, 'resolveOnce').mockResolvedValue({ url: 'https://example.org/stream', sourceName: 'test' })
  updateSettings('audioQuality', 'lossless')
  await player.playTracks([xm, song], 1)
  expect(resolve.mock.calls[0][1]).toBe('flac')
  player.seek(33)
  await player.toggle()
  const fresh = new EchoPlayer()
  fresh.restoreQueue()
  expect(fresh.state).toMatchObject({ playing: false, positionSec: 33, index: 1, current: song })
  expect(JSON.stringify(loadJSON('playback.queue', []))).not.toContain('example.org')
  expect(resolve).toHaveBeenCalledTimes(1)
  await fresh.toggle()
  Media.last.onloadedmetadata()
  expect(Media.last.currentTime).toBe(33)
  await fresh.playTracks([])
  const cleared = new EchoPlayer()
  cleared.restoreQueue()
  expect(cleared.state.queue).toEqual([])
  updateSettings('audioQuality', 'high')
})

test('changing the index only writes the cursor, replacing or editing the queue persists tracks', async () => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { setItem })
  vi.spyOn(resolver, 'resolveOnce').mockResolvedValue({ url: 'https://example.org/audio', sourceName: 'test' })
  const local = new EchoPlayer()
  const second = { ...song, id: 'netease:43', platformId: '43' }
  await local.playTracks([song, second])
  await local.next()
  await local.prev()
  await local.playTracks(local.state.queue, 1)
  Media.last.onended()
  const queueWrites = () => setItem.mock.calls.filter(([key]) => key === 'echo.playback.queue')
  const cursors = setItem.mock.calls.filter(([key]) => key === 'echo.playback.cursor')
  expect(queueWrites()).toHaveLength(1)
  expect(cursors.map(([, value]) => JSON.parse(value).index)).toEqual([0, 1, 0, 1, 0])
  local.state.queue.push(xm)
  local.queueChanged()
  expect(JSON.parse(queueWrites()[1][1])).toHaveLength(3)
  await local.playTracks([])
  expect(queueWrites()[2][1]).toBe('[]')
})

test('source changes propagate to settings and invalidate prepared streams', async () => {
  const changed = vi.spyOn(player, 'sourcesChanged')
  const src = await importSource('/* @name local */ lx.send("inited", {sources:{kw:{}}})')
  setSourceEnabled(src.id, false)
  expect(appStore.sources.find(x => x.id === src.id)?.enabled).toBe(false)
  deleteSources([src.id])
  expect(changed).toHaveBeenCalledTimes(3)
  expect(() => setSourceEnabled(src.id, true)).toThrow()
})

test('download uses selected quality and persists the returned path', async () => {
  const download = vi.spyOn(resolver, 'downloadTrack').mockResolvedValue('/downloads/a.mp3')
  updateSettings('audioQuality', 'standard')
  await startDownloadTrack(song)
  expect(download).toHaveBeenCalledWith(song, '128k')
  expect(loadJSON<{ savedPath: string }[]>('echo.pc.downloads.v1', [])[0].savedPath).toBe('/downloads/a.mp3')
  updateSettings('audioQuality', 'high')
})
test('Bilibili account folder search uses the verified uid and rejects absent credentials', async () => {
  await expect(searchPlaylists('bilibili', '旅行')).rejects.toThrow('登录')
  saveAccount({ platform: 'bilibili', cookie: 'SESSDATA=test' })
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ code: 0, data: { isLogin: true, mid: 123 } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { list: [
      { id: 28, title: '旅行', media_count: 4 }, { id: 29, title: '现场' }
    ] } }))
  vi.stubGlobal('fetch', fetch)
  try {
    expect(await searchPlaylists('bilibili', '旅行')).toEqual([{ platform: 'bilibili', id: '28', title: '旅行', trackCount: 4 }])
    expect(fetch.mock.calls[1][0]).toContain('list-all?up_mid=123')
  } finally { removeAccount('bilibili') }
})

test('QQ account search returns created and collected lists and passes both ids on open', async () => {
  saveAccount({ platform: 'qq', cookie: 'qqmusic_uin=123; qqmusic_key=test' })
  const reply = (data: unknown) => Response.json({ code: 0, req: { code: 0, data } })
  const fetch = vi.fn().mockResolvedValueOnce(reply({ mymusic: { v_playlist: [{ tid: 77, dirid: 201, name: 'My List' }] } }))
    .mockResolvedValueOnce(reply({ v_fav_playlist: [{ info: { disstid: 88, diss_name: 'My Album' } }] }))
    .mockResolvedValueOnce(reply({ songlist: [{ mid: '9', title: 'Song' }] }))
  vi.stubGlobal('fetch', fetch)
  try {
    const results = await searchPlaylists('qq', 'my')
    expect(results.map(x => x.id)).toEqual(['77:201', '88'])
    expect((await playlistTracks('qq', results[0].id))[0].platformId).toBe('9')
    expect(JSON.parse(fetch.mock.calls[2][1].body).req.param).toMatchObject({ disstid: 77, dirid: 201 })
  } finally { removeAccount('qq') }
})

test('a failed history write cannot turn a downloaded file into a failed transfer', async () => {
  const setItem = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { throw Error('quota') })
  vi.stubGlobal('localStorage', { setItem })
  vi.spyOn(resolver, 'downloadTrack').mockResolvedValue('/downloads/song.mp3')
  await startDownloadTrack(song)
  expect(appStore.downloads[0]).toMatchObject({ status: 'done', savedPath: '/downloads/song.mp3' })
  expect(appStore.toasts.at(-1)?.type).toBe('error')
})
