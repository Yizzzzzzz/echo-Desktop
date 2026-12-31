import type { AccountState, PlatformId, Track } from './types'

const memory = new Map<string, string>()
export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const json = memory.get(key) ?? globalThis.localStorage?.getItem('echo.' + key)
    return json == null ? fallback : JSON.parse(json)
  } catch { return fallback }
}
export function saveJSON(key: string, value: unknown) {
  const json = JSON.stringify(value)
  if (!globalThis.localStorage) memory.set(key, json)
  else localStorage.setItem('echo.' + key, json)
}
export function clearLegacyResumes() {
  const prefix = 'xm.resume.'
  for (const key of memory.keys()) if (key.startsWith(prefix)) memory.delete(key)
  const storage = globalThis.localStorage
  if (!storage) return
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i)
    if (key?.startsWith('echo.' + prefix)) storage.removeItem(key)
  }
}
export const getAccounts = () => loadJSON<Record<string, AccountState>>('accounts', {})
export function saveAccount(a: AccountState) {
  saveJSON('accounts', { ...getAccounts(), [a.platform]: a })
}
export function removeAccount(platform: PlatformId) {
  const accounts = getAccounts()
  delete accounts[platform]
  saveJSON('accounts', accounts)
}
export const cookie = (id: PlatformId) => getAccounts()[id]?.cookie || ''
// The default BV and its first page refer to the same audio. A bare CID
// without a known page may be a different part, so keep it distinct.
export function biliPartId(t: Track) {
  const raw = t.raw
  return raw?.subAudioId || ((raw?.p || raw?.page) === '1' ? undefined : raw?.cid)
}
export function trackIdentity(t: Track) {
  const part = t.platform === 'bilibili' && biliPartId(t)
  return t.platform + ':' + (t.platformId || t.id) + (part ? ':' + part : '')
}
interface Totals { plays: number, seconds: number }
type Buckets = Record<string, Totals>
export interface Stats {
  totalPlays: number, totalSeconds: number, byPlatform: Record<string, number>, recent: Track[]
  byTrack: Buckets, byDay: Buckets, byHour: Buckets
}
export function getStats(): Stats {
  // Old totals have no reliable attribution. Keep them without inventing history.
  return { totalPlays: 0, totalSeconds: 0, byPlatform: {}, recent: [], byTrack: {}, byDay: {}, byHour: {},
    ...loadJSON<Partial<Stats>>('stats', {}) }
}
export function clearRecent() {
  saveJSON('stats', { ...getStats(), recent: [] })
}
function add(buckets: Buckets, key: string, seconds: number, plays: number) {
  const bucket = buckets[key] ??= { plays: 0, seconds: 0 }
  bucket.seconds += seconds
  bucket.plays += plays
}
function calendar(stats: Stats, instant: number, seconds: number, plays: number) {
  const d = new Date(instant)
  const pad = (n: number) => String(n).padStart(2, '0')
  add(stats.byDay, [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-'), seconds, plays)
  add(stats.byHour, String(d.getHours()), seconds, plays)
}
export function recordSegment(track: Track, ms: number, endedAt: number, countedAt?: number, recent = false) {
  if (!Number.isFinite(ms) || ms < 0 || ms >= 86400000) return
  const stats = getStats(), id = trackIdentity(track)
  const plays = countedAt == null ? 0 : 1
  if (recent) stats.recent = [track, ...stats.recent.filter(t => trackIdentity(t) !== id)].slice(0, 100)
  if (ms || plays) {
    stats.totalSeconds += ms / 1000
    add(stats.byTrack, id, ms / 1000, plays)
    for (let start = endedAt - ms; start < endedAt;) {
      const d = new Date(start)
      const boundary = start + 3600000 - d.getMinutes() * 60000 - d.getSeconds() * 1000 - d.getMilliseconds()
      const end = Math.min(boundary, endedAt)
      calendar(stats, start, (end - start) / 1000, 0)
      start = end
    }
    if (countedAt != null) {
      stats.totalPlays++
      stats.byPlatform[track.platform] = (stats.byPlatform[track.platform] || 0) + 1
      calendar(stats, countedAt, 0, 1)
    }
  }
  saveJSON('stats', stats)
}
// Public compatibility API for callers reporting an already completed play.
export function recordPlay(track: Track, seconds: number) {
  const now = Date.now()
  recordSegment(track, seconds * 1000, now, now, true)
}
export function addListeningSeconds(seconds: number) {
  if (seconds <= 0 || seconds >= 86400 || !Number.isFinite(seconds)) return
  const stats = getStats()
  stats.totalSeconds += seconds
  saveJSON('stats', stats)
}
