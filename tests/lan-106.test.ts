import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { joinLanTogether, joinTogether, player, saveJSON } from '../src/core'
import { lanEndpoint, LanQueueChunks } from '../src/core/lan'
import type { Row } from '../src/core/http'

const sockets: Socket[] = []
class Socket {
  readyState = 1
  sent: Row[] = []
  onopen = () => {}
  onclose = (_e: Row) => {}
  onmessage = (_e: Row) => {}
  constructor(readonly url: string) { sockets.push(this) }
  send(s: string) { this.sent.push(JSON.parse(s)) }
  receive(e: Row) { this.onmessage({ data: JSON.stringify(e) }) }
  close(code = 1006) { this.readyState = 3; this.onclose({ code }) }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal('window', globalThis)
  sockets.length = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  player.room = undefined
})

test('LAN queues are bounded, acknowledged, decoded and deduplicated', () => {
  const chunks = new LanQueueChunks(), ack = vi.fn()
  const raw = JSON.stringify({ type: 'LAN_QUEUE_STATE', text: 'a'.repeat(33000) })
  const chunk = { transferId: 'x', byteLength: raw.length, count: 2, kind: 'STATE', index: 0, data: btoa(raw.slice(0,32768)) }
  expect(chunks.read(chunk, ack)).toBeUndefined()
  const end = { ...chunk, index: 1, data: btoa(raw.slice(32768)) }
  expect(chunks.read(end, ack)?.type).toBe('LAN_QUEUE_STATE')
  expect(chunks.read(end, ack)).toBeUndefined()
  expect(ack).toHaveBeenCalledTimes(3)
  expect(() => chunks.read({ ...chunk, byteLength: 3000000 }, ack)).toThrow()
  expect(() => lanEndpoint('8.8.8.8:9090')).toThrow()
})
test('v9 handshake, timing samples, ready barrier, schedule and reconnect request fresh state', async () => {
  const invoke = vi.fn().mockResolvedValue('http://127.0.0.1:4444/id')
  vi.stubGlobal('__TAURI_INTERNALS__',{ invoke })
  const apply = vi.spyOn(player, 'applyRoom').mockResolvedValue()
  vi.spyOn(player,'waitForRoomAudio').mockResolvedValue()
  vi.spyOn(player,'resolved','get').mockReturnValue({ url: 'http://127.0.0.1:4444/id', kind: 'lan', sourceName: 'LAN' })
  const onEvent = vi.fn()
  const handle = joinLanTogether({ name: '甲', address: '192.168.1.1:8080', onEvent })
  const sync = async (s: Socket) => {
    s.onopen()
    expect(s.sent[0]).toMatchObject({ type: 'HELLO', protocolVersion: 9 })
    s.receive({ type: 'WELCOME', room: { id: 'r' }, clientId: 'c', protocolVersion: 9, mediaToken: 'test', mediaPort: 9090 })
    for (let i=0;i<32;i++) {
      const p = s.sent.at(-1)!
      s.receive({ ...p, type: 'NTP_RESPONSE', t1: p.t0 + 10, t2: p.t0 + 10 })
      await vi.advanceTimersByTimeAsync(25)
    }
    expect(s.sent.some(e => e.type === 'SYNC')).toBe(true)
  }
  const s = sockets[0]
  await sync(s)
  const track = { channelId: 'netease', audioId: '42', name: '歌', artist: '甲', durationMs: 60000, stableKey: 'netease:42' }
  const streamResource = { mediaId: 'e9381234-af72-4b73-aec7-77a93782ac28', mimeType: 'audio/mpeg' }
  const state = { revision: 1, loadGeneration: 1, streamResource, track, trackTimeSeconds: 0 }
  s.receive({ type: 'ROOM_EVENT', event: { ...state, type: 'LOAD_AUDIO_SOURCE' } })
  await vi.advanceTimersByTimeAsync(0)
  expect(invoke).toHaveBeenCalledWith('open_lan_stream', expect.objectContaining({ port: 9090, host: '192.168.1.1' }), undefined)
  expect(s.sent.at(-1)?.type).toBe('AUDIO_SOURCE_READY')
  const action = { ...state, mediaId: streamResource.mediaId, scheduledAction: { type: 'PLAY', track, trackTimeSeconds: 0, audioSource: track.stableKey } }
  s.receive({ type: 'LAN_ARM_PLAYBACK', ...action })
  expect(s.sent.at(-1)?.type).toBe('LAN_OUTPUT_READY')
  s.receive({ type: 'SCHEDULED_ACTION', ...action, serverTimeToExecute: performance.now() + 110 })
  await vi.advanceTimersByTimeAsync(101)
  expect(apply.mock.calls.at(-1)?.[0].playing).toBe(true)
  s.close()
  await vi.advanceTimersByTimeAsync(1200)
  await sync(sockets[1])
  expect(sockets[1].sent[0].roomId).toBe('r')
  sockets[1].close(4000)
  await vi.advanceTimersByTimeAsync(12000)
  expect(sockets).toHaveLength(2)
  handle.close()
})
test('cloud reconnect replays only latest unacknowledged intent and preserves event ID', async () => {
  const state = { roomId: 'AB', version: 1, controllerUserUuid: 'me', queue: [], playback: {}, settings: {} }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok:true, state, roomId:'AB', token:'t' })))
  saveJSON('ltw.userUuid','me')
  const h = joinTogether({ server:'https://example.org', name:'甲', room:'AB', onEvent() {} })
  await vi.advanceTimersByTimeAsync(0)
  const s = sockets[0]
  s.onopen()
  h.send({ type:'PLAY' })
  h.send({ type:'PAUSE' })
  h.send({ type:'SEEK' })
  s.receive({ type:'control_ack', eventId:s.sent[2].eventId })
  s.close()
  await vi.advanceTimersByTimeAsync(1100)
  sockets[1].onopen()
  expect(sockets[1].sent).toEqual([s.sent[1]])
  h.close()
})
