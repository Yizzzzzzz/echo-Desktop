import { invoke } from '@tauri-apps/api/core'
import { bytes, native, type Row } from './http'
import { player } from './player'
import { fromWire } from './together'
import type { Track } from './types'

export interface LanRoom { id: string, name: string, address: string }
export type LanEvent = { type: 'connecting' | 'syncing' | 'connected' | 'reconnecting' | 'closed' | 'error' | 'queue' | 'room',
  message?: string, roomId?: string, queue?: Track[], members?: string[] }
export async function discoverLanRooms() {
  if (!native()) throw Error('局域网发现需要桌面端')
  return invoke<LanRoom[]>('discover_lan')
}
export function lanEndpoint(address: string) {
  const url = new URL(address.includes('://') ? address : 'ws://' + address)
  if (!['ws:', 'http:'].includes(url.protocol) || url.username || url.password || !+url.port ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) || !/^\d+(\.\d+){3}$/.test(url.hostname))
    throw Error('请使用局域网 IPv4 地址和端口')
  return { host: url.hostname, socket: 'ws://' + url.host + '/ws' }
}

type Sample = { group: number, t0: number, t1: number, rtt: number, offset: number }
export class LanClock {
  private samples: Sample[] = []
  private first?: Sample
  offset = 0
  rtt = 0
  get synced() { return this.samples.length === 16 }
  receive(m: Row, now: number) {
    const { t0, t1, t2, probeGroupId: group, probeGroupIndex: index } = m
    if (![t0,t1,t2].every(Number.isFinite) || t2 < t1) return
    const b = { group, t0, t1, rtt: now - t0 - (t2 - t1), offset: (t1 - t0 + t2 - now) / 2 }
    if (index === 0) { this.first = b; return }
    const a = this.first
    if (!a || a.group !== group || index !== 1 || Math.abs(t1 - a.t1 - (t0 - a.t0)) > 5) return
    this.first = undefined
    const best = a.rtt <= b.rtt ? a : b
    if (best.rtt < 0) return
    if (this.synced) this.samples.shift()
    this.samples.push(best)
    this.offset = this.samples.reduce((x, y) => x.rtt <= y.rtt ? x : y).offset
    this.rtt = this.samples.reduce((n, x) => n + x.rtt, 0) / this.samples.length
  }
}

export class LanQueueChunks {
  private active?: { id: string, buffer: Uint8Array, index: number, start: number }
  private completed?: string
  read(c: Row, ack: (r: Row) => void) {
    const { transferId, byteLength, index, count, data } = c
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(transferId) || c.kind !== 'STATE' || !Number.isInteger(byteLength) ||
      byteLength < 1 || byteLength > 2097152 || count !== Math.ceil(byteLength / 32768) ||
      !Number.isInteger(index) || index < 0 || index >= count || typeof data !== 'string' || data.length > 43692)
      throw Error('局域网队列分片无效')
    const chunk = bytes(data)
    if (chunk.length !== Math.min(32768, byteLength - index * 32768)) throw Error('队列分片长度异常')
    const reply = { type: 'LAN_QUEUE_ACK', queueAck: { transferId, index } }
    if (transferId === this.completed) { ack(reply); return }
    if (index === 0 && this.active?.id !== transferId)
      this.active = { id: transferId, buffer: new Uint8Array(byteLength), index: 0, start: performance.now() }
    const a = this.active
    if (!a || a.id !== transferId || a.buffer.length !== byteLength || index > a.index || performance.now() - a.start > 15000)
      throw Error('队列分片丢失或超时')
    if (index === a.index) { a.buffer.set(chunk, index * 32768); a.index++ }
    ack(reply)
    if (a.index < count) return
    this.active = undefined
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(a.buffer))
    if (value.type !== 'LAN_QUEUE_STATE' || value.queueChunk || value.queueAck) throw Error('队列内容异常')
    this.completed = transferId
    return value as Row
  }
}
function lanTrack(r: Row): Track {
  const { channelId, audioId, stableKey, name, artist, durationMs } = r
  const suffix = channelId === 'bilibili' ? r.subAudioId : channelId === 'youtubeMusic' ? r.playlistContextId : undefined
  if (!['netease','bilibili','youtubeMusic','lx-tx','lx-kg','lx-wy','lx-kw','lx-mg'].includes(channelId)
    || typeof audioId !== 'string' || !audioId || audioId.length > 256 || stableKey !== [channelId,audioId,suffix].filter(Boolean).join(':')
    || typeof name !== 'string' || typeof artist !== 'string' || name.length > 512 || artist.length > 512 || !(durationMs >= 0))
    throw Error('局域网曲目标识无效')
  // Only the native relay may supply audio. Never accept a peer URI or cookies.
  return fromWire({ channelId, audioId, stableKey, name, artist, durationMs, album: r.album,
    subAudioId: r.subAudioId, playlistContextId: r.playlistContextId })
}
type Options = { address: string, roomId?: string, name: string, onEvent: (event: LanEvent) => void }
export function joinLanTogether(opts: Options) {
  if (!native()) throw Error('局域网一起听需要桌面端')
  if (player.room) throw Error('请先退出当前房间')
  const endpoint = lanEndpoint(opts.address)
  const name = opts.name.trim()
  if (!name || name.length > 24) throw Error('昵称长度应为 1 至 24')
  const hooks = { allowed: () => false, listener: () => true, publish() {} }
  let roomId = opts.roomId, closed = false, attempts = 0, ws: WebSocket
  let synced = false, currentKey = ''
  let reconnect: ReturnType<typeof setTimeout>, probe: ReturnType<typeof setTimeout>, timer: ReturnType<typeof setTimeout>
  let owner = new AbortController()
  const notify = (type: LanEvent['type'], message?: string) => opts.onEvent({ type, roomId, message })
  const send = (r: Row) => {
    if (closed || ws.readyState !== 1) throw Error('房间连接不可用')
    ws.send(JSON.stringify(r))
  }
  function stop() {
    clearTimeout(probe)
    clearTimeout(timer)
    owner.abort()
    synced = false
    currentKey = ''
    if (player.room === hooks) player.releaseRoomAudio()
  }
  function close() {
    if (closed) return
    closed = true
    clearTimeout(reconnect)
    stop()
    if (player.room === hooks) player.room = undefined
    ws?.close()
    notify('closed')
  }
  function connect() {
    if (closed) return
    const socket = ws = new WebSocket(endpoint.socket)
    const clock = new LanClock(), chunks = new LanQueueChunks()
    const probes = new Map<number, number>()
    let port = 0, token = '', seq = 0, last = performance.now()
    let revision = -1, mediaId = '', position = 0, ready = false, armed = false
    let queue: Row | undefined, queueTracks: Track[] = [], waiting: Row[] = []
    function tick() {
      if (socket !== ws || closed || socket.readyState !== 1) return
      const t0 = performance.now()
      if (t0 - last > 20000) { socket.close(); return }
      probes.set(seq, t0)
      probes.delete(seq - 128)
      send({ type: 'NTP_REQUEST', t0, probeGroupId: Math.floor(seq / 2), probeGroupIndex: seq % 2,
        clientRTT: clock.rtt, clientCompensationMs: 0, clientNudgeMs: 0 })
      seq++
      probe = setTimeout(tick, seq % 2 === 0 && synced ? 2475 : 25)
    }
    function updateQueue(q: Row) {
      if (!Number.isSafeInteger(q?.revision) || q.revision < 0 || !Array.isArray(q.entries) || q.entries.length > 2000)
        throw Error('局域网队列无效')
      if (q.revision < (queue?.revision ?? -1)) return
      const ids = q.entries.map((e: Row) => e.id)
      if (new Set(ids).size !== ids.length || ids.some((id: string) => !/^[a-z0-9]{1,13}$/.test(id)) || (ids.length && !ids.includes(q.currentId)))
        throw Error('局域网队列索引无效')
      queueTracks = q.entries.map((e: Row) => lanTrack(e.track))
      queue = q
      opts.onEvent({ type: 'queue', roomId, queue: queueTracks })
      const buffered = waiting
      waiting = []
      for (const msg of buffered) receive(msg)
    }
    function hold(at: number) {
      const { queue: tracks, index, mode } = player.state
      if (player.resolved?.kind === 'lan' && tracks[index]) void player.applyRoom({ tracks, index, mode, playing: false, position: at }).catch(e => notify('error', String(e)))
    }
    async function load(m: Row, paused: boolean) {
      const rev = m.revision, resource = m.streamResource
      if (rev < revision) return
      if (!Number.isSafeInteger(rev) || (!paused && m.loadGeneration !== rev) || !resource?.mediaId ||
        !/^(audio\/|application\/octet-stream$)/.test(resource.mimeType) || !(m.trackTimeSeconds >= 0 && m.trackTimeSeconds <= 86400))
        throw Error('局域网媒体参数无效')
      const track = lanTrack(m.track)
      clearTimeout(timer)
      owner.abort()
      const { signal } = owner = new AbortController()
      revision = rev
      ready = armed = false
      currentKey = track.id
      mediaId = resource.mediaId
      position = m.trackTimeSeconds
      const index = queue?.entries.findIndex((e: Row) => e.id === queue?.currentId) ?? -1
      const tracks = index >= 0 && queueTracks[index]?.id === track.id ? queueTracks : [track]
      const mode = queue?.shuffleEnabled ? 'shuffle' : queue?.repeatMode === 1 ? 'repeat-one' : 'sequence'
      try {
        const url = await invoke<string>('open_lan_stream', { host: endpoint.host, port, mediaId, token })
        if (signal.aborted || player.room !== hooks) { await invoke('release_stream', { url }); return }
        await player.applyRoom({ tracks, index: tracks === queueTracks ? index : 0, mode, playing: false, position,
          audio: { url, kind: 'lan', sourceName: '局域网一起听' } })
        await player.waitForRoomAudio(url, signal)
        if (signal.aborted || paused || !synced) return
        ready = true
        send({ type: 'AUDIO_SOURCE_READY', mediaId, loadGeneration: rev })
      } catch (e) {
        if (signal.aborted) return
        send({ type: 'LAN_LOAD_FAILED', code: 'LOCAL_TRANSFER', revision: rev, loadGeneration: rev, mediaId })
        throw e
      }
    }
    function receive(m: Row) {
      const now = last = performance.now()
      if (m.code === 'VERSION') { notify('error', '局域网协议版本不兼容'); close(); return }
      if (!token) {
        if (m.type !== 'WELCOME' || m.protocolVersion !== 9 || !m.clientId || !m.room?.id || roomId && roomId !== m.room.id ||
          !Number.isInteger(m.mediaPort) || m.mediaPort <= 0 || m.mediaPort > 65535 || !/^[!-~]{1,1024}$/.test(m.mediaToken || ''))
          throw Error('房间或协议版本不匹配')
        roomId = m.room.id
        port = m.mediaPort
        token = m.mediaToken
        attempts = 0
        clearTimeout(probe)
        notify('syncing')
        if (m.room.queue) updateQueue(m.room.queue)
        tick()
        return
      }
      if (m.type === 'LIVENESS_PING') return send({ type: 'LIVENESS_PONG' })
      if (m.type === 'NTP_RESPONSE') {
        const key = m.probeGroupId * 2 + m.probeGroupIndex
        if (!probes.has(key) || probes.get(key) !== m.t0) return
        probes.delete(key)
        clock.receive(m, now)
        if (!synced && clock.synced) { synced = true; send({ type: 'SYNC' }); notify('connected') }
        return
      }
      if (m.type === 'LAN_ERROR') return notify('error', '局域网房间 ' + m.code)
      if (m.type === 'LAN_QUEUE_CHUNK') {
        const value = chunks.read(m.queueChunk, send)
        if (value) updateQueue(value.queueState)
        return
      }
      if (m.type === 'LAN_QUEUE_STATE') return updateQueue(m.queueState)
      if (m.type === 'ROOM_EVENT' && m.event?.room) {
        const room = m.event.room
        if (room.id !== roomId) throw Error('局域网房间已切换')
        opts.onEvent({ type: 'room', roomId, members: room.members?.map((r: Row) => r.username) })
        if (room.queue) updateQueue(room.queue)
      }
      if (m.type === 'LAN_HOLD' && m.revision >= revision) {
        clearTimeout(timer)
        owner.abort()
        revision = m.revision
        ready = armed = false
        mediaId = ''
        hold(m.trackTimeSeconds ?? player.state.positionSec)
        return
      }
      if (m.queueRevision != null && (!queue || queue.currentId !== m.queueCurrentId)) {
        if ((queue?.revision ?? -1) < m.queueRevision && waiting.length < 16) waiting.push(m)
        return
      }
      if (m.event?.type === 'LOAD_AUDIO_SOURCE' || m.type === 'LAN_PAUSED_STATE') {
        void load(m.event || m, !m.event).catch(e => notify('error', String(e)))
        return
      }
      const action = m.scheduledAction
      if (!action || !synced || m.revision < revision || !mediaId || m.streamResource?.mediaId !== mediaId ||
        action.audioSource !== currentKey || action.track?.stableKey !== currentKey) return
      if (m.type === 'LAN_ARM_PLAYBACK' && ready && m.mediaId === mediaId && action.type === 'PLAY' &&
          m.revision === revision && m.loadGeneration === revision && action.trackTimeSeconds === position) {
        armed = true
        return send({ type: 'LAN_OUTPUT_READY', mediaId, revision, loadGeneration: revision, clientCompensationMs: 0, clientNudgeMs: 0 })
      }
      if (m.type !== 'SCHEDULED_ACTION' || !['PLAY','PAUSE'].includes(action.type)) return
      const playing = action.type === 'PLAY'
      if (playing && m.intent !== 'FALLBACK' && (!armed || revision !== m.loadGeneration || m.revision !== revision)) return
      const delay = m.serverTimeToExecute - clock.offset - now
      if (!(Math.abs(delay) < 86400000) || !(action.trackTimeSeconds >= 0 && action.trackTimeSeconds <= 86400)) throw Error('同步时间无效')
      revision = m.revision
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (closed || player.room !== hooks || socket !== ws || player.resolved?.kind !== 'lan') return
        const { queue: tracks, index, mode } = player.state
        const late = playing ? Math.max(0, performance.now() - now - delay) / 1000 : 0
        void player.applyRoom({ tracks, index, mode, position: action.trackTimeSeconds + late, playing }).catch(e => notify('error', String(e)))
      }, Math.max(0, delay))
    }
    probe = setTimeout(() => socket.close(), 6000)
    socket.onopen = () => { if (!closed && ws === socket) send({ type: 'HELLO', protocolVersion: 9, roomId, name, volume: 1 }) }
    socket.onmessage = ({ data }) => {
      if (closed || ws !== socket || player.room !== hooks) return
      try {
        if (typeof data !== 'string' || new TextEncoder().encode(data).length > 65536) throw Error('房间消息过大或格式错误')
        receive(JSON.parse(data))
      } catch (e) { notify('error', String(e)); close() }
    }
    socket.onclose = e => {
      if (closed || ws !== socket) return
      if (e.code === 4000 || player.room !== hooks) return close()
      stop()
      notify('reconnecting')
      reconnect = setTimeout(connect, Math.min(10000, 1000 * 1.1 ** attempts++) * (1 + Math.random() * .15))
    }
  }
  connect()
  player.room = hooks
  notify('connecting')
  return {
    close,
    control(type: 'play' | 'pause' | 'next' | 'previous' | 'seek' | 'sync', seconds?: number) {
      if (!synced) throw Error('局域网房间尚未同步')
      if (type === 'sync') return send({ type: 'SYNC' })
      if (type === 'pause') return send({ type: 'PAUSE' })
      if (type === 'next' || type === 'previous') return send({ type: 'LAN_REQUEST_STEP', audioSource: currentKey, trackTimeSeconds: type === 'next' ? 1 : -1 })
      if (type === 'seek' && !(seconds != null && seconds >= 0 && seconds <= 86400)) throw Error('无效进度')
      send({ type: 'PLAY', intent: type === 'seek' ? 'SEEK' : 'PLAY_PAUSE', trackTimeSeconds: seconds })
    }
  }
}
