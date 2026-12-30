export const platforms = {
  kugou: '酷狗', kuwo: '酷我', netease: '网易云', bilibili: '哔哩哔哩',
  migu: '咪咕', qq: 'QQ音乐', ximalaya: '喜马拉雅', youtube: 'YouTube',
} as const
export type Platform = keyof typeof platforms
export const platformList = Object.keys(platforms) as Platform[]
export const qrPlatforms = ['qq', 'kugou', 'netease', 'bilibili', 'ximalaya'] as const
export type QrPlatform = typeof qrPlatforms[number]
export type Quality = '128k' | '320k' | 'flac'
export type Fields = Record<string, string>
export interface Song {
  id: string
  platform: Platform
  platformId: string
  title: string
  artist: string
  album?: string
  cover?: string
  durationSec?: number
  raw?: Fields
}
export interface Resolved {
  url: string
  headers?: Fields
  sourceName: string
  extension?: string
}
export interface Script {
  id: string
  name: string
  text: string
  origin: 'default' | 'user'
  enabled: boolean
  probe?: { ok: boolean; message: string; time: number }
}
export interface Playlist { id: string; name: string; songs: Song[] }
export interface Account { cookie: string; nickname?: string }
