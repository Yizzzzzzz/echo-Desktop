import { invoke } from '@tauri-apps/api/core'
import { native } from './http'
import type { Track } from './types'

export type ShortcutAction = 'toggle' | 'prev' | 'next'

export interface ShortcutBindingInfo {
  action: ShortcutAction
  label: string
  accelerator: string
}

export const GLOBAL_SHORTCUT_BINDINGS: ShortcutBindingInfo[] = [
  { action: 'toggle', label: '播放 / 暂停', accelerator: 'Ctrl+Alt+Space' },
  { action: 'prev', label: '上一首', accelerator: 'Ctrl+Alt+Left' },
  { action: 'next', label: '下一首', accelerator: 'Ctrl+Alt+Right' },
]

export interface ShortcutSyncResult {
  registered: string[]
  warnings: string[]
}

export async function syncNativeGlobalShortcuts(
  globalEnabled: boolean,
  mediaKeysEnabled: boolean,
): Promise<ShortcutSyncResult> {
  if (!native()) {
    return {
      registered: [],
      warnings: globalEnabled ? ['网页预览模式仅支持窗口聚焦时的快捷键'] : [],
    }
  }
  return invoke<ShortcutSyncResult>('set_global_shortcuts', {
    enabled: globalEnabled,
    mediaKeys: mediaKeysEnabled,
  })
}

export interface MediaSessionHandlers {
  onPlay: () => void
  onPause: () => void
  onPrev: () => void
  onNext: () => void
  onSeekTo?: (timeSec: number) => void
}

export function syncBrowserMediaSession(
  enabled: boolean,
  track: Track | undefined,
  state: { playing: boolean; positionSec: number; durationSec: number; playbackRate: number },
  handlers: MediaSessionHandlers,
): boolean {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const ms = nav && 'mediaSession' in nav ? nav.mediaSession : undefined
  if (!ms) return false

  const actions: MediaSessionAction[] = ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'stop']
  if (!enabled) {
    for (const action of actions) {
      try {
        ms.setActionHandler(action, null)
      } catch {
        // unsupported action on this engine
      }
    }
    ms.playbackState = 'none'
    return true
  }

  try {
    ms.setActionHandler('play', handlers.onPlay)
    ms.setActionHandler('pause', handlers.onPause)
    ms.setActionHandler('stop', handlers.onPause)
    ms.setActionHandler('previoustrack', handlers.onPrev)
    ms.setActionHandler('nexttrack', handlers.onNext)
    if (handlers.onSeekTo) {
      ms.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
          handlers.onSeekTo?.(details.seekTime)
        }
      })
    }
  } catch {
    // ignore unsupported individual handlers
  }

  if (track && typeof MediaMetadata !== 'undefined') {
    try {
      ms.metadata = new MediaMetadata({
        title: track.title || '未知歌曲',
        artist: track.artist || '未知歌手',
        album: track.album || '',
        artwork: track.cover ? [{ src: track.cover }] : [],
      })
    } catch {
      // ignore metadata error
    }
  } else if (!track) {
    ms.metadata = null
  }

  ms.playbackState = track ? (state.playing ? 'playing' : 'paused') : 'none'

  if (track && typeof ms.setPositionState === 'function' && state.durationSec > 0 && Number.isFinite(state.durationSec)) {
    try {
      ms.setPositionState({
        duration: state.durationSec,
        playbackRate: state.playbackRate || 1,
        position: Math.max(0, Math.min(state.positionSec, state.durationSec)),
      })
    } catch {
      // ignore position state error
    }
  }

  return true
}
