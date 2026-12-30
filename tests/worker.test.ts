import { expect, it } from 'vitest'
import workerSource from '../src/lx-worker.js?raw'

it('LX Worker 同步 MD5 和 UTF-8 缓冲区可独立工作', () => {
  const worker: Record<string, any> = { addEventListener() {} }
  new Function('self', workerSource)(worker)
  const { buffer, crypto } = worker.lx.utils
  expect(crypto.md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e')
  expect(crypto.md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72')
  expect(buffer.bufToString(buffer.from('回声'))).toBe('回声')
  expect(buffer.bufToString(buffer.from('YWJj', 'base64'), 'hex')).toBe('616263')
})
