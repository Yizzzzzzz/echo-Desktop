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
async function gateway(d: Device, path: string, extra: Row, body?: string, digest?: string) {
  const clienttime = String(Math.floor(Date.now() / 1000))
  const params: Row = { dfid: d.dfid, uuid: '-', mid: d.mid, appid: '1005', clientver: '20489', clienttime, ...extra }
  params.signature = kgSignature(params, body ? 'OIlwieks28dk2k092lksi2UIkp' : 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt', body, !body)
  const headers = {
    'x-router': digest ? 'userservice.kugou.com' : body ? 'usercenter.kugou.com' : 'login-user.kugou.com',
    dfid: d.dfid, mid: d.mid, clienttime,
    'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi', 'kg-rc': '1', 'kg-rec': '1', 'kg-thash': '5d816a0',
    'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
    ...(body ? { 'Content-Type': digest ? 'application/x-www-form-urlencoded' : 'application/json' } : {})
  }
  const r = await request('https://gateway.kugou.com' + path + '?' + query(params), {
    headers, body, binary: !!digest, method: body ? 'POST' : 'GET', redirect: false,
    timeout: path === '/v3/get_my_info' ? 3500 : path.includes('userinfo') ? 10000 : 20000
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
export async function kgUserDetail(userid: number, token: string): Promise<Row> {
  const d = loadJSON<Device | null>('kg.device', null)
  if (!d) return {}
  const now = Math.floor(Date.now() / 1000)
  const p = envelope({ token, clienttime: now }).toUpperCase()
  const body = JSON.stringify({ visit_time: now, usertype: 1, p, userid })
  const r = await gateway(d, '/v3/get_my_info', { plat: 1, userid, token }, body)
  const code = Number(r.error_code ?? r.errcode ?? r.code ?? 0)
  return [0, 200].includes(code) && Number(r.status ?? 1) === 1 ? r.data || {} : {}
}
export async function kgLoginApi(path: string, extra: Row): Promise<Row> {
  const d = loadJSON('kg.device', device())
  for (let attempt = 0; attempt < 2; attempt++) {
    if (d.dfid === '-') await register(d)
    const r = await gateway(d, path, { plat: 4, srcappid: 2919, ...extra })
    const code = Number(r.error_code ?? r.errcode ?? r.code ?? 0)
    if (code === 20028 && !attempt) { d.dfid = '-'; continue }
    if (![0, 200].includes(code) || Number(r.status ?? 1) !== 1 || !r.data) throw Error(r.error_msg || '酷狗扫码失败 ' + code)
    return r.data
  }
  throw Error('酷狗设备注册失效')
}
