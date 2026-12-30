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
export interface Stats { totalPlays: number, totalSeconds: number, byPlatform: Record<string, number>, recent: Track[] }
export const getStats = () => loadJSON<Stats>('stats', { totalPlays: 0, totalSeconds: 0, byPlatform: {}, recent: [] })
export function recordPlay(track: Track, seconds: number) {
  if (!(seconds >= 0 && Number.isFinite(seconds))) return
  const stats = getStats()
  stats.totalPlays++
  stats.totalSeconds += seconds
  stats.byPlatform[track.platform] = (stats.byPlatform[track.platform] || 0) + 1
  stats.recent = [track, ...stats.recent.filter(t => t.id !== track.id)].slice(0, 100)
  saveJSON('stats', stats)
}
export function addListeningSeconds(seconds: number) {
  if (seconds < 1 || seconds >= 86400 || !Number.isFinite(seconds)) return
  const stats = getStats()
  stats.totalSeconds += seconds
  saveJSON('stats', stats)
}
