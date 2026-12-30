import workerSource from './lx-worker.js?raw'
import { request, getJson } from './http'
import { validLx } from './protocol'
import { clock, isHttp, message } from './utils'
import { store } from './store'
import type { Fields, Platform, Quality, Script, Song } from './types'

export const lxCodes: Partial<Record<Platform, string>> = {
  kugou: 'kg', kuwo: 'kw', netease: 'wy', migu: 'mg', qq: 'tx',
}

export function makeScript(text: string, origin: Script['origin'] = 'user', name = '本地音源'): Script {
  if (!validLx(text)) throw new Error('未识别到 LX 初始化声明')
  const title = text.match(/@name\s+([^\r\n*]+)/)?.[1].trim()
  return { text, origin, id: crypto.randomUUID(), name: title || name, enabled: true }
}

export async function restoreDefaults() {
  const root = 'https://gitee.com/'
  const repo = 'a269180/echo-public'
  const files = await getJson(root + 'api/v5/repos/' + repo + '/contents/sources?ref=master', {})
  if (!Array.isArray(files)) throw new Error('无法读取音源目录')
  const folders = files.filter(f => f.type === 'dir' && f.name && !/[\\/]/.test(f.name) && !/^\.{1,2}$/.test(f.name))
  const results = await Promise.allSettled(folders.map(async f => {
    const path = repo + '/raw/master/sources/' + encodeURIComponent(f.name) + '/latest.js'
    const res = await request(root + path, { followRedirects: true })
    if (res.status !== 200) throw new Error('获取失败')
    return makeScript(res.bodyText, 'default', f.name)
  }))
  const scripts = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : [])
  if (!scripts.length) throw new Error('没有取到有效音源，已保留原列表')
  store.scripts = [...store.scripts.filter(s => s.origin === 'user'), ...scripts]
  return `已恢复 ${scripts.length} 个默认音源，失败 ${folders.length - scripts.length} 个`
}

function buildJob(song: Song, quality: Quality) {
  const source = lxCodes[song.platform]
  const raw = song.raw ?? {}
  const hashes: Fields = { '128k': raw.hash, '320k': raw['320hash'], flac: raw.sqhash }
  const types = ['128k', '320k', 'flac'].map(type => ({ type, hash: hashes[type] }))
    .filter(item => source !== 'kg' || item.hash)
  const musicInfo = {
    ...raw, source, songmid: song.platformId, songId: raw.id || song.platformId, name: song.title,
    singer: song.artist, albumName: song.album || '', albumId: raw.albumId || '', img: song.cover || '',
    interval: clock(song.durationSec), types, typeUrl: {}, _types: Object.fromEntries(types.map(t => [t.type, t])),
  }
  return { action: 'musicUrl', source, info: { type: quality, musicInfo } }
}

interface ScriptRequest {
  headers?: Fields
  method?: string
  body?: unknown
  form?: Fields
  timeout?: number
}
async function bridge(url: string, options: ScriptRequest) {
  const headers = { ...options.headers }
  let body = options.body
  if (options.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = new URLSearchParams(options.form).toString()
  } else if (body != null && typeof body !== 'string') {
    headers['Content-Type'] ??= 'application/json'
    body = JSON.stringify(body)
  }
  const res = await request(url, {
    headers, body: typeof body === 'string' ? body : undefined, method: options.method || 'GET',
    timeoutMs: Math.min(Number(options.timeout) || 8000, 8000), followRedirects: true,
  })
  let parsed = res.bodyText
  try { parsed = JSON.parse(res.bodyText) } catch { /* 非 JSON 结果原样传给脚本 */ }
  return { statusCode: res.status, headers: res.headers, body: parsed }
}

function run(script: Script, job?: ReturnType<typeof buildJob>) {
  return new Promise<string>((resolve, reject) => {
    // Blob 直接编译整段代码，主窗口和 Worker 均不需要 unsafe-eval。
    const link = URL.createObjectURL(new Blob([workerSource, '\n;\n', script.text], { type: 'text/javascript' }))
    let worker: Worker
    try { worker = new Worker(link) }
    catch (error) { URL.revokeObjectURL(link); throw error }
    let initialized = false
    const timer = setTimeout(() => finish(false, '8 秒内未响应'), 8000)
    function finish(ok: boolean, text: string) {
      clearTimeout(timer)
      worker.terminate()
      URL.revokeObjectURL(link)
      if (ok) resolve(text)
      else reject(new Error(text))
    }
    worker.onerror = e => finish(false, e.message || '脚本执行异常')
    worker.onmessage = async ({ data }) => {
      switch (data.kind) {
        case 'http': {
          const id = data.id
          try { worker.postMessage({ id, reply: await bridge(data.url, data.options) }) }
          catch (error) { worker.postMessage({ id, error: message(error) }) }
          break
        }
        case 'ready': {
          if (initialized) return
          initialized = true
          const sources: string[] = data.sources
          if (!Array.isArray(sources) || !sources.length) return finish(false, '未声明支持的平台')
          if (!job) return finish(true, sources.join(' · '))
          if (!job.source || !sources.includes(job.source)) return finish(false, '未支持此平台')
          worker.postMessage({ kind: 'resolve', job })
          break
        }
        case 'result':
          if (initialized && job && isHttp(data.url)) finish(true, data.url)
          else finish(false, '未返回有效播放地址')
          break
        case 'error': finish(false, String(data.reason || '音源执行失败'))
      }
    }
  })
}

export function lxResolve(script: Script, song: Song, quality: Quality) {
  return run(script, buildJob(song, quality))
}

let probing: Promise<number> | undefined
export function probeAll() {
  if (probing) return probing
  probing = Promise.all(store.scripts.map(async script => {
    try {
      const sources = await run(script)
      script.probe = { ok: true, message: sources, time: Date.now() }
      script.enabled = true
    } catch (error) {
      script.probe = { ok: false, message: message(error), time: Date.now() }
      script.enabled = false
    }
    return script.enabled
  })).then(flags => flags.filter(Boolean).length).finally(() => { probing = undefined })
  return probing
}
