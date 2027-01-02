export type SleepTimerSpec =
  | { kind: 'deadline'; endAt: number }
  | { kind: 'tracks'; remaining: number }
  | { kind: 'endOfQueue' }

export const SLEEP_TIMER_PRESET_MINUTES = [15, 30, 45, 60] as const

export function createMinutesSleepTimer(minutes: number, now = Date.now()): SleepTimerSpec {
  const clamped = Math.max(1, Math.min(720, Math.round(minutes)))
  return { kind: 'deadline', endAt: now + clamped * 60_000 }
}

export function createTracksSleepTimer(count: number): SleepTimerSpec {
  const clamped = Math.max(1, Math.min(100, Math.round(count)))
  return { kind: 'tracks', remaining: clamped }
}

export function sleepTimerRemainingSec(timer: SleepTimerSpec | null, now = Date.now()): number {
  if (!timer || timer.kind !== 'deadline') return 0
  return Math.max(0, Math.ceil((timer.endAt - now) / 1000))
}

export function isSleepTimerExpired(timer: SleepTimerSpec | null, now = Date.now()): boolean {
  if (!timer || timer.kind !== 'deadline') return false
  return now >= timer.endAt
}

/** Last 5 seconds smooth fade-out multiplier in [0, 1], matching mobile SleepTimer.volume(at:). */
export function sleepTimerFadeMultiplier(timer: SleepTimerSpec | null, now = Date.now()): number {
  if (!timer || timer.kind !== 'deadline') return 1
  const remainingSec = (timer.endAt - now) / 1000
  return Math.min(1, Math.max(0, remainingSec / 5))
}

export function formatSleepTimerLabel(timer: SleepTimerSpec | null, now = Date.now()): string {
  if (!timer) return ''
  if (timer.kind === 'deadline') {
    const remaining = sleepTimerRemainingSec(timer, now)
    const hours = Math.floor(remaining / 3600)
    const mins = Math.floor((remaining % 3600) / 60)
    const secs = remaining % 60
    const pad = (n: number) => String(n).padStart(2, '0')
    return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
  }
  if (timer.kind === 'tracks') {
    return timer.remaining <= 1 ? '播完本首' : `剩 ${timer.remaining} 首`
  }
  return '播完列表'
}

export interface NaturalEndSleepDecision {
  shouldPause: boolean
  nextTimer: SleepTimerSpec | null
  reason?: string
}

/**
 * Called ONLY when a track finishes naturally (audio `ended` event).
 * Manual skip/prev does not consume track counts, aligned with mobile SleepTimer.
 */
export function advanceSleepTimerOnNaturalEnd(
  timer: SleepTimerSpec | null,
  hasPlayableAfterCurrent: boolean,
): NaturalEndSleepDecision {
  if (!timer) return { shouldPause: false, nextTimer: null }
  if (timer.kind === 'tracks') {
    if (timer.remaining <= 1) {
      return { shouldPause: true, nextTimer: null, reason: '已播完设定曲目，睡眠定时已暂停播放' }
    }
    return { shouldPause: false, nextTimer: { kind: 'tracks', remaining: timer.remaining - 1 } }
  }
  if (timer.kind === 'endOfQueue') {
    if (!hasPlayableAfterCurrent) {
      return { shouldPause: true, nextTimer: null, reason: '已播完当前队列，睡眠定时已暂停播放' }
    }
    return { shouldPause: false, nextTimer: timer }
  }
  return { shouldPause: false, nextTimer: timer }
}
