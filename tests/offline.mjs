// Node 24 offline harness. Keep production imports intact, substitute only missing packages.
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { Worker, parentPort, workerData } from 'node:worker_threads'
const substitutes = {
  'vitest': "export { test } from 'node:test'",
  'spark-md5': "import {createHash} from 'node:crypto'; export default {hash:s=>createHash('md5').update(s).digest('hex')}",
  'vue': 'export const reactive=x=>x',
  'qrcode': "export default {toDataURL:async value=>'mock-qr:'+value}",
  '@tauri-apps/api/core': 'export const invoke=(...args)=>globalThis.__TAURI_INTERNALS__.invoke(...args)',
}
registerHooks({
  resolve(specifier,context,next) {
    if(Object.hasOwn(substitutes,specifier)) return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(substitutes[specifier])}
    if(specifier.startsWith('.')&&context.parentURL?.startsWith('file:')) {
      const url=new URL(specifier+'.ts',context.parentURL)
      if(existsSync(url)) return {shortCircuit:true,url:url.href}
    }
    return next(specifier,context)
  }
})
if(workerData==='lx') {
  // Node's ESM loader accepts data: modules but cannot directly import blob: URLs.
  globalThis.Blob=class extends Blob {
    constructor(parts,opts){super(parts,opts);this.source=parts.join('')}
  }
  URL.createObjectURL=blob=>'data:text/javascript,'+encodeURIComponent(blob.source)
  globalThis.postMessage=message=>parentPort.postMessage(message)
  await import('../src/core/lx.worker.ts')
  parentPort.on('message',data=>globalThis.onmessage({data}))
} else {
  globalThis.Worker=class {
    constructor(url) {
      if(!url.pathname.endsWith('/lx.worker.ts')) throw Error('unexpected worker')
      this.child=new Worker(new URL(import.meta.url),{workerData:'lx'})
      this.child.on('message',data=>this.onmessage?.({data}))
      this.child.on('error',err=>this.onerror?.(err))
    }
    postMessage(message){this.child.postMessage(message)}
    terminate(){void this.child.terminate()}
  }
  await import('./core.test.ts')
}
