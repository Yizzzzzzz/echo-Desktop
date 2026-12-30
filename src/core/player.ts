import { reactive } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import type { Track, ResolvedAudio } from './types'
import { native } from './http'
import { preview } from './race'
import { canProbe, resolveOnce, resetNegativeCache, type GdAttempt } from './resolve'
import { probeSources } from './sources'
import { addListeningSeconds, loadJSON, recordPlay, saveJSON } from './store'

export type Mode = 'sequence' | 'shuffle' | 'repeat-one'
interface PlayerState {
  current?: Track
  queue: Track[]
  index: number
  playing: boolean
  positionSec: number
  durationSec: number
  volume: number
  mode: Mode
  loading: boolean
  error?: string
}
export function resumable(position: number, duration: number) {
  return Number.isFinite(position) && position >= 5 && (!duration || (duration - position > 5 && position / duration < .98))
}
type Remote = { tracks: Track[], index: number, position: number, playing: boolean, mode: Mode, audio?: ResolvedAudio }
type Prepared = { id: string, audio: ResolvedAudio, media?: HTMLAudioElement }
export class EchoPlayer {
  readonly state = reactive<PlayerState>({
    queue: [], index: -1, playing: false, positionSec: 0, durationSec: 0, loading: false,
    volume: loadJSON('volume', .8), mode: loadJSON<Mode>('mode', 'sequence')
  })
  private audio?: HTMLAudioElement
  private controller = new AbortController()
  private nextController = new AbortController()
  private prepared?: Prepared
  private upcoming?: number
  private history: number[] = []
  private counted = false
  private since?: number
  private wanted = false
  private lastSaved = 0
  private probed = false
  private excluded = new Set<string>()
  private pendingPosition?: number
  private active?: ResolvedAudio
  private relay?: string
  private retries = 0
  private gdAttempt: GdAttempt = { used: false }
  room?: { publish: (type: string) => void, listener: () => boolean, allowed: () => boolean }
  get resolved() { return this.active }
  get wantsPlayback() { return this.wanted }
  constructor() {
    globalThis.addEventListener?.('pagehide', () => this.commit())
  }
  private account(running = false) {
    const now = performance.now()
    if (this.since != null) addListeningSeconds((now - this.since) / 1000)
    this.since = running ? now : undefined
  }
  private savePosition() {
    const { current, positionSec, durationSec } = this.state
    if (current?.platform === 'ximalaya' && !this.room) saveJSON('xm.resume.' + current.platformId, resumable(positionSec, durationSec) ? positionSec : 0)
    this.lastSaved = Date.now()
  }
  private commit() {
    this.account()
    this.savePosition()
  }
  private release() {
    this.account()
    const old = this.audio
    this.audio = undefined
    if (old) { old.pause(); old.removeAttribute('src'); old.load() }
    if (this.relay) void invoke('release_stream', { url: this.relay }).catch(() => { })
    this.relay = undefined
    this.active = undefined
    this.state.playing = false
  }
  private successor() {
    const { queue, index, mode, current } = this.state
    if (!queue.length) return
    if (mode !== 'shuffle') return (index + 1) % queue.length
    const ids = queue.flatMap((t, i) => t.id === current?.id ? [] : [i])
    return ids[Math.floor(Math.random() * ids.length)]
  }
  private clearPrefetch() {
    this.nextController.abort()
    this.nextController = new AbortController()
    this.prepared?.media?.removeAttribute('src')
    this.prepared?.media?.load()
    this.prepared = undefined
    this.upcoming = undefined
  }
  private prefetch() {
    this.clearPrefetch()
    const index = this.upcoming = this.successor()
    const t = index == null ? undefined : this.state.queue[index]
    if (!t || t.platform === 'ximalaya' || t.id === this.state.current?.id || this.room?.listener()) return
    const { signal } = this.nextController
    const timer = setTimeout(async () => {
      try {
        const audio = await resolveOnce(t, '320k', true, signal)
        if (signal.aborted) return
        const item: Prepared = { id: t.id, audio }
        if (!audio.headers && typeof Audio !== 'undefined') {
          item.media = new Audio()
          item.media.preload = 'auto'
          item.media.src = audio.url
        }
        this.prepared = item
      } catch { /* normal resolution runs when selected */ }
    }, 2000)
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  }
  private async start(queue: Track[], index: number, remote?: Remote) {
    this.commit()
    this.controller.abort()
    this.controller = new AbortController()
    this.release()
    const item = this.prepared?.id === queue[index]?.id ? this.prepared : undefined
    if (item) this.prepared = undefined
    this.clearPrefetch()
    const current = queue[index], s = this.state
    this.probed = false
    this.counted = false
    this.retries = 0
    this.gdAttempt = { used: false }
    this.excluded.clear()
    this.wanted = remote?.playing ?? !!current
    const saved = current?.platform === 'ximalaya' && !this.room ? loadJSON<number>('xm.resume.' + current.platformId, 0) : 0
    this.pendingPosition = remote?.position ?? (resumable(saved, current?.durationSec || 0) ? saved : 0)
    Object.assign(s, { current, queue, index, positionSec: this.pendingPosition, durationSec: current?.durationSec || 0, error: undefined, loading: !!current })
    if (!current) return
    if (!remote) this.room?.publish('SET_TRACK')
    await this.load(remote?.audio || item?.audio, remote ? undefined : item?.media)
  }
  private async load(candidate?: ResolvedAudio, preloaded?: HTMLAudioElement, fromRecover = false): Promise<void> {
    const { signal } = this.controller, s = this.state, t = s.current!
    s.loading = true
    let owned: HTMLAudioElement | undefined
    try {
      const source = candidate || await resolveOnce(t, '320k', false, signal, this.excluded, false, this.gdAttempt)
      if (signal.aborted) return
      let url = source.url
      if (native() && (t.platform === 'ximalaya' || Object.keys(source.headers || {}).length)) {
        url = await invoke<string>('open_stream', { url, headers: source.headers || {} })
        if (signal.aborted) { void invoke('release_stream', { url }); return }
        this.relay = url
      } else if (t.platform === 'ximalaya') throw Error('喜马拉雅无缓存播放需要桌面端')
      this.active = source
      const audio = owned = this.audio = preloaded || new Audio()
      const current = () => this.audio === audio && !signal.aborted
      const fail = () => { if (current()) void this.recover(source) }
      const metadata = () => {
        if (!current()) return
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          const n = audio.duration, expected = t.durationSec || 0
          if (t.platform === 'ximalaya' ? expected >= 120 && n < expected * .7 && expected - n > 30 : preview(expected, n)) return fail()
          s.durationSec = n
        }
        if (this.pendingPosition != null && audio.readyState >= 1) {
          audio.currentTime = Math.min(this.pendingPosition, s.durationSec || Infinity)
          this.pendingPosition = undefined
        }
      }
      audio.ondurationchange = metadata
      audio.onloadedmetadata = metadata
      audio.ontimeupdate = () => {
        if (!current() || this.pendingPosition != null) return
        s.positionSec = audio.currentTime
        if (Date.now() - this.lastSaved >= 5000) {
          if (this.since != null && performance.now() - this.since >= 1000) this.account(true)
          this.savePosition()
        }
      }
      audio.onplaying = () => {
        if (!current()) return
        s.loading = false
        s.playing = true
        if (!this.counted) { recordPlay(t, 0); this.counted = true }
        this.account(true)
        if (this.upcoming == null) this.prefetch()
      }
      audio.onwaiting = () => { if (current()) { this.account(); s.loading = true } }
      audio.onpause = () => { if (current()) { this.account(); s.playing = false } }
      audio.onended = () => {
        if (!current()) return
        this.account()
        this.savePosition()
        if (!this.room?.listener()) void this.next(true)
      }
      audio.onerror = fail
      audio.volume = s.volume
      if (!preloaded) audio.src = url
      else metadata()
      if (!current()) return
      if (this.wanted) await audio.play()
      if (current()) {
        s.loading = false
        if (!this.room?.listener()) this.room?.publish('LINK_READY')
      }
    } catch (e) {
      if (signal.aborted || owned && this.audio !== owned) return
      if (this.active && this.audio?.error) return this.recover(this.active)
      if (owned && !this.wanted) { s.loading = false; return }
      // A recover retry that fails to resolve still counts as a retry:
      // probe only after both retries are spent. P1-07.
      if (!this.active && fromRecover && this.retries < 2 && !['ximalaya', 'bilibili', 'youtube'].includes(t.platform)) {
        this.retries++
        return this.load(undefined, undefined, true)
      }
      if (!this.active && !this.probed && canProbe(t)) return this.reprobe()
      s.loading = false
      s.error = e instanceof Error ? e.message : String(e)
      this.wanted = false
    }
  }
  private async reprobe(): Promise<void> {
    this.probed = true
    const { signal } = this.controller
    try {
      await probeSources()
      resetNegativeCache()
      if (!signal.aborted) await this.load()
    } catch (e) {
      if (!signal.aborted) { this.state.error = String(e); this.state.loading = false }
    }
  }
  private async recover(source: ResolvedAudio): Promise<void> {
    if (this.active !== source) return
    this.pendingPosition = this.state.positionSec
    this.release()
    this.excluded.add(source.url)
    const [url, ...backups] = source.backups || []
    if (url) return this.load({ ...source, url, backups }, undefined, true)
    const t = this.state.current!
    // Order (P1-07): backups above, then rerun resolution excluding the
    // failed URL (at most 2 retries), and only when every candidate has
    // failed probe all sources once — never probe on first failure.
    if (this.retries < 2 && !['ximalaya', 'bilibili', 'youtube'].includes(t.platform)) {
      this.retries++
      return this.load(undefined, undefined, true)
    }
    if (!this.probed && canProbe(t)) return this.reprobe()
    this.state.loading = false
    this.wanted = false
    this.state.error = native() ? '音频加载失败或仅提供试听' : '网页预览受跨域或请求头限制，请使用桌面端'
  }
  async playTracks(tracks: Track[], startIndex = 0) {
    if (this.room && !this.room.allowed()) return
    this.history = []
    await this.start(tracks.slice(), tracks.length ? Math.max(0, Math.min(Math.trunc(startIndex) || 0, tracks.length - 1)) : -1)
  }
  async toggle() {
    if (!this.state.current || this.room && !this.room.allowed()) return
    if (this.state.error) return this.start(this.state.queue, this.state.index)
    this.wanted = !this.wanted
    if (!this.wanted) { this.audio?.pause(); this.state.loading = false; this.savePosition() }
    else if (this.audio) {
      const target = this.audio
      try { await target.play() } catch (e) {
        if (this.audio !== target || !this.wanted) return
        this.state.error = String(e)
        this.wanted = false
      }
      if (this.audio !== target) return
    }
    this.room?.publish(this.wanted ? 'PLAY' : 'PAUSE')
  }
  async next(auto = false) {
    if (this.room && !this.room.allowed()) return
    const { queue, index, mode } = this.state
    const next = auto && mode === 'repeat-one' ? index : this.upcoming ?? this.successor()
    if (next == null || next < 0) return
    if (mode === 'shuffle') {
      if (this.history.length >= 100) this.history.shift()
      this.history.push(index)
    }
    await this.start(queue, next)
  }
  async prev() {
    if (this.room && !this.room.allowed()) return
    const { queue, index, mode } = this.state
    if (queue.length) await this.start(queue, (mode === 'shuffle' ? this.history.pop() : undefined) ?? (index + queue.length - 1) % queue.length)
  }
  private position(sec: number) {
    if (!Number.isFinite(sec)) return
    const n = this.state.positionSec = Math.min(this.state.durationSec || Infinity, Math.max(0, sec))
    if (this.audio && this.audio.readyState >= 1) this.audio.currentTime = n
    else this.pendingPosition = n
    this.savePosition()
  }
  seek(sec: number) {
    if (this.room && !this.room.allowed()) return
    this.position(sec)
    this.room?.publish('SEEK')
  }
  setVolume(v: number) {
    if (!Number.isFinite(v)) return
    this.state.volume = Math.max(0, Math.min(1, v))
    if (this.audio) this.audio.volume = this.state.volume
    saveJSON('volume', this.state.volume)
  }
  setMode(m: Mode) {
    if (this.room && !this.room.allowed()) return
    this.state.mode = m
    saveJSON('mode', m)
    this.prefetch()
    this.room?.publish('PLAYBACK_MODE')
  }
  async applyRoom(r: Remote) {
    const s = this.state
    s.mode = r.mode
    if (!r.tracks.length || r.tracks[r.index]?.id !== s.current?.id || s.error || r.audio && !this.active) return this.start(r.tracks, r.index, r)
    s.queue = r.tracks
    s.index = r.index
    if (Math.abs(s.positionSec - r.position) > 1.5) this.position(r.position)
    this.wanted = r.playing
    if (!r.playing) this.audio?.pause()
    else if (this.audio?.paused) await this.audio.play()
  }
}
export const player = new EchoPlayer()
