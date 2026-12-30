import sparkSource from 'spark-md5/spark-md5.js?raw'
import type { Row } from './http'

// Each script gets a disposable dedicated worker. No Tauri IPC or account data is passed in.
//
// This entry itself is a module worker (Vite dev serves worker entries as ESM), and
// module code is always strict mode. Community LX scripts rely on sloppy-mode
// semantics (e.g. undeclared global assignment), matching Android QuickJS evaluate
// and iOS JSC evaluateScript, so the third-party script runs in a nested *classic*
// blob worker instead of via import(). This parent only relays messages and owns
// the handshake state machine:
// - `inited` is not acted on until the script's top level has finished without
//   throwing, so "inited then crash" cannot fake a successful probe.
// - If `inited` arrives before `lx.on('request', ...)` is registered, the request
//   stays pending (pendingStart) and fires when the handler registers, instead of
//   failing immediately (iOS LxScriptEngine pendingStart).
const send = typeof globalThis.postMessage === 'function' ? globalThis.postMessage.bind(globalThis) : () => { }
const callbacks = new Map<number, (err: Error | null, res?: Row | null, body?: unknown) => void>()
let serial = 0
function http(url: string, options: Row | Function, callback: Function) {
  const id = ++serial
  if (typeof options === 'function') { callback = options; options = {} }
  callbacks.set(id, (...args) => callback(...args))
  send({ tag: 'http', id, url, options: options || {} })
  return () => { callbacks.delete(id); send({ tag: 'cancel', id }) }
}

// Classic-worker shim: defines the lx facade the script sees and bridges it to the
// parent via postMessage. Written without template literals / strict mode on purpose.
const shim = `
;(function () {
  var handler = null, serial = 0, callbacks = {};
  var post = globalThis.postMessage.bind(globalThis);
  function bytesOf(value) {
    if (value && typeof value === 'object') {
      if (typeof value.base64 === 'string') return base64Bytes(value.base64);
      if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      if (value instanceof ArrayBuffer) return new Uint8Array(value);
      if (Array.isArray(value)) return Uint8Array.from(value);
    }
    return new TextEncoder().encode(String(value == null ? '' : value));
  }
  function base64Bytes(text) {
    var binary = atob(String(text).replace(/\\s/g, ''));
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  function hexBytes(text) {
    var clean = String(text).replace(/\\s/g, '');
    if (clean.length % 2 || /[^0-9a-fA-F]/.test(clean)) throw Error('无效的 hex 字符串');
    var bytes = new Uint8Array(clean.length / 2);
    for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return bytes;
  }
  function toBase64(bytes) {
    var binary = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }
  function toHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }
  function unsupported() { throw Error('Echo LX 不支持该工具'); }
  function sanitizeInited(payload) {
    payload = payload || {};
    var sources = {}, raw = payload.sources || {};
    Object.keys(raw).forEach(function (key) {
      var value = raw[key] || {};
      sources[key] = { qualitys: Array.isArray(value.qualitys) ? value.qualitys.map(String) : undefined };
    });
    return {
      status: payload.status,
      message: payload.message == null ? undefined : String(payload.message),
      sources: sources
    };
  }
  var lx = {
    env: 'mobile', version: '2.0.0', currentScriptInfo: __LX_SCRIPT_INFO__,
    EVENT_NAMES: { request: 'request', inited: 'inited', updateAlert: 'updateAlert' },
    on: function (event, fn) {
      if (event === 'request' && typeof fn === 'function') {
        handler = fn;
        post({ tag: 'handler' });
      }
    },
    send: function (event, payload) {
      payload = payload || {};
      if (event === 'updateAlert') post({ tag: 'updateAlert', message: String(payload.log || '') });
      else if (event === 'inited') post({ tag: 'inited', payload: sanitizeInited(payload) });
    },
    request: function (url, options, callback) {
      if (typeof options === 'function') { callback = options; options = {}; }
      if (typeof callback !== 'function') callback = function () {};
      var id = ++serial;
      callbacks[id] = callback;
      try {
        post({ tag: 'http', id: id, url: String(url), options: options || {} });
      } catch (e) {
        delete callbacks[id];
        queueMicrotask(function () { callback(e, null, null); });
      }
      return function () {
        if (callbacks[id]) { delete callbacks[id]; post({ tag: 'cancelHttp', id: id }); }
      };
    },
    utils: {
      buffer: {
        from: function (str, encoding) {
          encoding = String(encoding || '').toLowerCase();
          if (encoding === 'base64') return new TextDecoder().decode(base64Bytes(str));
          if (encoding === 'hex') return new TextDecoder().decode(hexBytes(str));
          return String(str);
        },
        bufToString: function (buf, encoding) {
          encoding = String(encoding || '').toLowerCase();
          if (encoding === 'base64') {
            return buf && typeof buf === 'object' && typeof buf.base64 === 'string' ? buf.base64 : toBase64(bytesOf(buf));
          }
          if (encoding === 'hex') return toHex(bytesOf(buf));
          if (buf && typeof buf === 'object' && (ArrayBuffer.isView(buf) || buf instanceof ArrayBuffer || Array.isArray(buf))) {
            return new TextDecoder().decode(bytesOf(buf));
          }
          return String(buf);
        }
      },
      crypto: { md5: function (v) { return SparkMD5.hash(String(v)); }, aesEncrypt: unsupported, rsaEncrypt: unsupported },
      zlib: { inflate: unsupported, deflate: unsupported }
    }
  };
  globalThis.lx = lx;
  globalThis.window = globalThis;
  globalThis.global = globalThis;
  globalThis.addEventListener('message', function (event) {
    var msg = event.data || {};
    if (msg.tag === 'httpReply') {
      var callback = callbacks[msg.id];
      if (!callback) return;
      delete callbacks[msg.id];
      if (msg.error) callback(Error(msg.error), null, null);
      else callback(null, msg.res, msg.body);
    } else if (msg.tag === 'invoke') {
      Promise.resolve()
        .then(function () {
          if (!handler) throw Error('音源未注册 request 处理器');
          return handler(msg.payload);
        })
        .then(function (result) {
          try { post({ tag: 'result', result: result }); }
          catch (e) { post({ tag: 'invokeError', message: '音源返回了不可传递的结果' }); }
        })
        .catch(function (e) { post({ tag: 'invokeError', message: String(e && e.message || e) }); });
    }
  });
})();
`

export function lxScriptWorkerCode(text: string, metadata: Row): string {
  const info = JSON.stringify(metadata || {}).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return sparkSource + '\n;' + shim.replace('__LX_SCRIPT_INFO__', () => info) +
    '\n;(function () {\n  try {\n    (function () {\n' + text +
    '\n    }).call(globalThis);\n    globalThis.postMessage({ tag: \'loaded\' });\n' +
    '  } catch (e) {\n    globalThis.postMessage({ tag: \'loadError\', message: String(e && e.stack || e) });\n  }\n})();'
}

export interface NestedWorker {
  postMessage(message: Row): void
  terminate(): void
  onMessage(callback: (message: Row) => void): void
  onError(callback: (error: { message?: string }) => void): void
}
type HttpFn = (url: string, options: Row, callback: (err: Error | null, res?: Row | null, body?: unknown) => void) => () => void

export function startLxScript(data: Row, io: {
  send(message: Row): void
  spawn(code: string): NestedWorker
  http: HttpFn
}) {
  let handler = false, loaded = false, settled = false, invoked = false
  let inited: Row | undefined
  const cancels = new Map<number, () => void>()
  const nested = io.spawn(lxScriptWorkerCode(data.text, data.metadata))
  const finish = (message: Row) => {
    if (settled) return
    settled = true
    for (const cancel of cancels.values()) cancel()
    cancels.clear()
    nested.terminate()
    io.send(message)
  }
  const fail = (e: unknown) => finish({ tag: 'failure', message: String((e as Error)?.message || e) })
  // Runs whenever loaded / inited / handler changes. Until all of loaded+inited are
  // in, nothing is reported; with musicInfo but no handler yet this is the
  // pendingStart wait, bounded by the caller's timeout.
  const maybeStart = () => {
    if (settled || !loaded || !inited) return
    const sources = inited.sources || {}
    if (inited.status === false || !Object.keys(sources).length) return fail(Error(inited.message || '未声明可用平台'))
    if (!data.musicInfo) return finish({ tag: 'done', platforms: Object.keys(sources) })
    const source = data.musicInfo.source
    if (!sources[source]) return fail(Error('音源不支持该平台'))
    if (!handler || invoked) return
    invoked = true
    const types = sources[source].qualitys?.length ? sources[source].qualitys : ['128k', '320k', 'flac']
    const type = types.includes(data.quality) ? data.quality : types.at(-1)
    nested.postMessage({ tag: 'invoke', payload: { source, action: 'musicUrl', info: { type, musicInfo: data.musicInfo } } })
  }
  nested.onMessage(msg => {
    switch (msg.tag) {
      case 'loaded': loaded = true; maybeStart(); break
      case 'loadError': fail(Error(msg.message)); break
      case 'inited': if (!inited) { inited = msg.payload || {}; maybeStart() } break
      case 'handler': handler = true; maybeStart(); break
      case 'updateAlert': if (!settled) io.send({ tag: 'updateAlert', message: String(msg.message || '') }); break
      case 'result': finish({ tag: 'done', result: typeof msg.result === 'string' ? { url: msg.result } : msg.result }); break
      case 'invokeError': fail(Error(msg.message)); break
      case 'http': {
        const cancel = io.http(msg.url, msg.options, (err, res, body) => {
          cancels.delete(msg.id)
          if (!settled) nested.postMessage({ tag: 'httpReply', id: msg.id, error: err ? String(err.message || err) : undefined, res, body })
        })
        cancels.set(msg.id, cancel)
        break
      }
      case 'cancelHttp': cancels.get(msg.id)?.(); cancels.delete(msg.id); break
    }
  })
  nested.onError(e => fail(Error(e.message || 'Worker 启动失败')))
}

function spawnClassic(code: string): NestedWorker {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const worker = new Worker(url) // classic worker: sloppy mode, like QuickJS/JSC
  return {
    postMessage: message => worker.postMessage(message),
    terminate: () => { worker.terminate(); URL.revokeObjectURL(url) },
    onMessage: callback => worker.addEventListener('message', e => callback(e.data)),
    onError: callback => worker.addEventListener('error', e => callback(e))
  }
}

let started = false
if (typeof (globalThis as unknown as Record<string, unknown>).WorkerGlobalScope !== 'undefined') {
  globalThis.onmessage = ({ data }: MessageEvent) => {
    if (!started && data.tag === 'start') {
      started = true
      startLxScript(data, { send, spawn: spawnClassic, http })
      return
    }
    const cb = callbacks.get(data.id)
    if (!cb) return
    callbacks.delete(data.id)
    if (data.error) return cb(Error(data.error), null, null)
    const r = data.reply
    let body = r.body
    try { body = JSON.parse(body) } catch { /* plain text */ }
    cb(null, { statusCode: r.status, headers: r.headers, body }, body)
  }
}
