import type { Fields, PlatformId } from './types'
import { cookie } from './store'
import { desktop } from './http'

export const windows = desktop.replace('Macintosh; Intel Mac OS X 10_15_7', 'Windows NT 10.0; Win64; x64')
export const wyAgent = desktop.replace('124.0', '149.0') + ' Edg/149.0.0.0'

export function cookieFields(header: string): Fields {
  const result: Fields = Object.create(null)
  for (const pair of header.trim().replace(/^cookie:\s*/i, '').split(';')) {
    const i = pair.indexOf('=')
    if (i < 1 || /[\r\n]/.test(pair)) continue
    const key = pair.slice(0, i).trim().replace(/^1%26_token$/, '1&_token')
    const value = pair.slice(i + 1).trim()
    if (key && value) result[key] = value
  }
  return result
}
export const cookieHeader = (fields: Fields) => Object.entries(fields).map(([k, v]) => k + '=' + v).join('; ')

function numericUin(raw: unknown) {
  if (typeof raw !== 'string' && !Number.isSafeInteger(raw)) return
  const id = String(raw).trim().replace(/^o?0*/i, '')
  if (/^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n) return id
}

export function qqCredentials(c: Fields, exchange?: Record<string, unknown>) {
  // iOS resolves a fresh exchange from the response first. Restored cookies
  // use the account UIN before secondary WeChat / legacy musicid fields.
  const ids = exchange
    ? [exchange.musicid, exchange.uin, exchange.qqmusic_uin, exchange.str_musicid, exchange.wxuin,
        c.qqmusic_uin, c.musicid, c.wxuin, c.uin, c.p_uin]
    : [c.qqmusic_uin, c.uin, c.p_uin, c.wxuin, c.musicid]
  const uin = ids.map(numericUin).find(Boolean)
  const authst = [exchange?.musickey, exchange?.key, exchange?.qqmusic_key, exchange?.qm_keyst,
    c.qqmusic_key, c.qm_keyst, c.musickey, exchange?.str_musickey]
    .map(key => typeof key === 'string' ? key.trim() : '').find(key => /^[^\s;]+$/.test(key) && !/^null$/i.test(key))
  if (!uin || !authst) {
    const missing = [!uin && 'musicid/uin', !authst && 'musickey/qqmusic_key/qm_keyst'].filter(Boolean).join('、')
    throw Error(`QQ 音乐${exchange ? '换票' : '登录凭据'}缺少有效 ${missing}，请重新登录`)
  }
  const tmeLoginType = /^[12]$/.test(c.tmeLoginType) ? c.tmeLoginType : (c.wxuin ? '2' : '1')
  const values = { ...c, uin: 'o' + uin, qqmusic_uin: uin, qqmusic_key: authst, qm_keyst: authst, tmeLoginType }
  return { uin, authst, tmeLoginType, values }
}
export function kgCredentials(header: string) {
  const { userid, token } = cookieFields(header)
  if (!Number.isSafeInteger(+userid) || !(+userid > 0) || !token) throw Error('请先登录酷狗，缺少 userid 或 token')
  return { userid: +userid, token }
}
export function accountGuard(platform: PlatformId) {
  const auth = cookie(platform)
  if (!auth.trim()) throw Error('请先登录该平台')
  return { auth, check() {
    if (cookie(platform) !== auth) throw Error('账号已切换，请重新加载')
  } }
}

export const qqHeaders = {
  'User-Agent': desktop, Referer: 'https://y.qq.com/', Origin: 'https://y.qq.com',
  Accept: 'application/json, text/plain, */*', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
}

export const biliHeaders = { 'User-Agent': windows, Accept: 'application/json, text/plain, */*', Referer: 'https://www.bilibili.com', Origin: 'https://www.bilibili.com' }
