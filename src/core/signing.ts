import Spark from 'spark-md5'
import { aes, bytes, parse, query, request, type Row } from './http'
import { loadJSON, saveJSON } from './store'

const hex = (data: Uint8Array) => Array.from(data, n => n.toString(16).padStart(2, '0')).join('')
// Both mobile protocols specify a 1024-bit public key with exponent 65537.
// WebCrypto only exposes OAEP, so encode the provider-specific block here.
function publicEncrypt(block: Uint8Array, modulus: string) {
  const n = BigInt('0x' + modulus), m = BigInt('0x' + hex(block))
  let v = m
  for (let i = 0; i < 16; i++) v = v * v % n
  return (v * m % n).toString(16).padStart(256, '0')
}
const utf = new TextEncoder()
const neteaseModulus = 'e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b72515' +
  '2b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ec' +
  'bda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d8' +
  '13cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7'
export async function weapi(data: Row, secret?: string) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const key = secret ?? Array.from(crypto.getRandomValues(new Uint32Array(16)), x => alphabet[x % 62]).join('')
  const iv = '0102030405060708'
  const first = await aes(JSON.stringify(data, Object.keys(data).sort()), '0CoJUm6Qyw8W8jud', iv)
  return query({ params: await aes(first, key, iv), encSecKey: publicEncrypt(utf.encode(key).reverse(), neteaseModulus) })
}
export function kgSignature(params: Row, salt: string, body = '', web = false) {
  const pairs = Object.keys(params).sort().map(k => k + '=' + params[k])
  if (web) pairs.sort()
  return Spark.hash(salt + pairs.join('') + body + salt)
}
const spki = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDIAG7QOELSYoIJvTFJhMpe1s/gbjDJX51HBNnEl5HXqTW6lQ7LC8jr9fWZTwusknp+sVGzwd40MwP6U5yDE27M/X1+UR4tvOGOqp94TJtQ1EPnWGWXngpeIW5GxoQGao1rmYWAu6oi1z9XkChrsUdC6DJE5E221wf/4WLFxwAtRQIDAQAB'
function envelope(payload: Row) {
  const value = utf.encode(JSON.stringify(payload))
  if (value.length > 117) throw Error('酷狗请求参数过长')
  const block = new Uint8Array(128)
  block[1] = 2
  const pad = block.subarray(2, 127 - value.length)
  crypto.getRandomValues(pad)
  for (let i = 0; i < pad.length; i++) while (!pad[i]) crypto.getRandomValues(pad.subarray(i, i + 1))
  block.set(value, 128 - value.length)
  return publicEncrypt(block, hex(bytes(spki).slice(-133, -5)))
}
type Device = { guid: string, mac: string, mid: string, dfid: string }
function device(): Device {
  const guid = crypto.randomUUID().replaceAll('-', '')
  const mac = '02:' + guid.slice(0, 10).match(/../g)!.join(':')
  return { guid, mac, mid: BigInt('0x' + Spark.hash(guid + mac)).toString(), dfid: '-' }
}
async function gateway(d: Device, path: string, extra: Row, body?: string, digest?: string, router?: string) {
  const clienttime = String(extra.clienttime ?? Math.floor(Date.now() / 1000))
  const params: Row = { dfid: d.dfid, uuid: '-', mid: d.mid, appid: '1005', clientver: '20489', ...extra, clienttime }
  const android = !!body || router != null
  params.signature = kgSignature(params, android ? 'OIlwieks28dk2k092lksi2UIkp' : 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt', body, !android)
  const headers = {
    ...(router === '' ? {} : { 'x-router': router ?? (digest ? 'userservice.kugou.com' : 'login-user.kugou.com') }),
    dfid: d.dfid, mid: d.mid, clienttime,
    'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi', 'kg-rc': '1', 'kg-rec': '1', 'kg-thash': '5d816a0',
    'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
    ...(body ? { 'Content-Type': digest ? 'application/x-www-form-urlencoded' : 'application/json' } : {})
  }
  const r = await request('https://gateway.kugou.com' + path + '?' + query(params), {
    headers, body, binary: !!digest, method: body ? 'POST' : 'GET', redirect: false,
    timeout: path.includes('userinfo') ? 10000 : 20000
  })
  if (r.status !== 200) throw Error('酷狗 HTTP ' + r.status)
  if (!digest) return parse(r.body)
  const key = await crypto.subtle.importKey('raw', utf.encode(digest.slice(0, 16)), 'AES-CBC', false, ['decrypt'])
  const raw = bytes(r.body)
  const data = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: utf.encode(digest.slice(16)) }, key, raw).catch(() => raw)
  return parse(new TextDecoder().decode(data))
}
async function register(d: Device) {
  const seed = crypto.randomUUID().slice(0, 6), digest = Spark.hash(seed)
  const profile: Row = {
    imei: d.guid, uuid: d.guid, mac: d.mac, brand: 'Redmi', device: 'marble', manufacturer: 'Xiaomi',
    buildSerial: 'unknown', basebandVer: '', imsi: '', batteryLevel: 100, batteryStatus: 3, availableRamSize: 4983533568,
    availableRomSize: 48114719, availableSDSize: 48114717
  }
  for (const name of ['accelerometer', 'gravity', 'gyroscope', 'light', 'magnetic', 'orientation', 'pressure', 'step_counter', 'temperature']) {
    profile[name] = false
    profile[name + 'Value'] = ''
  }
  const body = await aes(JSON.stringify(profile), digest.slice(0, 16), digest.slice(16))
  const p = envelope({ aes: seed, uid: 0, token: '' })
  const r = await gateway(d, '/risk/v3/r_register_dev', { part: 1, platid: 1, p }, body, digest)
  if (!r.data?.dfid || r.data.dfid === '-') throw Error('酷狗设备注册失败')
  d.dfid = r.data.dfid
  saveJSON('kg.device', d)
}
let registering: Promise<Device> | undefined
function registered(invalid?: string) {
  const d = loadJSON<Device | null>('kg.device', null) || device()
  if (d.dfid && d.dfid !== '-' && d.dfid !== invalid) return Promise.resolve(d)
  d.dfid = '-'
  if (invalid) saveJSON('kg.device', d)
  return registering ??= register(d).then(() => d).finally(() => { registering = undefined })
}
function kgErrorMessage(code: number, r: Row): string {
  const msg = String(r.error_msg ?? r.errmsg ?? r.msg ?? r.message ?? '').trim()
  if (code === 20028) return '酷狗设备注册失效 (20028)，请重试'
  if (code === 20006) return '酷狗签名或时间校验失败 (20006)，请重试或检查系统时间'
  if (code === 20017 || code === 20018 || /token|登录|过期/i.test(msg)) {
    return `酷狗登录凭据失效 (${code})，请重新扫码登录`
  }
  return `酷狗接口或鉴权失败 ${code}${msg ? '（' + msg + '）' : ''}，请检查登录状态`
}
export async function kgRequest(path: string, params: Row, router?: string, body?: Row): Promise<Row> {
  let invalid: string | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const d = await registered(invalid)
    const r = await gateway(d, path, params, body && JSON.stringify(body), undefined, router)
    const code = Number(r.error_code ?? r.errcode ?? r.code ?? 0)
    if (code === 20028 && !attempt) { invalid = d.dfid; continue }
    if (![0, 200].includes(code) || Number(r.status ?? 1) !== 1 || !r.data) {
      const err = Error(kgErrorMessage(code, r)) as Error & { kgCode?: number }
      err.kgCode = code
      throw err
    }
    return r.data
  }
  throw Error('酷狗设备注册失效')
}
export async function kgUserDetail(userid: number, token: string): Promise<Row> {
  // Ensure device is registered first so p.clienttime matches gateway clienttime on the exact second.
  await registered()
  const requestWith = async (path: '/v3/get_my_info' | '/v2/get_my_info') => {
    const now = Math.floor(Date.now() / 1000)
    const p = envelope({ token, clienttime: now }).toUpperCase()
    return kgRequest(path, { plat: 1, userid, token, clienttime: String(now) }, 'usercenter.kugou.com',
      { visit_time: now, usertype: 1, p, userid })
  }
  try {
    return await requestWith('/v3/get_my_info')
  } catch (err) {
    // Live Kugou usercenter may reject /v3/get_my_info with 20006 while /v2/get_my_info accepts the same RSA p envelope.
    const code = (err as { kgCode?: number })?.kgCode
    if (code === 20006 || code === 20010) {
      return await requestWith('/v2/get_my_info')
    }
    throw err
  }
}
export function kgLoginApi(path: string, extra: Row) {
  return kgRequest(path, { plat: 4, srcappid: 2919, ...extra })
}

// NeteaseCrypto.eApiEncrypt uses AES-128-ECB with PKCS padding. WebCrypto
// exposes CBC, whose first block with a zero IV is the ECB block.
export async function eapi(path: string, payload: Row) {
  const uri = path.replace(/^\/eapi\//, '/api/')
  const data = JSON.stringify(payload)
  const digest = Spark.hash('nobody' + uri + 'use' + data + 'md5forencrypt')
  const plain = utf.encode([uri, data, digest].join('-36cd479b6b5-'))
  const key = await crypto.subtle.importKey('raw', utf.encode('e82ckenh8dichen8'), 'AES-CBC', false, ['encrypt'])
  const chunks: Promise<string>[] = []
  // Include the empty final slice for block-aligned messages.
  for (let i = 0; i <= plain.length; i += 16) {
    chunks.push(crypto.subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, key, plain.slice(i, i + 16))
      .then(bytes => hex(new Uint8Array(bytes, 0, 16))))
  }
  return 'params=' + (await Promise.all(chunks)).join('').toUpperCase()
}
