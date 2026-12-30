import Spark from 'spark-md5'
import type { Row } from './http'

// Each script gets a disposable dedicated worker. No Tauri IPC or account data is passed in.
const send = globalThis.postMessage.bind(globalThis)
const callbacks = new Map<number, (err: Error | null, res?: Row | null, body?: unknown) => void>()
let serial = 0
function http(url: string, options: Row | Function, callback: Function) {
  const id = ++serial
  if (typeof options === 'function') { callback = options; options = {} }
  callbacks.set(id, (...args) => callback(...args))
  send({ tag: 'http', id, url, options: options || {} })
  return () => { callbacks.delete(id); send({ tag: 'cancel', id }) }
}
function unsupported(): never { throw Error('Echo LX 不支持该工具') }
function run(data: Row) {
  let handler: ((value: Row) => Promise<Row | string>) | undefined
  let initialized = false
  const fail = (e: unknown) => send({ tag: 'failure', message: String(e) })
  const lx = {
    env: 'mobile', version: '2.0.0', currentScriptInfo: data.metadata,
    EVENT_NAMES: { request: 'request', inited: 'inited', updateAlert: 'updateAlert' },
    on(event: string, fn: typeof handler) { if (event === 'request') handler = fn },
    send(event: string, payload: Row = {}) {
      if (event === 'updateAlert') { send({ tag: 'updateAlert', message: String(payload.log || '') }); return }
      if (event !== 'inited' || initialized) return
      initialized = true
      Promise.resolve().then(async () => {
        const sources = payload.sources || {}
        if (payload.status === false || !Object.keys(sources).length) throw Error(payload.message || '未声明可用平台')
        if (!data.musicInfo) return send({ tag: 'done', platforms: Object.keys(sources) })
        const source = data.musicInfo.source
        if (!sources[source] || !handler) throw Error('音源不支持该平台')
        const types = sources[source].qualitys?.length ? sources[source].qualitys : ['128k', '320k', 'flac']
        const type = types.includes(data.quality) ? data.quality : types.at(-1)
        const result = await handler({ source, action: 'musicUrl', info: { type, musicInfo: data.musicInfo } })
        send({ tag: 'done', result: typeof result === 'string' ? { url: result } : result })
      }).catch(fail)
    },
    request: http,
    utils: {
      buffer: {
        from: (s: string, e: string) => e === 'base64' ? atob(s) : String(s),
        bufToString: (s: string, e: string) => e === 'base64' ? btoa(s) : String(s)
      },
      crypto: { md5: (v: string) => Spark.hash(String(v)), aesEncrypt: unsupported, rsaEncrypt: unsupported },
      zlib: { inflate: unsupported, deflate: unsupported }
    }
  }
  Object.assign(globalThis, { lx, window: globalThis, global: globalThis })
  const url = URL.createObjectURL(new Blob(['(function(){\n', data.text, '\n}).call(globalThis)'], { type: 'text/javascript' }))
  void import(/* @vite-ignore */ url).catch(fail).finally(() => URL.revokeObjectURL(url))
}
let started = false
globalThis.onmessage = ({ data }: MessageEvent) => {
  if (!started && data.tag === 'start') { started = true; run(data); return }
  const cb = callbacks.get(data.id)
  if (!cb) return
  callbacks.delete(data.id)
  if (data.error) return cb(Error(data.error), null, null)
  const r = data.reply
  let body = r.body
  try { body = JSON.parse(body) } catch { /* plain text */ }
  cb(null, { statusCode: r.status, headers: r.headers, body }, body)
}
