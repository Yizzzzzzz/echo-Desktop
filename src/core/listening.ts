import type { Track } from './types'
import { recordSegment } from './store'

export interface ListeningUpdate {
  track: Track
  recent: boolean
  countedAt?: number
  listenedMs: number
  firstCount: boolean
}

// One instance per playback cycle, shared across retries and changes of URL.
// Only the monotonic clock contributes duration. Media position is never a delta.
export class ListeningSession {
  private since?: number
  private total = 0
  private countedAt?: number
  private started = false
  private track: Track
  private notify: (change: ListeningUpdate) => void

  constructor(track: Track, notify: (change: ListeningUpdate) => void) {
    this.track = track
    this.notify = notify
  }
  playing() {
    if (this.since != null) return
    this.since = performance.now()
    if (!this.started) {
      this.started = true
      this.write(0, true, false)
    }
  }
  progress() {
    if (this.since == null) return
    const elapsed = performance.now() - this.since
    if (elapsed >= 15000 || (this.countedAt == null && this.total + elapsed >= 30000)) this.flush(false, true)
  }
  flush(naturalEnd = false, keepPlaying = false) {
    const now = performance.now()
    const elapsed = this.since == null ? 0 : Math.max(0, now - this.since)
    this.since = keepPlaying ? now : undefined
    const ms = elapsed < 86400000 ? elapsed : 0
    this.total += ms
    const firstCount = this.countedAt == null && this.total > 0 && (naturalEnd || this.total >= 30000)
    if (ms || firstCount) this.write(ms, false, firstCount)
  }
  private write(ms: number, recent: boolean, firstCount: boolean) {
    const now = Date.now()
    if (firstCount) this.countedAt = Math.round(now - Math.max(0, this.total - 30000))
    recordSegment(this.track, ms, now, firstCount ? this.countedAt : undefined, recent)
    this.notify({ track: this.track, recent, countedAt: this.countedAt, listenedMs: this.total, firstCount })
  }
}
