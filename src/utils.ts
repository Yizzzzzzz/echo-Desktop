export function message(error: unknown, fallback = '操作失败，请稍后重试') {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : fallback
}

export function clock(seconds = 0) {
  const n = Number.isFinite(seconds) ? Math.floor(Math.max(0, seconds)) : 0
  return [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':')
}

export function dateKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

export function isHttp(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try { return /^https?:$/.test(new URL(value).protocol) } catch { return false }
}

export function asBase64(data: Uint8Array) {
  let binary = ''
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
  return btoa(binary)
}

export function fromBase64(input: string) {
  return Uint8Array.from(atob(input.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
}
