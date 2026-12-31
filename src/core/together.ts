import { json, postJSON, validUrl, type Row } from './http'
import { player } from './player'
import { biliPartId, loadJSON, saveJSON } from './store'
import type { Track, PlatformId } from './types'
import { PLATFORMS } from './types'
import { prompt } from './race'
import { biliHeaders } from './search'

const aliases: Record<string, PlatformId> = { kg: 'kugou', kw: 'kuwo', mg: 'migu', wy: 'netease', bili: 'bilibili', tx: 'qq', xm: 'ximalaya', youtubeMusic: 'youtube' }
export function publicMedia(value: string) {
  if (!validUrl(value) || prompt(value)) return false
  const host = new URL(value).hostname.toLowerCase().replace(/\.$/, '')
  if (host.includes(':')) return /^\[[23]/.test(host)
  if (!host.includes('.') || /\.(localhost|local)$/.test(host)) return false
  if (!/^[\d.]+$/.test(host)) return true
  const [a, b] = host.split('.').map(Number)
  return ![0, 10, 127].includes(a) && a < 224 && !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254)
    && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && b === 168)
}
function wireTrack(t: Track, links: string[] = []): Row {
  const channelId = t.raw?.ltwChannel || (t.platform === 'youtube' ? 'youtubeMusic' : t.platform)
  const subAudioId = t.platform === 'bilibili' ? biliPartId(t) : t.raw?.subAudioId || t.raw?.cid
  const playlistContextId = t.raw?.playlistContextId
  const suffix = channelId === 'bilibili' ? subAudioId : channelId === 'youtubeMusic' ? playlistContextId : undefined
  const stableKey = [channelId, t.platformId, suffix].filter(Boolean).join(':')
  const streamUrls = t.platform === 'ximalaya' ? [] : [...new Set(links.filter(publicMedia))].slice(0, 3)
  return {
    stableKey, channelId, audioId: t.platformId, subAudioId, playlistContextId, streamUrls, streamUrl: streamUrls[0],
    name: t.title || '未知歌曲', artist: t.artist || '未知歌手', album: t.album, durationMs: ms(t.durationSec || 0),
    coverUrl: t.cover && publicMedia(t.cover) ? t.cover : undefined
  }
}
const ms = (sec: number) => Math.min(86400000, Math.max(0, Math.floor(sec * 1000)))
export function fromWire(r: Row): Track {
  const code = String(r.channelId).replace(/^lx-/, '')
  const platform = aliases[code] || PLATFORMS.find(x => x.id === code)?.id || 'netease'
  return {
    id: r.stableKey, platform, platformId: String(r.audioId), title: r.name, artist: r.artist, album: r.album,
    cover: publicMedia(r.coverUrl) ? r.coverUrl : undefined, durationSec: r.durationMs / 1000 || undefined,
    raw: { ltwChannel: r.channelId, subAudioId: r.subAudioId || '', playlistContextId: r.playlistContextId || '' }
  }
}
function snapshot(share: boolean) {
  const { queue, index, positionSec, mode } = player.state
  if (!queue[index]) return
  const start = Math.max(0, index - 1999), currentIndex = index - start
  const a = player.resolved
  const tracks = queue.slice(start, start + 2000).map((t, i) => wireTrack(t, i === currentIndex && a && share ? [a.url, ...a.backups || []] : []))
  return {
    queue: tracks, track: tracks[currentIndex], currentIndex, positionMs: ms(positionSec), isPlaying: player.wantsPlayback,
    repeatMode: mode === 'repeat-one' ? 1 : 2, shuffleEnabled: mode === 'shuffle'
  }
}
type Options = { server: string, room: string, name: string, onEvent: (event: any) => void }
export function joinTogether(opts: Options) {
  const invite = /^echo(?:-debug)?:\/\/listen-together\/(?:join)?\?/i.test(opts.room) ? new URL(opts.room).searchParams : null
  let room = (invite?.get('roomId') || invite?.get('room') || opts.room).trim().toUpperCase()
  if (room && !/^[A-Z0-9]+$/.test(room)) throw Error('房间号无效')
  const base = (invite?.get('baseUrl') || invite?.get('server') || opts.server || 'https://neriplayer.hancat.work').trim().replace(/^ws/, 'http').replace(/\/+$/, '')
  if (!validUrl(base) || /[?#]/.test(base)) throw Error('服务器地址无效')
  const root = base + '/api/rooms'
  const userUuid = loadJSON('ltw.userUuid', crypto.randomUUID() as string)
  saveJSON('ltw.userUuid', userUuid)
  const nickname = opts.name.replace(/[^\p{Script=Han}A-Za-z0-9]/gu, '').slice(0, 24) || (room ? 'Echo听众' : 'Echo房主')
  const instance = crypto.randomUUID(), outbox: Row[] = [], sent = new Set<string>()
  let token = '', wsUrl = '', host = false, closed = false, seq = 0, delay = 1, version = -1, linkRequest = ''
  let state: Row = {}, socket: WebSocket | undefined, beat: ReturnType<typeof setInterval> | undefined, retry: ReturnType<typeof setTimeout> | undefined
  const endpoint = () => root + '/' + room
  const error = (e: unknown) => { if (!closed) opts.onEvent({ type: 'error', message: String(e) }) }
  const auth = () => ({ Authorization: 'Bearer ' + token })
  // Android ListenTogetherControlOutbox keeps the latest unacknowledged
  // event for each intent. Preserve IDs and sequence numbers across sockets.
  const pending = new Map<string, Row>()
  const intent = (type: string) => {
    const key = type.replace(/^REQUEST_/, '')
    if (key === 'PLAY' || key === 'PAUSE') return 'transport'
    if (['SET_TRACK', 'SET_QUEUE', 'SEEK', 'PLAYBACK_MODE', 'TRACK_FINISHED'].includes(key)) return key
  }
  function flush() {
    while (outbox.length && socket?.readyState === 1) {
      socket.send(JSON.stringify(outbox[0]))
      outbox.shift()
    }
  }
  function send(e: Row) {
    if (closed || !e?.type) return
    const event = { eventId: crypto.randomUUID(), clientTimeMs: Date.now(), clientInstanceId: instance, clientSequence: ++seq, ...e }
    const key = intent(e.type)
    if (key) {
      const old = pending.get(key)
      if (old && outbox.includes(old)) outbox.splice(outbox.indexOf(old), 1)
      pending.delete(key)
      pending.set(key, event)
    }
    outbox.push(event)
    flush()
  }
  const hooks = { listener: () => !host, allowed: () => host || state.settings?.allowMemberControl === true, publish }
  function publish(type: string) {
    if (closed || !hooks.allowed() || (!host && type === 'LINK_READY')) return
    const snap = snapshot(host && !!state.settings?.shareAudioLinks)
    if (!snap) {
      if (type === 'HEARTBEAT') send({ type })
      if (type === 'SET_QUEUE' && !player.state.queue.length) {
        send({ type: host ? type : 'REQUEST_SET_QUEUE', currentIndex: -1, queue: [], shouldPlay: false })
      }
      return
    }
    if (type === 'LINK_READY' && !snap.track.streamUrl) return
    const event: Row = {
      type: host ? type : 'REQUEST_' + type, currentIndex: snap.currentIndex, track: snap.track,
      requestTrackStableKey: snap.track.stableKey, positionMs: snap.positionMs, shouldPlay: snap.isPlaying, state: snap.isPlaying ? 'playing' : 'paused'
    }
    if (['SET_TRACK', 'SET_QUEUE', 'LINK_READY'].includes(type)) event.queue = snap.queue
    if (['SET_TRACK', 'SET_QUEUE', 'PLAYBACK_MODE'].includes(type)) Object.assign(event, { repeatMode: snap.repeatMode, shuffleEnabled: snap.shuffleEnabled })
    send(event)
  }
  function forward(e: Row) {
    const cause = e.causedBy, type = cause?.type?.replace(/^REQUEST_/, '')
    if (!host || !state.settings?.allowMemberControl || !cause?.type?.startsWith('REQUEST_') || sent.has(cause.eventId)) return
    if (!['SET_TRACK', 'SET_QUEUE', 'PLAY', 'PAUSE', 'SEEK', 'PLAYBACK_MODE'].includes(type)) return
    if (['PLAY', 'PAUSE', 'SEEK'].includes(type) && e.requestTrackStableKey && e.requestTrackStableKey !== state.track?.stableKey) return
    if (cause.eventId) sent.add(cause.eventId)
    const eventId = crypto.randomUUID()
    sent.add(eventId)
    send({
      eventId, type, positionMs: e.positionMs ?? e.expectedPositionMs, currentIndex: e.currentIndex, shouldPlay: e.shouldPlay,
      track: e.track ? wireTrack(fromWire(e.track)) : undefined, queue: e.queue?.map((r: Row) => wireTrack(fromWire(r))),
      state: e.stateName, repeatMode: e.repeatMode, shuffleEnabled: e.shuffleEnabled, requestTrackStableKey: e.requestTrackStableKey
    })
  }
  function accept(e: Row) {
    if (closed || e.roomId && e.roomId !== room) return
    const applied = e.result?.applied, next = e.state || applied?.state, cause = e.causedBy || applied?.causedBy
    const ack = cause?.eventId || e.result?.eventId || e.ackEventId || (['ack','control_result','control_ack'].includes(e.type) && e.eventId)
    if (ack) for (const [key, event] of pending) if (event.eventId === ack) pending.delete(key)
    if (e.result?.error) error(e.result.error)
    if (next && (next.roomId !== room || next.version < version)) return
    if (e.type === 'room_closed' || next?.roomStatus === 'closed') { opts.onEvent({ ...e, type: 'room_closed' }); close(); return }
    if (e.type === 'member_control_requested') forward(e)
    if (e.type === 'link_requested' && host && e.requestTrackStableKey === state.track?.stableKey) publish('LINK_READY')
    // Host going offline may not bump the version (or carry state at all);
    // suspension pauses local playback unconditionally (iOS room_suspended).
    const suspended = e.type === 'room_suspended'
    const force = !host && ['hello', 'welcome', 'room_resumed', 'reconnected'].includes(e.type)
    if (next && (next.version !== version || suspended || force)) {
      state = next
      if (state.controllerUserUuid) host = state.controllerUserUuid === userUuid
      version = next.version
      if (!host || sent.has(cause?.eventId) || cause && cause.userUuid !== userUuid || suspended) {
        const p = state.playback, index = state.currentIndex
        const tracks: Track[] = state.queue.map(fromWire)
        const track = state.track || state.queue[index]
        if (track && tracks[index]) tracks[index] = fromWire(track)
        const elapsed = p.state === 'playing' ? Math.max(0, Date.now() - p.baseTimestampMs) * (p.playbackRate ?? 1) : 0
        const position = (e.expectedPositionMs ?? applied?.expectedPositionMs ?? (p.basePositionMs + elapsed)) / 1000
        const links: string[] = state.settings?.shareAudioLinks && track && tracks[index]?.platform !== 'ximalaya' ?
          [...new Set<string>([track.streamUrl, ...track.streamUrls || []].filter(publicMedia))].slice(0, 3) : []
        if (!tracks.length || tracks[index]) void player.applyRoom({
          tracks, index, position,
          mode: p.shuffleEnabled ? 'shuffle' : p.repeatMode === 1 ? 'repeat-one' : 'sequence',
          playing: !suspended && p.state === 'playing' && state.roomStatus === 'active',
          audio: links.length ? {
            url: links[0], backups: links.slice(1), sourceName: '一起听',
            headers: tracks[index]?.platform === 'bilibili' ? biliHeaders : undefined
          } : undefined
        }).catch(error)
        // Listener with link sharing on but no streamUrl yet: ask the host
        // once per track instead of silently racing locally (iOS REQUEST_LINK).
        if (!host && state.settings?.shareAudioLinks && track?.stableKey && tracks[index] &&
          tracks[index].platform !== 'ximalaya') {
          if (links.length) linkRequest = ''
          else if (linkRequest !== track.stableKey) {
            linkRequest = track.stableKey
            send({ type: 'REQUEST_LINK', requestTrackStableKey: track.stableKey, currentIndex: index })
          }
        }
      }
    } else if (suspended && player.state.current) {
      const { queue, index, positionSec, mode } = player.state
      void player.applyRoom({ tracks: queue, index, position: positionSec, mode, playing: false }).catch(error)
    }
    opts.onEvent(next ? { ...e, role: host ? 'controller' : 'member', server: base } : e)
  }
  function connect() {
    if (closed) return
    clearTimeout(retry)
    const url = new URL(endpoint().replace(/^http/, 'ws') + '/ws')
    let dest = url
    if (wsUrl) {
      const provided = new URL(wsUrl)
      if (provided.protocol === 'wss:' || provided.protocol === 'ws:' && url.protocol === 'ws:') dest = provided
    }
    if (!dest.searchParams.has('token')) dest.searchParams.set('token', token)
    const ws = socket = new WebSocket(dest)
    let awaiting = false
    // A stale socket's late events must not clear the new socket's heartbeat
    // or schedule a duplicate reconnect (mobile socket-owner guard).
    ws.onopen = () => {
      if (socket !== ws) return
      if (closed) return ws.close()
      awaiting = false
      clearInterval(beat)
      const batch = new Set([...pending.values(), ...outbox])
      outbox.length = 0
      for (const event of batch) {
        const key = intent(event.type)
        if (key && state.roomId && (event.type.startsWith('REQUEST_') ? host || !hooks.allowed() : !host)) {
          pending.delete(key)
          continue
        }
        outbox.push(event)
      }
      flush()
      beat = setInterval(() => {
        if (socket !== ws) return clearInterval(beat)
        if (awaiting) return ws.close()
        awaiting = true
        ws.send(JSON.stringify({ type: 'ping' }))
        if (host) publish('HEARTBEAT')
      }, 16000)
    }
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return
      try {
        const e = JSON.parse(data)
        delay = 1
        if (['pong', 'np_pong'].includes(e.type)) awaiting = false
        accept(e)
      } catch (e) { error(e) }
    }
    ws.onclose = () => {
      if (socket !== ws) return
      clearInterval(beat)
      if (closed) return
      retry = setTimeout(() => {
        if (closed) return
        connect()
        const current = socket
        linkRequest = ''
        void json(endpoint() + '/state', { headers: auth(), redirect: false }).then(r => {
          if (socket === current) accept({ ...r, type: 'reconnected' })
        }).catch(e => {
          if (socket !== current) return
          error(e)
          // Room closed / token dead: stop instead of reconnecting forever.
          if (!closed && /^HTTP (401|404|410)$/.test(String(e?.message || e))) {
            opts.onEvent({ type: 'disconnected' })
            close()
          }
        })
      }, delay * 1000)
      delay = Math.min(8, delay * 2)
    }
  }
  const leave = () => postJSON(endpoint() + '/leave', {}, auth()).catch(() => { })
  function close() {
    if (closed) return
    closed = true
    pending.clear()
    outbox.length = 0
    if (player.room === hooks) player.room = undefined
    clearTimeout(retry)
    clearInterval(beat)
    socket?.close()
    if (token) void leave()
  }
  async function enter() {
    const credentials = { userUuid, nickname }
    const initialSnapshot = room ? undefined : snapshot(true)
    if (!room && !initialSnapshot) throw Error('请先播放可分享的在线歌曲')
    const r = room ? await postJSON(endpoint() + '/join', {
      ...credentials, joinSecret: invite?.get('secret') || undefined,
      memberSecret: loadJSON<string | undefined>('ltw.member.' + endpoint(), undefined)
    }) :
      await postJSON(root, {
        ...credentials, initialSnapshot: {
          ...initialSnapshot, settings: {
            allowMemberControl: true, autoPauseOnMemberChange: true, shareAudioLinks: true
          }
        }
      })
    if (!r.ok || !r.token || !r.roomId || r.roomId !== r.state?.roomId || room && room !== r.roomId) throw Error(r.error || '房间响应无效')
    room = r.roomId
    token = r.token
    if (closed) { await leave(); return }
    if (r.memberSecret) saveJSON('ltw.member.' + endpoint(), r.memberSecret)
    wsUrl = r.wsUrl
    host = r.role?.toLowerCase() === 'controller' || r.state.controllerUserUuid === userUuid
    if (player.room) throw Error('请先退出当前房间')
    player.room = hooks
    accept({ type: 'state', state: r.state, roomId: room, role: r.role, joinSecret: r.joinSecret })
    connect()
  }
  void enter().catch(e => {
    error(e)
    if (!closed) opts.onEvent({ type: 'disconnected' })
    close()
  })
  return { send, close }
}
