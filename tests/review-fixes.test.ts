import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { parseQrBodyCookies, Session } from '../src/core/login'
import { transcript, xmCleanHtml, xmCover, xmSearch } from '../src/core/ximalaya'
import type { Track } from '../src/core/types'

const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
async function mockHttp(fn: (url: URL, init: RequestInit) => Response, task: () => Promise<void>) {
  const old = globalThis.fetch
  globalThis.fetch = async (url, opts) => fn(new URL(String(url)), opts || {})
  try { await task() } finally { globalThis.fetch = old }
}

test('P1-03 Session.absorb honours Max-Age<=0 and past Expires deletions', () => {
  const s = new Session()
  s.absorb('1&_token=good; Path=/')
  assert.equal(s.values['1&_token'], 'good')
  s.absorb('1&_token=deleted; Max-Age=-1; Path=/')
  assert.equal(s.values['1&_token'], undefined)
  s.absorb('MUSIC_U=old; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/')
  assert.equal(s.values.MUSIC_U, undefined)
  s.absorb('MUSIC_U=live; Max-Age=3600; Expires=Wed, 01 Jan 2098 00:00:00 GMT; Path=/')
  assert.equal(s.values.MUSIC_U, 'live')
  s.absorb('MUSIC_U=; Max-Age=0')
  assert.equal(s.values.MUSIC_U, undefined)
})

test('P1-03 parseQrBodyCookies buffers Set-Cookie attributes per cookie', () => {
  assert.deepEqual(
    parseQrBodyCookies('MUSIC_U=old; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Domain=.music.163.com; HttpOnly'),
    {})
  assert.deepEqual(
    parseQrBodyCookies('MUSIC_U=live; Max-Age=1296000; Path=/;; __csrf=abc; Path=/; os=pc'),
    { MUSIC_U: 'live', __csrf: 'abc', os: 'pc' })
  assert.deepEqual(parseQrBodyCookies('MUSIC_U=live; __csrf=abc'), { MUSIC_U: 'live', __csrf: 'abc' })
  assert.deepEqual(parseQrBodyCookies('MUSIC_U=""; __csrf=abc'), { __csrf: 'abc' })
  assert.deepEqual(parseQrBodyCookies(''), {})
})

test('P1-05 ximalaya cover completion and transcript HTML cleaning', async () => {
  assert.equal(xmCover('group1/M00/cover.jpg'), 'https://imagev2.xmcdn.com/group1/M00/cover.jpg')
  assert.equal(xmCover('/storages/a.jpg'), 'https://imagev2.xmcdn.com/storages/a.jpg')
  assert.equal(xmCover('//imagev2.xmcdn.com/a.jpg'), 'https://imagev2.xmcdn.com/a.jpg')
  assert.equal(xmCover('http://imagev2.xmcdn.com/a.jpg'), 'https://imagev2.xmcdn.com/a.jpg')
  assert.equal(xmCover('null'), undefined)
  assert.equal(xmCover(''), undefined)
  assert.equal(
    xmCleanHtml('<p>段落一 &lt;注&gt;</p><p>段落二<br>换行 &quot;引&quot; &#39;单&#39; &amp; 符</p>'),
    '段落一 <注>\n段落二\n换行 "引" \'单\' & 符')
  const xm: Track = { platform: 'ximalaya', id: 'ximalaya:1', platformId: '1', title: '节目', artist: '主播' }
  await mockHttp(u => {
    assert.equal(u.pathname, '/revision/track/simple')
    return ok({ ret: 200, data: { trackInfo: { draft: '一<br>二</p><p>三 &lt;四&gt;' } } })
  }, async () => assert.equal(await transcript(xm), '一\n二\n三 <四>'))
})

test('P1-05 xmSearch probes past an empty response object to track.docs', async () => {
  await mockHttp(u => {
    assert.equal(u.pathname, '/revision/search')
    return ok({
      ret: 200,
      data: {
        response: {},
        track: { docs: [{ id: 7, title: '节目', nickname: '主播', coverPath: 'group1/M00/x.jpg' }] }
      }
    })
  }, async () => {
    const rows = await xmSearch('节目', 1, 'track')
    assert.equal(rows[0].platformId, '7')
    assert.equal(rows[0].cover, 'https://imagev2.xmcdn.com/group1/M00/x.jpg')
  })
  await mockHttp(() => ok({ ret: 200, data: { response: {} } }),
    async () => await assert.rejects(xmSearch('节目', 1, 'track'), /搜索响应异常/))
  await mockHttp(() => ok({ ret: 200, data: { track: { docs: [] } } }),
    async () => assert.deepEqual(await xmSearch('节目', 1, 'track'), []))
})

test('P1-08 listener REQUEST_LINK once, room_suspended pauses, stale socket ignored, 401 stops reconnect', async () => {
  const { joinTogether } = await import('../src/core/together')
  const { player } = await import('../src/core/player')
  const previousAudio = globalThis.Audio
  const previousSocket = globalThis.WebSocket
  class FakeAudio {
    paused = true
    currentTime = 0
    duration = 180
    readyState = 4
    volume = 1
    onpause = () => { }
    onplaying = () => { }
    ontimeupdate = () => { }
    constructor(public src = '') { }
    async play() { this.paused = false; this.onplaying() }
    pause() { this.paused = true; this.onpause() }
    removeAttribute() { }
    load() { }
  }
  globalThis.Audio = FakeAudio as unknown as typeof Audio
  const track: Track = { platform: 'netease', id: 'netease:1', platformId: '1', title: '歌', artist: '甲', durationSec: 180 }
  await player.applyRoom({
    tracks: [track], index: 0, position: 0, mode: 'sequence', playing: true,
    audio: { url: 'https://cdn.example.org/a.mp3', sourceName: 'test' }
  })
  assert.equal(player.wantsPlayback, true)

  const wire = {
    stableKey: 'netease:1', channelId: 'netease', audioId: '1', name: '歌', artist: '甲', durationMs: 180000
  }
  const state = {
    roomId: 'AB1', version: 2, roomStatus: 'active', controllerUserUuid: 'host-uuid',
    settings: { allowMemberControl: true, shareAudioLinks: true },
    queue: [wire], track: wire, currentIndex: 0,
    playback: { state: 'playing', basePositionMs: 0, baseTimestampMs: Date.now() }
  }
  const sockets: Socket[] = []
  class Socket {
    readyState = 1
    onopen = () => { }
    onmessage = (_e: { data: string }) => { }
    onclose = () => { }
    constructor(public url: string) { sockets.push(this) }
    send(msg: string) { sent.push(JSON.parse(msg)) }
    close() { this.readyState = 3 }
  }
  const sent: Record<string, unknown>[] = []
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  let left = 0
  vi.useFakeTimers()
  try {
    await mockHttp(u => {
      if (u.pathname === '/api/rooms/AB1/join')
        return ok({ ok: true, roomId: 'AB1', state, role: 'member', token: 'token1' })
      if (u.pathname === '/api/rooms/AB1/state') return ok({ error: 'gone' }, 401)
      assert.equal(u.pathname, '/api/rooms/AB1/leave')
      left++
      return ok({ ok: true })
    }, async () => {
      const handle = joinTogether({ server: 'https://room.example.org', name: '听众', room: 'ab1', onEvent: () => { } })
      await vi.advanceTimersByTimeAsync(0)
      assert.equal(sockets.length, 1)
      sockets[0].onopen()
      // Sharing on, no streamUrl in first state: exactly one REQUEST_LINK.
      assert.deepEqual(sent.map(e => e.type), ['REQUEST_LINK'])
      assert.equal(sent[0].requestTrackStableKey, 'netease:1')
      sockets[0].onmessage({ data: JSON.stringify({ type: 'state', roomId: 'AB1', state: { ...state, version: 3 } }) })
      assert.deepEqual(sent.map(e => e.type), ['REQUEST_LINK'])
      // Same-version room_suspended still pauses.
      sockets[0].onmessage({
        data: JSON.stringify({ type: 'room_suspended', roomId: 'AB1', state: { ...state, version: 3 } })
      })
      await vi.advanceTimersByTimeAsync(0)
      assert.equal(player.wantsPlayback, false)
      // Drop -> reconnect creates socket 2; /state 401 then closes for good.
      sockets[0].onclose()
      await vi.advanceTimersByTimeAsync(1000)
      assert.equal(sockets.length, 2)
      await vi.advanceTimersByTimeAsync(0)
      assert.equal(left, 1)
      // Stale socket events after close schedule nothing.
      sockets[0].onclose()
      sockets[1].onclose()
      await vi.advanceTimersByTimeAsync(30000)
      assert.equal(sockets.length, 2)
      handle.close()
    })
  } finally {
    vi.useRealTimers()
    globalThis.Audio = previousAudio
    globalThis.WebSocket = previousSocket
  }
})
