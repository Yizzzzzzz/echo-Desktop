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

export function qqCredentials(c: Fields, d: Fields = {}) {
  const uin = [d.musicid, d.uin, d.qqmusic_uin, d.str_musicid, d.wxuin, c.qqmusic_uin, c.musicid, c.wxuin, c.uin, c.p_uin]
    .map(id => String(id ?? '').trim().replace(/^[o0]+/i, '')).find(id => /^[1-9]\d*$/.test(id))
  const authst = [d.musickey, d.str_musickey, d.key, d.qqmusic_key, d.qm_keyst, c.qqmusic_key, c.qm_keyst, c.musickey]
    .find(key => typeof key === 'string' && /^[^\s;]+$/.test(key) && key !== 'null')
  if (!uin || !authst) throw Error('请先登录 QQ 音乐，缺少有效 musicid 或 musickey')
  const tmeLoginType = c.tmeLoginType || (c.wxuin ? '2' : '1')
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
