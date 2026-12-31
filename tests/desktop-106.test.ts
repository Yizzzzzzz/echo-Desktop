import { ListeningSession } from '../src/core/listening'
import { neteaseCloudSongs, addNeteasePlaylistTracks, recognizeSharedLink, biliVideoParts } from '../src/core'
import { afterEach, expect, test, vi } from 'vitest'
import { createCipheriv, createHash } from 'node:crypto'
import { cancelDownload, clearListeningBuckets, downloadTrack, EchoPlayer, getHomeSectionOrder,
  getStats, loadJSON, neteaseAlbum, neteaseArtist, neteaseArtistSongs, neteaseToplists,
  openDownloadDirectory, recordPlay, saveAccount, saveJSON, setHomeSectionOrder, ximalayaAlbumInfo, youtubeHome,
  type Track } from '../src/core'
import { eapi } from '../src/core/signing'
import { neteasePlayerRow } from '../src/core/netease'
import * as youtube from '../src/core/youtube'

const song: Track = { platform: 'youtube', platformId: 'a', id: 'youtube:a', title: '歌', artist: '甲' }
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  saveJSON('accounts', {})
  saveJSON('stats', {})
})

test('EAPI request matches independent AES ECB and MD5 vector with authenticated retry on 301', async () => {
  const path = '/api/song/enhance/player/url/v1'
  const params = { ids: '[42]', level: 'hires', encodeType: 'flac' }
  const data = JSON.stringify(params)
  const digest = createHash('md5').update('nobody' + path + 'use' + data + 'md5forencrypt').digest('hex')
  const cipher = createCipheriv('aes-128-ecb', 'e82ckenh8dichen8', null)
  const body = 'params=' + (cipher.update([path, data, digest].join('-36cd479b6b5-'), 'utf8', 'hex') + cipher.final('hex')).toUpperCase()
  expect(await eapi('/eapi/song/enhance/player/url/v1', params)).toBe(body)
  saveAccount({ platform: 'netease', cookie: 'MUSIC_U=ok' })
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ code: 301 }))
    .mockResolvedValueOnce(new Response('')).mockResolvedValueOnce(Response.json({ code: 200, data: [{ code: 200, type: 'flac' }] }))
  vi.stubGlobal('fetch', fetch)
  expect(await neteasePlayerRow('42', 'hires', new AbortController().signal)).toMatchObject({ type: 'flac' })
  expect(fetch.mock.calls[2]).toMatchObject(['https://interface.music.163.com/eapi/song/enhance/player/url/v1',
    { body, method: 'POST', headers: { Cookie: 'MUSIC_U=ok' } }])
})
test('section order removes obsolete entries, fills missing defaults and persists groups separately', () => {
  expect(setHomeSectionOrder([])).toEqual(['continue','radar','trending','recommended','bilibili'])
  setHomeSectionOrder(['bilibili','radar','bad','radar'])
  expect(getHomeSectionOrder()).toEqual(['bilibili','radar','continue','trending','recommended'])
  expect(getHomeSectionOrder('international')).toEqual(['spotlight','continue','feed'])
})
test('weekday migration and clearing retain recent tracks but remove totals and events', () => {
  saveJSON('stats',{ byDay: { '2026-07-06': { plays: 1, seconds: 9 } } })
  expect(getStats().byWeekday[0].seconds).toBe(9)
  recordPlay(song,45)
  saveJSON('echo.pc.playEvents.v1',[{ id: 1 }])
  clearListeningBuckets()
  expect(getStats()).toEqual({ byDay: {}, byHour: {}, byWeekday: {}, byTrack: {}, byPlatform: {}, recent: [song], totalPlays: 0, totalSeconds: 0 })
  expect(loadJSON('echo.pc.playEvents.v1', null)).toEqual([])
})
test('download cancel IPC targets the transfer and rejected cancellation never becomes success', async () => {
  vi.stubGlobal('window', globalThis)
  let reject!: (error: Error) => void
  const invoke = vi.fn(async (cmd: string) => {
    if (cmd === 'download_file') return new Promise((_, fail) => { reject = fail })
    if (cmd === 'cancel_download') reject(Error('下载已取消'))
  })
  vi.stubGlobal('__TAURI_INTERNALS__',{ invoke })
  vi.spyOn(youtube,'ytDirect').mockResolvedValue({ sourceName: 'test', url: 'https://example.org/file.webm' })
  const task = downloadTrack(song, '320k', 'task1')
  await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
  const done = expect(task).rejects.toThrow('取消')
  await cancelDownload('task1')
  await done
  expect(invoke).toHaveBeenCalledWith('cancel_download', { transferId: 'task1' }, undefined)
  await expect(cancelDownload('task1')).rejects.toThrow('已结束')
  await openDownloadDirectory()
  expect(invoke.mock.calls.at(-1)?.[0]).toBe('open_download_directory')
})
test('local playback uses relay, releases it and does not resolve online', async () => {
  vi.stubGlobal('window', globalThis)
  const invoke = vi.fn().mockResolvedValue('http://127.0.0.1:1234/id')
  vi.stubGlobal('__TAURI_INTERNALS__',{ invoke })
  vi.stubGlobal('Audio', class { play() {} pause() {} load() {} removeAttribute() {} })
  const p = new EchoPlayer()
  await p.playDownloaded(song, '/tmp/file.mp3')
  expect(p.resolved?.kind).toBe('local')
  await p.playTracks([])
  expect(invoke.mock.calls.map(c => c[0])).toEqual(['open_download','release_stream'])
})
test('mobile artist, album, chart and Ximalaya detail paths return parsed objects', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch',fetch)
  for (const body of [{ data: { artist: { id: 42, name: '甲' } } }, { songs: [{ id: 1, name: '歌曲' }] },
    { album: { id: 8, name: '专辑' }, songs: [{ id: 2, name: '二' }] }, { list: [{ id: 5, name: '榜' }] },
    { data: { albumPageMainInfo: { albumTitle: '专辑', intro: '<p>简介</p>' }, tracksInfo: { trackTotalCount: 3 } } }])
    fetch.mockResolvedValueOnce(Response.json({ code: 200, ...body }))
  expect((await neteaseArtist('42')).name).toBe('甲')
  expect((await neteaseArtistSongs('42'))[0].id).toBe('netease:1')
  expect(await neteaseAlbum('8')).toMatchObject({ tracks: [{ title: '二' }] })
  expect(fetch.mock.calls[2][0]).toContain('interface.music.163.com/weapi/v1/album/8')
  expect((await neteaseToplists())[0].id).toBe('5')
  expect(await ximalayaAlbumInfo('9')).toMatchObject({ title: '专辑', trackCount: 3, description: '简介' })
})
test('YouTube browse maps mixed shelf kinds, keeps continuation and rejects unusable payload', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch',fetch)
  const boot = () => new Response('{"INNERTUBE_API_KEY":"key"}')
  const tile = (endpoint: unknown) => ({ musicTwoRowItemRenderer: { title: { runs: [{ text: '标题' }] }, navigationEndpoint: endpoint } })
  fetch.mockResolvedValueOnce(boot()).mockResolvedValueOnce(Response.json({ sectionListRenderer: {
    contents: [{ musicCarouselShelfRenderer: { contents: [tile({ watchEndpoint: { videoId: 'abc' } }),
      tile({ browseEndpoint: { browseId: 'UC1' } }), tile({ browseEndpoint: { browseId: 'MPRE1' } })] } }],
    continuations: [{ nextContinuationData: { continuation: 'next' } }]
  } })).mockResolvedValueOnce(boot()).mockResolvedValueOnce(Response.json({}))
  const page = await youtubeHome()
  expect(page.shelves[0].items.map(x => x.kind)).toEqual(['track','artist','album'])
  expect(page.continuation).toBe('next')
  expect(JSON.parse(fetch.mock.calls[1][1].body).browseId).toBe('FEmusic_home')
  await expect(youtubeHome()).rejects.toThrow('首页')
})

test('a live session cannot write back time from before clearing', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const session = new ListeningSession(song, () => {})
  session.playing()
  clock.mockReturnValue(29000)
  clearListeningBuckets()
  clock.mockReturnValue(32000)
  session.flush()
  expect(getStats()).toMatchObject({ totalSeconds: 3, totalPlays: 0 })
})
test('mobile cloud pagination, playlist write errors, video parts and link recognition', async () => {
  saveAccount({ platform: 'netease', cookie: 'MUSIC_U=test' })
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ code: 200, count: 2, data: [{ songId: 42, songName: '歌' }] }))
    .mockResolvedValueOnce(Response.json({ code: 200, body: { code: 502, message: '已存在' } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { aid: 1, pages: [
      { page: 1, cid: 23, part: '甲' }, { page: 2, cid: 24, part: '乙' }] } }))
  vi.stubGlobal('fetch',fetch)
  expect(await neteaseCloudSongs(0,1)).toMatchObject({ nextOffset: 1, tracks: [{ title: '歌', platformId: '42' }] })
  await expect(addNeteasePlaylistTracks('10',['42'])).rejects.toThrow('已存在')
  expect((await biliVideoParts('BV1234567890'))[1]).toMatchObject({ title: '乙', raw: { p: '2', cid: '24' } })
  expect(recognizeSharedLink('https://www.bilibili.com/video/BV1234567890?p=2')).toMatchObject({ kind: 'video', page: 2 })
  expect(recognizeSharedLink('https://music.163.com/#/playlist?id=456')).toMatchObject({ kind: 'playlist', id: '456' })
})
