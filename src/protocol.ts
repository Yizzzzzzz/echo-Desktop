import { asBase64, fromBase64, isHttp } from './utils'

export type QrState = 'waiting' | 'scanned' | 'expired' | 'success' | 'failed'

export function xmState(ret: number, token = '', msg = ''): QrState {
  if (ret === 32000) return 'waiting'
  if (ret === 32001 || /过期|失效|expired/i.test(msg)) return 'expired'
  if (ret === 0) return token.trim() ? 'success' : 'waiting'
  if (/已扫|确认|scanned/i.test(msg)) return 'scanned'
  return 'failed'
}

export function hash33(text: string, seed = 0) {
  let n = seed
  for (const c of text) n = (Math.imul(n, 33) + c.codePointAt(0)!) | 0
  return n & 0x7fffffff
}

export function validLx(text: string) {
  return text.includes('lx.') && (text.includes('inited') || text.includes('EVENT_NAMES'))
}

export async function xmSign(ms = Date.now(), nonce = crypto.getRandomValues(new Uint8Array(6))) {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  let stamp = ''
  for (let n = ms; n; n = Math.floor(n / 62)) stamp = alphabet[n % 62] + stamp
  const head = Array.from(nonce, v => v.toString(16).padStart(2, '0')).join('') + stamp.padStart(8, '0') + '0202'
  let crc = -1
  for (const c of head) {
    crc ^= c.charCodeAt(0)
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  const encoder = new TextEncoder()
  const data = encoder.encode(head + (~crc >>> 0).toString(16).padStart(8, '0'))
  const iv = encoder.encode('y3hbnr8d4s2ztjbc')
  const key = await crypto.subtle.importKey('raw', iv, 'AES-CBC', false, ['encrypt'])
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, data)
  return '&&' + asBase64(new Uint8Array(encrypted)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '_2'
}

// Echo 移动端使用的 v3 地址字段置换表与掩码。
const substitution = [
  183,174,108,16,131,159,250,5,239,110,193,202,153,137,251,176,
  119,150,47,204,97,237,1,71,177,42,88,218,166,82,87,94,
  14,195,69,127,215,240,225,197,238,142,123,44,219,50,190,29,
  181,186,169,98,139,185,152,13,141,76,6,157,200,132,182,49,
  20,116,136,43,155,194,101,231,162,242,151,213,53,60,26,134,
  211,56,28,223,107,161,199,15,229,61,96,41,66,158,254,21,
  165,253,103,89,3,168,40,246,81,95,58,31,172,78,99,45,
  148,187,222,124,55,203,235,64,68,149,180,35,113,207,118,111,
  91,38,247,214,7,212,209,189,241,18,115,173,25,236,121,249,
  75,57,216,10,175,112,234,164,70,206,198,255,140,230,12,32,
  83,46,245,0,62,227,72,191,156,138,248,114,220,90,84,170,
  128,19,24,122,146,80,39,37,8,34,22,11,93,130,63,154,
  244,160,144,79,23,133,92,54,102,210,65,67,27,196,201,106,
  143,52,74,100,217,179,48,233,126,117,184,226,85,171,167,86,
  2,147,17,135,228,252,105,30,192,129,178,120,36,145,51,163,
  77,205,73,4,188,125,232,33,243,109,224,104,208,221,59,9,
]
const mask = [204,53,135,197,39,73,58,160,79,24,12,83,180,250,101,60,
  206,30,10,227,36,95,161,16,135,150,235,116,242,116,165,171]

export function decryptUrl(input: string) {
  const raw = input.trim()
  if (isHttp(raw)) return raw
  try {
    const bytes = fromBase64(raw)
    if (bytes.length <= 16) return ''
    const iv = bytes.subarray(-16)
    const result = bytes.subarray(0, -16).map((b, i) => substitution[b] ^ mask[i % 32] ^ iv[i % 16])
    return new TextDecoder().decode(result)
  } catch { return '' }
}
