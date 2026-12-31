import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { player, saveJSON } from '../src/core'
import { appStore, connectTogetherRoom, disconnectTogetherRoom } from '../src/ui/state/appStore'

const sockets: Socket[] = []
const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const options = { server: 'wss://room.example.org/', room: 'ab1', name: '听友', role: 'listener' as const }
const state = {
  roomId: 'AB1', roomStatus: 'active', version: 1, controllerUserUuid: 'other',
  members: [{ userUuid: 'me' }, { userUuid: 'other' }],
  settings: { allowMemberControl: true }, queue: [], currentIndex: -1,
  playback: { state: 'paused', basePositionMs: 0 }
}
class Socket {
  readyState = 1
  sent: unknown[] = []
  onopen = () => {}
  onclose = () => {}
  onmessage = (_event: { data: string }) => {}
  constructor() { sockets.push(this) }
  receive(event: unknown) { this.onmessage({ data: JSON.stringify(event) }) }
  send(data: string) { this.sent.push(JSON.parse(data)) }
  close() { this.readyState = 3; this.onclose() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal('fetch', fetch.mockReset().mockImplementation(async () => Response.json({ ok: true })))
  sockets.length = 0
  saveJSON('ltw.userUuid', 'me')
})

afterEach(() => {
  disconnectTogetherRoom(true)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function join() {
  fetch.mockResolvedValueOnce(Response.json({
    ok: true, roomId: 'AB1', state, role: 'member', token: 'test', joinSecret: 'secret'
  }))
  connectTogetherRoom(options)
  await vi.advanceTimersByTimeAsync(0)
  expect(appStore.together).toMatchObject({
    connected: true, role: 'listener', server: 'https://room.example.org', joinSecret: 'secret'
  })
  sockets[0].onopen()
  return sockets[0]
}

function expectClosed(notice: string) {
  expect(appStore.together).toMatchObject({
    connecting: false, connected: false, role: 'none', members: [], joinSecret: '', notice
  })
  expect(player.room).toBeUndefined()
}

test('empty queues go over the socket using the current controller role after every transfer', async () => {
  const socket = await join()
  await player.playTracks([])
  socket.receive({ type: 'state', state: { ...state, controllerUserUuid: 'me', version: 2 } })
  expect(player.room?.listener()).toBe(false)
  expect(appStore.together.role).toBe('host')
  expect(appStore.together.members.map(m => m.role)).toEqual(['host', 'listener'])
  await player.playTracks([])
  socket.receive({ type: 'event', result: { applied: { state: { ...state, version: 3 } } } })
  expect(player.room?.listener()).toBe(true)
  expect(appStore.together.role).toBe('listener')
  await player.playTracks([])
  const empty = { queue: [], currentIndex: -1, shouldPlay: false }
  expect(socket.sent).toMatchObject([
    { ...empty, type: 'REQUEST_SET_QUEUE' }, { ...empty, type: 'SET_QUEUE' }, { ...empty, type: 'REQUEST_SET_QUEUE' }
  ])
})

test('closed status nested in an applied event is normalized to room_closed', async () => {
  const socket = await join()
  socket.receive({ type: 'event', result: { applied: { state: { ...state, roomStatus: 'closed' } } } })
  expectClosed('房间已关闭')
  expect(socket.readyState).toBe(3)
  await vi.advanceTimersByTimeAsync(32000)
  expect(sockets).toHaveLength(1)
})

test.each([401, 404, 410])('reconnect HTTP %i disconnects the room and stops retries', async status => {
  const socket = await join()
  fetch.mockResolvedValueOnce(Response.json({}, { status }))
  socket.close()
  await vi.advanceTimersByTimeAsync(1000)
  expect(fetch.mock.calls[1][0]).toBe('https://room.example.org/api/rooms/AB1/state')
  expectClosed('房间连接已断开')
  expect(sockets[1].readyState).toBe(3)
  await vi.advanceTimersByTimeAsync(32000)
  expect(sockets).toHaveLength(2)
  expect(fetch.mock.calls.map(([url]) => new URL(url).pathname.split('/').pop())).toEqual(['join', 'state', 'leave'])
})

test('a rejected join clears connecting state and preserves the error', async () => {
  fetch.mockResolvedValueOnce(Response.json({ ok: false, error: '房间已满' }))
  connectTogetherRoom(options)
  expect(appStore.together.connecting).toBe(true)
  await vi.advanceTimersByTimeAsync(0)
  expectClosed('房间连接已断开')
  expect(appStore.together.error).toContain('房间已满')
  expect(sockets).toHaveLength(0)
})
