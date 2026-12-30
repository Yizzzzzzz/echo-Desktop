import { reactive, ref, watch } from 'vue'
import type { Account, Platform, Playlist, Quality, Script, Song } from './types'
import { dateKey } from './utils'

export const notice = ref('')
let timer: ReturnType<typeof setTimeout>
export function toast(text: string) {
  clearTimeout(timer)
  notice.value = text
  timer = setTimeout(() => { notice.value = '' }, 3900)
}

interface Library {
  playlists: Playlist[]
  likes: Song[]
  recent: Song[]
  queue: Song[]
  currentId: string
  accounts: Partial<Record<Platform, Account>>
  scripts: Script[]
  progress: Record<string, number>
  stats: {
    plays: number
    seconds: number
    daily: Record<string, number>
    tracks: Record<string, { song: Song; count: number }>
  }
  settings: {
    quality: Quality
    server: string
    collapsed: boolean
    volume: number
    mode: '顺序' | '随机' | '单曲'
  }
}

const initial: Library = {
  playlists: [], likes: [], recent: [], queue: [], currentId: '',
  accounts: {}, scripts: [], progress: {},
  stats: { plays: 0, seconds: 0, daily: {}, tracks: {} },
  settings: {
    quality: '320k', server: 'https://neriplayer-ltw.b2691809956.workers.dev',
    collapsed: false, volume: 0.75, mode: '顺序',
  },
}

export const store = reactive(initial)
if (typeof window !== 'undefined') {
  for (const key of Object.keys(initial) as (keyof Library)[]) {
    const name = 'echo.v1.' + key
    try {
      const saved = localStorage.getItem(name)
      if (saved) {
        const value = JSON.parse(saved)
        if (key === 'settings' || key === 'stats') Object.assign(store[key], value)
        else if (value != null && typeof value === typeof initial[key] && Array.isArray(value) === Array.isArray(initial[key])) {
          Object.assign(store, { [key]: value })
        }
      }
    } catch { toast('部分本地数据读取失败') }
    watch(() => store[key], value => {
      try { localStorage.setItem(name, JSON.stringify(value)) }
      catch { toast('本地保存失败，请检查剩余空间或清理音源') }
    }, { deep: true })
  }
}

export function liked(song: Song) {
  return store.likes.some(item => item.id === song.id)
}
export function toggleLike(song: Song) {
  if (liked(song)) store.likes = store.likes.filter(item => item.id !== song.id)
  else store.likes.unshift(song)
}
export function recordPlay(song: Song) {
  store.recent = [song, ...store.recent.filter(item => item.id !== song.id)].slice(0, 100)
  const { stats } = store
  stats.plays++
  const day = dateKey()
  stats.daily[day] = (stats.daily[day] || 0) + 1
  const entry = stats.tracks[song.id] ??= { song, count: 0 }
  entry.count++
}
