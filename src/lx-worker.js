// 此文件作为原始文本拼入独立 Worker，避免在主窗口执行导入的脚本。
;(() => {
  const hex = bytes => Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
  const buffer = {
    from(value, encoding) {
      if (typeof value !== 'string') return new Uint8Array(value)
      if (encoding === 'base64') return Uint8Array.from(atob(value), c => c.charCodeAt(0))
      if (encoding === 'hex') return Uint8Array.from(value.match(/../g) || [], v => parseInt(v, 16))
      return new TextEncoder().encode(value)
    },
    bufToString(value, encoding) {
      const bytes = buffer.from(value)
      if (encoding === 'hex') return hex(bytes)
      if (encoding === 'base64') {
        let s = ''
        for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096))
        return btoa(s)
      }
      return new TextDecoder().decode(bytes)
    },
  }

  // LX 要求同步返回十六进制字符串，使用 RFC 1321 的 64 步压缩。
  function md5(value) {
    const data = buffer.from(value)
    const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64)
    padded.set(data)
    padded[data.length] = 128
    const words = new DataView(padded.buffer)
    words.setBigUint64(padded.length - 8, BigInt(data.length) * 8n, true)
    const shifts = [7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21]
    const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]
    for (let offset = 0; offset < padded.length; offset += 64) {
      let [a,b,c,d] = state
      for (let i = 0; i < 64; i++) {
        const round = i >> 4
        const f = [(b & c) | (~b & d), (b & d) | (c & ~d), b ^ c ^ d, c ^ (b | ~d)][round]
        const position = [i, 5*i+1, 3*i+5, 7*i][round] % 16
        const k = Math.floor(4294967296 * Math.abs(Math.sin(i+1)))
        const n = (a + f + k + words.getUint32(offset + 4*position, true)) | 0
        const bits = shifts[round*4 + i%4]
        const rotated = (n << bits) | (n >>> (32-bits))
        ;[a,b,c,d] = [d, (b + rotated) | 0, b, c]
      }
      ;[a,b,c,d].forEach((v,i) => { state[i] = (state[i]+v) | 0 })
    }
    state.forEach((v,i) => words.setUint32(i*4,v,true))
    return hex(padded.subarray(0,16))
  }

  const pending = new Map()
  let counter = 0
  let handler, job
  const fail = error => postMessage({ kind: 'error', reason: String(error?.message || error) })
  async function dispatch() {
    if (!handler || !job) return
    const payload = job
    job = undefined
    try {
      const result = await handler(payload)
      postMessage({ kind: 'result', url: typeof result === 'string' ? result : result?.url })
    } catch (error) { fail(error) }
  }
  self.onmessage = ({data}) => {
    if (data.kind === 'resolve') {
      job = data.job
      dispatch()
    } else {
      const cb = pending.get(data.id)
      pending.delete(data.id)
      if (cb) cb(data.error ? new Error(data.error) : null, data.reply, data.reply?.body)
    }
  }
  self.lx = {
    EVENT_NAMES: { request: 'request', inited: 'inited', updateAlert: 'updateAlert' },
    env: 'desktop', version: '2.0.0', currentScriptInfo: {},
    utils: { buffer, crypto: { md5 } },
    on(name, fn) {
      if (name === 'request') { handler = fn; dispatch() }
    },
    async send(name, data) {
      if (name === 'inited') {
        const sources = Object.keys(data?.sources || {})
        setTimeout(() => postMessage({ kind: 'ready', sources }), 0)
      }
    },
    request(url, options, cb) {
      if (typeof options === 'function') { cb = options; options = {} }
      const id = ++counter
      pending.set(id, cb)
      postMessage({ kind: 'http', id, url, options: options || {} })
      return () => pending.delete(id)
    },
  }
  self.addEventListener('unhandledrejection', event => fail(event.reason))
})()
