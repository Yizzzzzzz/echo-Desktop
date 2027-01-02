import { reactive } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import type { Track, ResolvedAudio } from './types'
import { native } from './http'
import { preview } from './race'
import { canProbe, resolveFromSource, resolveOnce, resetNegativeCache, supportedQualitiesForTrack, type GdAttempt, type ManualSourceTarget, type QualityLevel } from './resolve'
import { probeSources } from './sources'
import { insertTrackNext, normalizePlaybackRate, reorderQueue, shuffleTracks } from './queue'
import { loadJSON, saveJSON, trackIdentity } from './store'
import { ListeningSession, type ListeningUpdate } from './listening'

export type Mode = 'sequence' | 'shuffle' | 'repeat-one'
interface PlayerState {
  current?: Track
  queue: Track[]
  index: number
  playing: boolean
  positionSec: number
  durationSec: number
  volume: number
  playbackRate: number
  quality: QualityLevel
  mode: Mode
  loading: boolean
  switchingAudio: boolean
  activeSource?: { name: string; extension?: string; kind?: ResolvedAudio['kind'] }
  error?: string
}
export function resumable(position: number, duration: number) {
  return Number.isFinite(position) && position >= 5 && (!duration || (duration - position > 5 && position / duration < .98))
}
type Remote = { tracks: Track[], index: number, position: number, playing: boolean, mode: Mode, audio?: ResolvedAudio }
type Prepared = { id: string, audio: ResolvedAudio, media?: HTMLAudioElement }
function sameTrack(a?: Track, b?: Track) {
  return !!a && !!b && a.id === b.id && trackIdentity(a) === trackIdentity(b)
}
// A whole-second slider can land just short of a fractional media duration.
function atEnd(position: number, duration: number) {
  return duration > 0 && position > 0 && duration - position <= 1
}
export class EchoPlayer {
  readonly state = reactive<PlayerState>({
    queue: [], index: -1, playing: false, positionSec: 0, durationSec: 0, loading: false, switchingAudio: false,
    volume: loadJSON('volume', .8),
    playbackRate: normalizePlaybackRate(loadJSON('playback.rate', 1)),
    quality: '320k',
    mode: loadJSON<Mode>('mode', 'sequence')
  })
  private audio?: HTMLAudioElement
  private controller = new AbortController()
  private nextController = new AbortController()
  private switchController?: AbortController
  private prepared?: Prepared
  private upcoming?: number
  private history: number[] = []
  private session?: ListeningSession
  private savedQueue?: Track[]
  private seekToEnd = false
  private restored = false
  private quality: QualityLevel = '320k'
  private volumeMultiplier = 1
  onListening?: (update: ListeningUpdate) => void
  onStorageError?: (error: unknown) => void
  onBeforeNaturalAdvance?: (hasPlayableAfterCurrent: boolean) => boolean
  isBlocked?: (track: Track) => boolean
  resume?: { read: (t: Track) => number, write: (t: Track, position: number, duration: number) => void }
  private applyRate(audio: HTMLAudioElement) {
    const rate = this.room ? 1 : this.state.playbackRate
    audio.defaultPlaybackRate = rate
    audio.playbackRate = rate
    const el = audio as HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }
    if ('preservesPitch' in el) el.preservesPitch = true
    if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = true
    if ('mozPreservesPitch' in el) el.mozPreservesPitch = true
  }
  private applyVolume(audio: HTMLAudioElement) {
    audio.volume = Math.max(0, Math.min(1, this.state.volume * this.volumeMultiplier))
  }
  setVolumeMultiplier(multiplier: number) {
    const clamped = Number.isFinite(multiplier) ? Math.max(0, Math.min(1, multiplier)) : 1
    this.volumeMultiplier = clamped
    if (this.audio) this.applyVolume(this.audio)
  }
  setPlaybackRate(rate: number) {
    const normalized = normalizePlaybackRate(rate)
    this.state.playbackRate = normalized
    if (this.audio) this.applyRate(this.audio)
    this.persist(() => saveJSON('playback.rate', normalized))
    return normalized
  }
  setQuality(value: string) {
    const normalized: QualityLevel = value === '128k' || value === 'flac' ? value : '320k'
    if (normalized === this.quality && this.state.quality === normalized) return
    this.quality = normalized
    this.state.quality = normalized
    this.clearPrefetch()
    if (this.state.playing) this.prefetch()
  }
  sourcesChanged() {
    resetNegativeCache()
    this.clearPrefetch()
    if (this.state.playing) this.prefetch()
  }
  restoreQueue() {
    if (this.state.current || this.room) return
    const queue = loadJSON<Track[]>('playback.queue', [])
    const cursor = loadJSON<{ id: string, index: number, seconds: number } | null>('playback.cursor', null)
    if (!cursor || !Array.isArray(queue) || !queue.every(t => t && typeof t.id === 'string' && t.platform && t.platformId)) return
    const current = queue[cursor.index]
    if (!current || trackIdentity(current) !== cursor.id) return
    const durationSec = current.durationSec || 0
    const seconds = current.platform === 'ximalaya' ? this.resume?.read(current) ?? 0 : cursor.seconds
    const positionSec = Number.isFinite(seconds) && seconds > 0 && (!durationSec || seconds < durationSec) ? seconds : 0
    Object.assign(this.state, { queue, index: cursor.index, current, positionSec, durationSec })
    this.savedQueue = this.state.queue
    this.restored = true
  }
  private saveQueue() {
    this.savedQueue = undefined
    if (this.room) return
    this.persist(() => {
      saveJSON('playback.queue', this.state.queue)
      this.savedQueue = this.state.queue
    })
    this.saveCursor()
  }
  private saveCursor() {
    const { current, positionSec, index } = this.state
    // A failed queue write must not replace the previous queue's cursor.
    if (this.room || this.savedQueue !== this.state.queue) return
    this.persist(() => saveJSON('playback.cursor', current ? {
      id: trackIdentity(current), index, seconds: current.platform === 'ximalaya' ? 0 : positionSec,
    } : null))
  }
  queueChanged() {
    this.saveQueue()
    this.history = []
    this.clearPrefetch()
    if (this.state.playing) this.prefetch()
    this.room?.publish('SET_QUEUE')
  }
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
  private persist(action: () => void) {
    try { action() } catch (e) {
      if (this.onStorageError) this.onStorageError(e)
      else console.error('保存播放记录失败', e)
    }
  }
  private account(ended = false) {
    this.persist(() => this.session?.flush(ended))
  }
  private savePosition(saveCursor = true) {
    if (saveCursor) this.saveCursor()
    if (this.restored) return
    const { current, positionSec, durationSec } = this.state
    if (current?.platform === 'ximalaya' && !this.room) this.persist(() => {
      const pos = resumable(positionSec, durationSec) ? positionSec : 0
      if (this.resume) this.resume.write(current, pos, durationSec)
      else saveJSON('xm.resume.' + current.platformId, pos)
    })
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
    this.state.activeSource = undefined
    this.state.playing = false
  }
  private isSkipped(track: Track | undefined) {
    return Boolean(track && this.isBlocked?.(track))
  }
  hasPlayableAfterCurrent() {
    const { queue, index } = this.state
    for (let i = index + 1; i < queue.length; i++) {
      if (!this.isSkipped(queue[i])) return true
    }
    return false
  }
  private successor() {
    const { queue, index, mode, current } = this.state
    if (!queue.length) return
    if (mode !== 'shuffle') {
      for (let step = 1; step <= queue.length; step++) {
        const candidate = (index + step) % queue.length
        if (!this.isSkipped(queue[candidate])) return candidate
      }
      return undefined
    }
    const ids = queue.flatMap((t, i) => sameTrack(t, current) || this.isSkipped(t) ? [] : [i])
    if (ids.length) return ids[Math.floor(Math.random() * ids.length)]
    if (current && !this.isSkipped(current)) return index
    return undefined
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
    if (!t || t.platform === 'ximalaya' || sameTrack(t, this.state.current) || this.room?.listener()) return
    const { signal } = this.nextController
    const timer = setTimeout(async () => {
      try {
        const audio = await resolveOnce(t, this.quality, true, signal)
        if (signal.aborted) return
        const item: Prepared = { id: trackIdentity(t), audio }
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
  private async start(queue: Track[], index: number, remote?: Remote, restoreAt?: number) {
    this.switchController?.abort()
    this.switchController = undefined
    this.state.switchingAudio = false
    this.savePosition(false)
    this.restored = false
    this.seekToEnd = false
    this.controller.abort()
    this.controller = new AbortController()
    this.release()
    const item = queue[index] && this.prepared?.id === trackIdentity(queue[index]) ? this.prepared : undefined
    if (item) this.prepared = undefined
    this.clearPrefetch()
    const current = queue[index], s = this.state
    this.probed = false
    this.session = current ? new ListeningSession(current, change => this.onListening?.(change)) : undefined
    this.retries = 0
    this.gdAttempt = { used: false }
    this.excluded.clear()
    this.wanted = !!current && (remote?.playing ?? true)
    const saved = current?.platform === 'ximalaya' && !this.room ? this.resume?.read(current) ?? loadJSON<number>('xm.resume.' + current.platformId, 0) : 0
    this.pendingPosition = remote?.position ?? restoreAt ?? (resumable(saved, current?.durationSec || 0) ? saved : 0)
    Object.assign(s, { current, queue, index, positionSec: this.pendingPosition, durationSec: current?.durationSec || 0, error: undefined, loading: !!current })
    if (!remote) {
      if (s.queue === this.savedQueue) this.saveCursor()
      else this.saveQueue()
    }
    if (!current) {
      if (!remote) this.room?.publish('SET_QUEUE')
      return
    }
    if (!remote) this.room?.publish('SET_TRACK')
    await this.load(remote?.audio || item?.audio, remote ? undefined : item?.media)
  }
  private async load(candidate?: ResolvedAudio, preloaded?: HTMLAudioElement, fromRecover = false): Promise<void> {
    const { signal } = this.controller, s = this.state, t = s.current!
    s.loading = true
    let owned: HTMLAudioElement | undefined
    try {
      const source = candidate || await resolveOnce(t, this.quality, false, signal, this.excluded, false, this.gdAttempt)
      if (signal.aborted) return
      let url = source.url
      if (source.kind === 'local' || source.kind === 'lan') this.relay = url
      else if (native() && (t.platform === 'ximalaya' || Object.keys(source.headers || {}).length)) {
        url = await invoke<string>('open_stream', { url, headers: source.headers || {} })
        if (signal.aborted) { void invoke('release_stream', { url }); return }
        this.relay = url
      } else if (t.platform === 'ximalaya') throw Error('喜马拉雅无缓存播放需要桌面端')
      this.active = source
      this.state.activeSource = { name: source.sourceName, extension: source.extension, kind: source.kind }
      const audio = owned = this.audio = preloaded || new Audio()
      const current = () => this.audio === audio && !signal.aborted
      const fail = () => { if (current()) void this.recover(source) }
      const metadata = () => {
        if (!current()) return
        this.applyRate(audio)
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          const n = audio.duration, expected = t.durationSec || 0
          if (source.kind !== 'local' && (t.platform === 'ximalaya' ? expected >= 120 && n < expected * .7 && expected - n > 30 : preview(expected, n))) return fail()
          s.durationSec = n
        }
        if (this.pendingPosition != null && audio.readyState >= 1) {
          const target = Math.min(this.pendingPosition, s.durationSec || Infinity)
          if (audio.currentTime !== target) {
            this.seekToEnd = atEnd(target, s.durationSec)
            audio.currentTime = target
          }
          this.pendingPosition = undefined
        }
      }
      audio.ondurationchange = metadata
      audio.onloadedmetadata = metadata
      let waiting = false
      const audible = () => !audio.muted && audio.volume > 0
      const syncClock = () => {
        if (!current()) return
        if (s.playing && this.wanted && !waiting && !audio.paused && !audio.seeking && audible()) {
          this.persist(() => this.session?.playing())
        } else this.account()
      }
      audio.onvolumechange = syncClock
      audio.onseeking = () => {
        if (!current()) return
        this.seekToEnd = atEnd(audio.currentTime, audio.duration || s.durationSec)
        this.account()
      }
      audio.onseeked = () => {
        if (audio.readyState >= 3) syncClock()
      }
      audio.ontimeupdate = () => {
        if (!current()) return
        this.persist(() => this.session?.progress())
        if (this.pendingPosition != null) return
        s.positionSec = audio.currentTime
        if (Date.now() - this.lastSaved >= 5000) this.savePosition()
      }
      audio.onplaying = () => {
        if (!current() || !this.wanted || audio.paused) return
        this.applyRate(audio)
        waiting = false
        s.loading = false
        s.playing = true
        syncClock()
        if (this.upcoming == null) this.prefetch()
      }
      audio.onwaiting = () => { if (current()) { this.account(); waiting = true; s.loading = true } }
      audio.onpause = () => { if (current()) { this.account(); s.playing = false; s.loading = false } }
      audio.onended = () => {
        if (!current()) return
        this.account(!this.seekToEnd && this.wanted && audible())
        s.playing = false
        s.loading = false
        this.wanted = false
        this.session = new ListeningSession(t, change => this.onListening?.(change))
        if (s.durationSec) s.positionSec = s.durationSec
        if (this.onBeforeNaturalAdvance?.(this.hasPlayableAfterCurrent())) return
        if (source.kind === 'local') {
          if (s.mode === 'repeat-one') { this.position(0); void this.toggle() }
          else if (s.queue.length > 1 && !this.room?.listener()) void this.next(true)
        } else if (!this.room?.listener()) void this.next(true)
      }
      audio.onerror = fail
      this.applyVolume(audio)
      this.applyRate(audio)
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
    if (source.kind === 'local' || source.kind === 'lan') {
      this.wanted = this.state.loading = false
      this.state.error = source.kind === 'local' ? '下载文件不可读或格式不支持' : '局域网音频加载失败'
      return
    }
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
  async playDownloaded(track: Track, path: string) {
    if (!native()) throw Error('本地播放需要桌面端')
    if (this.room || track.platform === 'ximalaya') throw Error('当前不支持播放此下载文件')
    const owner = this.controller
    const url = await invoke<string>('open_download', { path })
    if (!url) throw Error('未获得下载文件地址')
    if (owner !== this.controller || this.room) {
      await invoke('release_stream', { url })
      throw Error('播放任务已切换')
    }
    await this.start([track], 0, { tracks: [track], index: 0, playing: true, position: 0, mode: this.state.mode,
      audio: { url, kind: 'local', sourceName: '本地下载' } })
    if (this.state.error) throw Error(this.state.error)
  }
  async playTracks(tracks: Track[], startIndex = 0) {
    if (this.room && !this.room.allowed()) return
    this.history = []
    const queue = tracks === this.state.queue ? tracks : tracks.slice()
    await this.start(queue, tracks.length ? Math.max(0, Math.min(Math.trunc(startIndex) || 0, tracks.length - 1)) : -1)
  }
  async playShuffled(tracks: Track[]): Promise<boolean> {
    if (this.room && !this.room.allowed()) return false
    const playable = this.isBlocked ? tracks.filter(t => !this.isBlocked!(t)) : tracks.slice()
    if (!playable.length) return false
    const shuffled = shuffleTracks(playable)
    this.state.mode = 'shuffle'
    this.persist(() => saveJSON('mode', 'shuffle'))
    await this.playTracks(shuffled, 0)
    this.room?.publish('PLAYBACK_MODE')
    return true
  }
  insertNext(track: Track): 'start' | 'inserted' | 'moved' | 'already-current' | 'forbidden' {
    if (this.room && !this.room.allowed()) return 'forbidden'
    const res = insertTrackNext(this.state.queue, this.state.index, track)
    if (res.status === 'start') {
      void this.playTracks(res.queue, 0)
      return 'start'
    }
    if (res.status === 'already-current') return 'already-current'
    this.state.queue = res.queue
    this.state.index = res.index
    this.queueChanged()
    return res.status
  }
  moveQueueItem(fromIndex: number, toIndex: number): boolean {
    if (this.room && !this.room.allowed()) return false
    const res = reorderQueue(this.state.queue, this.state.index, fromIndex, toIndex)
    if (!res.changed) return false
    this.state.queue = res.queue
    this.state.index = res.index
    this.queueChanged()
    return true
  }
  pause() {
    if (!this.state.current || (this.room && !this.room.allowed())) return
    if (!this.wanted && !this.state.playing) return
    this.wanted = false
    this.account()
    this.audio?.pause()
    this.state.loading = false
    this.savePosition()
    this.room?.publish('PAUSE')
  }
  async play() {
    if (!this.state.current || (this.room && !this.room.allowed())) return
    if (this.wanted && this.state.playing) return
    await this.toggle()
  }
  private async swapActiveAudio(source: ResolvedAudio, expectedTrack: Track, signal: AbortSignal): Promise<ResolvedAudio> {
    signal.throwIfAborted()
    const resumePos = this.audio && Number.isFinite(this.audio.currentTime)
      ? this.audio.currentTime
      : this.state.positionSec
    const wasPlaying = this.wanted || this.state.playing
    const previousSource = this.active
    const oldRelay = this.relay
    const oldAudio = this.audio

    // Detach old audio after resolving the new candidate cleanly
    this.pendingPosition = resumePos
    this.wanted = wasPlaying
    this.controller.abort()
    this.controller = new AbortController()
    this.audio = undefined
    this.relay = undefined
    this.active = undefined
    this.state.error = undefined
    if (oldAudio) {
      oldAudio.pause()
      oldAudio.removeAttribute('src')
      oldAudio.load()
    }
    if (oldRelay && oldRelay !== source.url) {
      void invoke('release_stream', { url: oldRelay }).catch(() => {})
    }
    await this.load(source)
    if (this.state.error) {
      const errMsg = this.state.error
      this.state.error = undefined
      // Attempt to restore previous audio if available
      if (previousSource && sameTrack(this.state.current, expectedTrack)) {
        this.pendingPosition = resumePos
        this.wanted = wasPlaying
        await this.load(previousSource).catch(() => {})
      }
      throw Error(errMsg)
    }
    return source
  }
  async switchSource(target: ManualSourceTarget): Promise<ResolvedAudio> {
    const track = this.state.current
    if (!track) throw Error('当前没有正在播放的歌曲')
    if (this.room?.listener()) throw Error('一起听听众无法手动切换音源')
    this.switchController?.abort()
    const localController = new AbortController()
    this.switchController = localController
    this.state.switchingAudio = true
    try {
      const resolved = await resolveFromSource(track, target, this.quality, localController.signal)
      localController.signal.throwIfAborted()
      if (!sameTrack(this.state.current, track)) throw Error('当前曲目已切换')
      return await this.swapActiveAudio(resolved, track, localController.signal)
    } finally {
      if (this.switchController === localController) {
        this.switchController = undefined
        this.state.switchingAudio = false
      }
    }
  }
  async switchQuality(nextQuality: QualityLevel): Promise<ResolvedAudio> {
    const track = this.state.current
    if (!track) throw Error('当前没有正在播放的歌曲')
    if (this.room?.listener()) throw Error('一起听听众无法切换音质')
    const supported = supportedQualitiesForTrack(track)
    if (!supported.includes(nextQuality)) {
      throw Error('当前平台或曲目不支持切换此音质')
    }
    const prevQuality = this.quality
    this.switchController?.abort()
    const localController = new AbortController()
    this.switchController = localController
    this.state.switchingAudio = true
    try {
      const resolved = await resolveOnce(track, nextQuality, false, localController.signal)
      localController.signal.throwIfAborted()
      if (!sameTrack(this.state.current, track)) throw Error('当前曲目已切换')
      if (nextQuality === 'flac' && resolved.extension && !/flac|wav|ape|alac/i.test(resolved.extension)) {
        throw Error(`当前音源最高仅返回 ${resolved.extension.toUpperCase()}，暂不支持无损 FLAC`)
      }
      this.quality = nextQuality
      this.state.quality = nextQuality
      await this.swapActiveAudio(resolved, track, localController.signal)
      this.clearPrefetch()
      if (this.state.playing) this.prefetch()
      return resolved
    } catch (err) {
      this.quality = prevQuality
      this.state.quality = prevQuality
      throw err
    } finally {
      if (this.switchController === localController) {
        this.switchController = undefined
        this.state.switchingAudio = false
      }
    }
  }
  async toggle() {
    if (!this.state.current || this.room && !this.room.allowed()) return
    if (this.restored) {
      const { queue, index, current, positionSec } = this.state
      return this.start(queue, index, undefined, current.platform === 'ximalaya' ? undefined : positionSec)
    }
    if (this.state.error) return this.start(this.state.queue, this.state.index)
    this.wanted = !this.wanted
    if (!this.wanted) { this.account(); this.audio?.pause(); this.state.loading = false; this.savePosition() }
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
    const next = auto && mode === 'repeat-one' && !this.isSkipped(queue[index])
      ? index
      : (this.upcoming != null && !this.isSkipped(queue[this.upcoming]) ? this.upcoming : this.successor())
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
    if (!queue.length) return
    if (mode === 'shuffle') {
      while (this.history.length) {
        const prevIdx = this.history.pop()!
        if (prevIdx >= 0 && prevIdx < queue.length && !this.isSkipped(queue[prevIdx])) {
          return this.start(queue, prevIdx)
        }
      }
    }
    for (let step = 1; step <= queue.length; step++) {
      const candidate = (index + queue.length - step) % queue.length
      if (!this.isSkipped(queue[candidate])) return this.start(queue, candidate)
    }
  }
  private position(sec: number) {
    if (!Number.isFinite(sec)) return
    const n = this.state.positionSec = Math.min(this.state.durationSec || Infinity, Math.max(0, sec))
    if (this.audio && this.audio.readyState >= 1) {
      this.pendingPosition = undefined
      if (this.audio.currentTime !== n) {
        this.account()
        this.seekToEnd = atEnd(n, this.audio.duration || this.state.durationSec)
        this.audio.currentTime = n
      }
    }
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
    if (!this.state.volume) this.account()
    if (this.audio) this.applyVolume(this.audio)
    this.persist(() => saveJSON('volume', this.state.volume))
  }
  setMode(m: Mode) {
    if (this.room && !this.room.allowed()) return
    this.state.mode = m
    this.persist(() => saveJSON('mode', m))
    this.prefetch()
    this.room?.publish('PLAYBACK_MODE')
  }
  async waitForRoomAudio(url: string, signal: AbortSignal) {
    const audio = this.audio
    if (!audio || this.active?.url !== url) throw Error('局域网媒体已更换')
    audio.preload = 'auto'
    const until = performance.now() + 20000
    while (audio.readyState < 3 || audio.seeking) {
      signal.throwIfAborted()
      if (this.audio !== audio || audio.error || performance.now() >= until) throw Error('局域网音频未就绪')
      await new Promise(resolve => setTimeout(resolve, 40))
    }
  }
  releaseRoomAudio() {
    if (this.active?.kind === 'lan') {
      this.controller.abort()
      this.release()
      this.wanted = false
      this.history = []
      this.session = undefined
      this.clearPrefetch()
      Object.assign(this.state, { current: undefined, queue: [], index: -1, loading: false,
        positionSec: 0, durationSec: 0, error: undefined })
    }
  }
  async applyRoom(r: Remote) {
    const s = this.state
    this.savedQueue = undefined
    s.mode = r.mode
    if (r.audio?.kind === 'lan' && this.active?.url !== r.audio.url) return this.start(r.tracks, r.index, r)
    if (this.restored || !sameTrack(r.tracks[r.index], s.current) || s.error || r.audio && !this.active) return this.start(r.tracks, r.index, r)
    if (s.index !== r.index || s.queue.length !== r.tracks.length || s.queue.some((t, i) => !sameTrack(t, r.tracks[i]))) {
      this.history = []
      this.clearPrefetch()
    }
    s.queue = r.tracks
    s.index = r.index
    if (Math.abs(s.positionSec - r.position) > 1.5) this.position(r.position)
    this.wanted = r.playing
    if (!r.playing) { this.account(); this.audio?.pause() }
    else if (this.audio?.paused) await this.audio.play()
  }
}
export const player = new EchoPlayer()

export const playDownloaded = (track: Track, path: string) => player.playDownloaded(track, path)
