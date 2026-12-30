import type { Track, ResolvedAudio } from './types'

// A candidate eliminated only because it is a preview/trial clip. Distinct
// from ordinary failure: it must not enter the cross-platform negative
// cache, and the race may rerun excluding it (iOS PlaybackAttemptLedger).
export class PreviewOnlyError extends Error {
  constructor(message = '音频仅提供试听', readonly url?: string) { super(message); this.name = 'PreviewOnlyError' }
}
export const maxPreviewRetryRounds = 2
export function preview(expected = 0, actual = 0) {
  return expected >= 60 && actual > 0 && actual < expected * .6
}
export function prompt(url: string) {
  return /(?:\/|[?&])(?:vip[_-]?(?:prompt|tip|notice)|member[_-]?prompt|(?:is_try|is_trial|preview)=1)(?:[./?&#]|$)/i.test(url)
}
const normalized = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const base = (s: string) => normalized(s.replace(/(?:\s*(?:[(（【\[]|[-–—])\s*(?:live(?: ?版|\s+(?:at|in|from)\s+.+)?|现场版?|.*演唱会(?:现场)?版?|录音室版|studio version|《[^》]+》(?:第.+期)?|.+第[零一二三四五六七八九十0-9]+期)\s*[)）】\]]?\s*)+$/i, ''))
const artists = (s: string) => new Set(s.toLowerCase().split(/[/、,，&;；]/).map(x => normalized(x.replace(/ (feat|ft\.).*/, ''))).filter(Boolean))
const subset = (a: Set<string>, b: Set<string>) => [...a].every(x => b.has(x))
export function ranked(t: Track, candidates: Track[]) {
  const title = normalized(t.title), singers = artists(t.artist)
  if (!title || !singers.size) return []
  return candidates.flatMap(track => {
    const exact = normalized(track.title) === title, other = artists(track.artist)
    if (!exact && base(t.title) !== base(track.title)) return []
    if (!other.size || !subset(singers, other) && !subset(other, singers)) return []
    let difference = Infinity
    if (t.durationSec && track.durationSec) {
      difference = Math.abs(Math.floor(t.durationSec) - Math.floor(track.durationSec))
      if (difference > 30) return []
    }
    const score = (exact ? 2 : 0) + (singers.size === other.size ? 1 : 0)
    return [{ track, difference, score, exact: score === 3 }]
  }).sort((a, b) => b.score - a.score || a.difference - b.difference).slice(0, 3)
}
const fold = (s: string) => s.normalize('NFKC').toLowerCase()
const gdKey = (s: string) => fold(s).replace(/[\s\p{Z}\p{P}]+/gu, '')
const gdArtists = (s: string) => fold(s).split(/[/、,&;]/).map(gdKey).filter(Boolean)
const markers = (s: string) => fold(s).match(/(?<![a-z])(?:live|cover|remix|mix|dj|instrumental|karaoke|demo|acoustic)(?![a-z])|伴奏|翻唱|现场|現場|翻自|原唱|改编|改編|纯音乐|加速|降调|升调/g) || []
export function gdMatches(t: Track, name: string, singers: string[]) {
  if (!gdKey(t.title) || gdKey(t.title) !== gdKey(name)) return false
  const expected = gdArtists(t.artist).sort()
  if (!expected.length || JSON.stringify(expected) !== JSON.stringify(singers.flatMap(gdArtists).sort())) return false
  const allowed = new Set(markers(t.title))
  if (markers(name).some(m => !allowed.has(m))) return false
  markers(t.artist).forEach(m => allowed.add(m))
  return singers.every(s => markers(s).every(m => allowed.has(m)))
}
export class GdLimit {
  private times: number[] = []
  acquire(now: number) {
    this.times = this.times.filter(t => now - t < 60000)
    if (this.times.length >= 10 || this.times.filter(t => now - t < 10000).length >= 5) return false
    this.times.push(now)
    return true
  }
}
export type Priority = 0 | 1 | 2 // direct, exact, alternate
type Winner = { priority: Priority, audio: ResolvedAudio }
export type Lane = { best: Priority, run: (signal: AbortSignal) => Promise<Winner> }
export function race(lanes: Lane[], gd?: (signal: AbortSignal) => Promise<ResolvedAudio>, signal?: AbortSignal): Promise<ResolvedAudio> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const pending = new Set(lanes), main = new AbortController(), fallback = new AbortController()
    const timers: ReturnType<typeof setTimeout>[] = []
    let winner: Winner | undefined, expired = 2, started = false, failed = !gd, finished = false
    const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms))
    const abort = () => finish()
    function finish(audio?: ResolvedAudio) {
      if (finished) return
      finished = true
      timers.forEach(clearTimeout)
      signal?.removeEventListener('abort', abort)
      main.abort()
      fallback.abort()
      if (audio) resolve(audio)
      else reject(Error(signal?.aborted ? '已取消' : '没有可用的完整音频'))
    }
    function startGD() {
      if (finished || started || !gd || winner) return
      started = true
      const fail = () => { failed = true; fallback.abort(); check() }
      later(fail, 8000)
      gd(fallback.signal).then(audio => { if (!winner && !failed) finish(audio) }, fail)
    }
    function check() {
      if (finished) return
      if (winner) {
        const best = Math.min(expired, winner.priority)
        if (![...pending].some(l => l.best < best)) finish(winner.audio)
      } else if (!pending.size) {
        if (failed) finish()
        else startGD()
      }
    }
    signal?.addEventListener('abort', abort, { once: true })
    later(abort, 25000)
    later(startGD, 3000)
    for (const lane of lanes) {
      lane.run(main.signal).then(value => {
        if (finished) return
        if (!winner) {
          fallback.abort()
          later(() => { expired = 1; check() }, 400)
          later(() => { expired = 0; check() }, 650)
        }
        if (!winner || value.priority < winner.priority) winner = value
      }, () => { }).finally(() => { pending.delete(lane); check() })
    }
    check()
  })
}
