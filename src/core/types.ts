export type PlatformId = 'kugou' | 'kuwo' | 'netease' | 'bilibili' | 'migu' | 'qq' | 'ximalaya' | 'youtube' | 'local'
export const PLATFORMS: { id: PlatformId, label: string }[] = [
  { id: 'kugou', label: '酷狗' }, { id: 'kuwo', label: '酷我' }, { id: 'netease', label: '网易云' },
  { id: 'bilibili', label: '哔哩哔哩' }, { id: 'migu', label: '咪咕' }, { id: 'qq', label: 'QQ音乐' },
  { id: 'ximalaya', label: '喜马拉雅' }, { id: 'youtube', label: 'YouTube' },
]
export type Fields = Record<string, string>
export interface Track {
  id: string
  platform: PlatformId
  platformId: string
  title: string
  artist: string
  album?: string
  cover?: string
  durationSec?: number
  raw?: Fields
}
export interface Playlist { id: string, name: string, tracks: Track[] }
export interface PlaylistResult { id: string, platform: PlatformId, title: string, cover?: string, trackCount?: number }
export interface AccountPlaylist extends PlaylistResult {
  kind: 'created' | 'favorite' | 'liked' | 'other'
}
export interface Probe { status: 'available' | 'unavailable' | 'timeout', elapsedMs: number, platforms: string[], message?: string }
export interface SourceScript { id: string, name: string, text: string, origin: string, enabled: boolean, autoDisabled?: boolean, probe?: Probe }
export interface AccountState { platform: PlatformId, cookie: string, nickname?: string, avatar?: string }
export interface LyricLine {
  timeSec: number
  text: string
  words?: { timeSec: number, text: string }[]
  translation?: string
  romanization?: string
}
export interface ResolvedAudio {
  url: string
  headers?: Fields
  sourceName: string
  extension?: string
  backups?: string[]
  kind?: 'direct' | 'import' | 'cross' | 'gd' | 'local' | 'lan'
}
export interface PollResult {
  status: 'waiting' | 'scanned' | 'success' | 'expired' | 'error'
  message?: string
  account?: AccountState
}
export type Login = { qrImage: string, poll: () => Promise<PollResult> }
