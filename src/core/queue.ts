import type { Track } from './types'
import { trackIdentity } from './store'

export const PLAYBACK_RATE_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const

export function normalizePlaybackRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1
  return Math.round(Math.min(2, Math.max(0.5, rate)) * 100) / 100
}

export function formatPlaybackRate(rate: number): string {
  const n = normalizePlaybackRate(rate)
  return `${Number.isInteger(n) ? n.toFixed(1) : n}x`
}

/**
 * Insert a track immediately after the currently playing index.
 * If the track already exists elsewhere in the queue, move it to `currentIndex + 1`
 * while keeping `currentIndex` pointing at the same currently playing track.
 */
export function insertTrackNext(
  queue: Track[],
  currentIndex: number,
  track: Track,
): { queue: Track[]; index: number; status: 'start' | 'inserted' | 'moved' | 'already-current' } {
  if (!queue.length || currentIndex < 0 || currentIndex >= queue.length) {
    return { queue: [{ ...track }], index: 0, status: 'start' }
  }

  const targetKey = trackIdentity(track)
  const existingIdx = queue.findIndex((item) => trackIdentity(item) === targetKey)

  if (existingIdx === currentIndex) {
    return { queue: queue.slice(), index: currentIndex, status: 'already-current' }
  }

  const nextQueue = queue.slice()
  let nextCurrent = currentIndex

  if (existingIdx >= 0) {
    const [existing] = nextQueue.splice(existingIdx, 1)
    if (existingIdx < nextCurrent) {
      nextCurrent -= 1
    }
    nextQueue.splice(nextCurrent + 1, 0, existing)
    return { queue: nextQueue, index: nextCurrent, status: 'moved' }
  }

  nextQueue.splice(nextCurrent + 1, 0, { ...track })
  return { queue: nextQueue, index: nextCurrent, status: 'inserted' }
}

/**
 * Move a queue item from `fromIndex` to `toIndex` without interrupting playback.
 * Keeps `currentIndex` accurately tracking whichever song was playing.
 */
export function reorderQueue(
  queue: Track[],
  currentIndex: number,
  fromIndex: number,
  toIndex: number,
): { queue: Track[]; index: number; changed: boolean } {
  const len = queue.length
  if (
    len < 2 ||
    fromIndex < 0 ||
    fromIndex >= len ||
    toIndex < 0 ||
    toIndex >= len ||
    fromIndex === toIndex
  ) {
    return { queue: queue.slice(), index: currentIndex, changed: false }
  }

  const nextQueue = queue.slice()
  const [moved] = nextQueue.splice(fromIndex, 1)
  nextQueue.splice(toIndex, 0, moved)

  let nextCurrent = currentIndex
  if (currentIndex === fromIndex) {
    nextCurrent = toIndex
  } else if (fromIndex < currentIndex && toIndex >= currentIndex) {
    nextCurrent = currentIndex - 1
  } else if (fromIndex > currentIndex && toIndex <= currentIndex) {
    nextCurrent = currentIndex + 1
  }

  return { queue: nextQueue, index: nextCurrent, changed: true }
}

/**
 * Fisher-Yates shuffle returning a new randomized track list starting from any track.
 */
export function shuffleTracks<T>(tracks: readonly T[], rng: () => number = Math.random): T[] {
  const copy = tracks.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}
