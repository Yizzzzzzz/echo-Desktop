import QRCode from 'qrcode'
import type { Fields, Login, PlatformId, PollResult } from './types'
import { desktop, enc, form, json, native, parse, query, request, type RequestOptions, type Row } from './http'
import { avatarUrl, musicProfile, profileText, xmProfile, type Profile } from './accountProfile'
import { biliHeaders, qqHeaders, windows } from './search'
import { kgLoginApi, kgUserDetail, weapi } from './signing'
import { xmGet, xmHeaders } from './ximalaya'

const cookieAttrs = /^(max-age|expires|path|domain|samesite|priority|version|comment|httponly|secure|partitioned)$/i
// A Set-Cookie deletion is Max-Age <= 0 or an Expires in the past; storing
// the placeholder value (e.g. `1&_token=deleted; Max-Age=-1`) would fake a login.
function cookieExpired(line: string) {
  const maxAge = /;\s*max-age\s*=\s*(-?\d+)/i.exec(line)
  if (maxAge) return Number(maxAge[1]) <= 0
  const expires = /;\s*expires\s*=\s*([^;]+)/i.exec(line)
  const at = expires && Date.parse(expires[1].trim())
  return Number.isFinite(at) && (at as number) <= Date.now()
}
export class Session {
  values: Fields = Object.create(null)
  get cookie() { return Object.entries(this.values).map(([k, v]) => k + '=' + v).join('; ') }
  absorb(line: string, fill = false) {
    const [pair] = line.trim().replace(/^cookie:\s*/i, '').split(';')
    const i = pair.indexOf('=')
    if (i <= 0) return
    const key = pair.slice(0, i).trim().replace(/^1%26_token$/, '1&_token')
    if (cookieAttrs.test(key)) return
    const value = pair.slice(i + 1).trim().replace(/^(?:""|'')$/, '')
    if (!value || cookieExpired(line)) delete this.values[key]
    else if (fill && this.values[key]) return
    else if (!/[\r\n]/.test(pair)) this.values[key] = value
  }
  async send(url: string, opts: RequestOptions = {}) {
    const reply = await request(url, { redirect: false, ...opts, headers: { Cookie: this.cookie, ...opts.headers } })
    for (const line of reply.cookies) this.absorb(line)
    if (reply.status < 200 || reply.status >= 400) throw Error('扫码请求 HTTP ' + reply.status)
    return reply
  }
}
// Netease QR `cookie` may be a plain Cookie header or `;`-concatenated
// Set-Cookie entries with attributes. Buffer each pair until the next one so
// a trailing `Max-Age=0`/`Expires=1970` deletes its own cookie instead of
// being split away from it (iOS NeteaseAccountClient.parseQrBodyCookies).
export function parseQrBodyCookies(raw: string): Fields {
  const committed: Fields = {}
  let pendingKey = '', pendingValue = ''
  const flush = () => {
    if (pendingKey && pendingValue) committed[pendingKey] = pendingValue
    pendingKey = pendingValue = ''
  }
  for (const part of String(raw || '').trim().replace(/^cookie:\s*/i, '').split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    const key = part.slice(0, i).trim()
    const value = part.slice(i + 1).trim()
    if (!key) continue
    if (cookieAttrs.test(key)) {
      if (/^max-age$/i.test(key) && Number(value) <= 0) pendingKey = pendingValue = ''
      else if (/^expires$/i.test(key)) {
        const at = Date.parse(value)
        if (Number.isFinite(at) && at <= Date.now()) pendingKey = pendingValue = ''
      }
      continue
    }
    flush()
    const cleanValue = value.replace(/^(?:""|'')$/, '')
    if (cleanValue && !/[\r\n]/.test(part)) {
      pendingKey = key.replace(/^1%26_token$/, '1&_token')
      pendingValue = cleanValue
    }
  }
  flush()
  return committed
}
function success(platform: PlatformId, cookie: string, { nickname, avatar }: Profile): PollResult {
  if (!cookie) throw Error('未返回登录凭据')
  return { status: 'success', account: { platform, cookie, nickname, avatar } }
}
// Optional lookups use the newly confirmed credentials, never the stored account
// or Session.send (a failed lookup must not overwrite the login cookies).
async function completeMusicProfile(data: Row, lookup: () => Promise<Row>): Promise<Profile> {
  const profile = musicProfile(data)
  if (!profile.nickname || !profile.avatar) {
    const detail = await lookup().catch(() => null)
    if (detail) {
      const extra = musicProfile(detail)
      profile.nickname ??= extra.nickname
      profile.avatar ??= extra.avatar
    }
  }
  return profile
}
export function xmStatus(ret: number, msg: string, token: boolean): PollResult['status'] {
  if (ret === 32001) return 'expired'
  if ((ret >= 3001 && ret <= 3008) || [403, 407, 429, 999, 1001].includes(ret)) return 'error'
  if (token) return 'success'
  if (ret === 32000) return 'waiting'
  if (/风控|验证|risk/i.test(msg)) return 'error'
  if (/过期|失效|expired/i.test(msg)) return 'expired'
  return /已扫|确认|scanned/i.test(msg) ? 'scanned' : 'waiting'
}
async function xmLogin(s: Session): Promise<Login> {
  const base = 'https://passport.ximalaya.com/'
  const headers = { ...xmHeaders, Referer: base }
  const r = parse((await s.send(base + 'web/qrCode/gen?level=L', { headers })).body)
  const id = r.qrId || r.qrid
  const image = typeof r.img === 'string' ? r.img.split(',').pop()?.trim() : ''
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id) || !image || ![0, 200].includes(Number(r.ret ?? 0))) throw Error('获取喜马拉雅二维码失败')
  let verifying = false
  return {
    qrImage: 'data:image/png;base64,' + image, async poll() {
      if (!verifying) {
        const root = parse((await s.send(base + 'web/qrCode/check/' + id + '/' + Date.now(), { headers })).body)
        const message = (root.msg || root.message || root.reason || '') + (root.data?.reason || '')
        const status = xmStatus(Number(root.ret), message, !!s.values['1&_token'])
        if (status !== 'success') return { status, message }
        verifying = true
      }
      const { data } = await xmGet('https://www.ximalaya.com/revision/main/getCurrentUser', undefined, Date.now(), false, s.cookie)
      if (!(Number(data?.uid || data?.id) > 0) || data.isLogin === false || data.loggedIn === false || data.isLoginBan) throw Error('喜马拉雅登录验证失败')
      return success('ximalaya', s.cookie, xmProfile(data))
    }
  }
}
async function biliLogin(s: Session): Promise<Login> {
  const base = 'https://passport.bilibili.com/x/passport-login/web/qrcode/'
  const headers = { 'User-Agent': windows, Referer: 'https://passport.bilibili.com/login' }
  const data = parse((await s.send(base + 'generate', { headers })).body)
  const { url, qrcode_key } = data.data || {}
  if (+data.code !== 0 || !url || !qrcode_key) throw Error(data.message || '获取 B 站二维码失败')
  return {
    qrImage: await QRCode.toDataURL(url), async poll() {
      const r = parse((await s.send(base + 'poll?qrcode_key=' + enc(qrcode_key), { headers })).body)
      if (+r.code !== 0) throw Error(r.message || '轮询失败')
      const code = +r.data.code
      if (code === 0) {
        if (!s.values.SESSDATA) throw Error('B 站未返回 SESSDATA')
        const nav = await json('https://api.bilibili.com/x/web-interface/nav', {
          headers: { ...biliHeaders, Cookie: s.cookie }, redirect: false, timeout: 3500
        }).catch(() => null)
        const user = nav && +nav.code === 0 && nav.data?.isLogin !== false ? nav.data : undefined
        return success('bilibili', s.cookie, { nickname: profileText(user?.uname), avatar: avatarUrl(user?.face) })
      }
      if (![86038, 86090, 86101].includes(code)) throw Error(r.data.message || 'B 站扫码状态异常')
      return { status: code === 86038 ? 'expired' : code === 86090 ? 'scanned' : 'waiting', message: r.data.message }
    }
  }
}
async function kgLogin(): Promise<Login> {
  const base = 'https://h5.kugou.com/apps/loginQRCode/html/index.html'
  const d = await kgLoginApi('/v2/qrcode', { appid: 1001, type: 1, qrcode_txt: base + '?appid=1005&' })
  const key = d.qrcode || d.key, start = Date.now()
  if (!key) throw Error('酷狗未返回二维码')
  return {
    qrImage: await QRCode.toDataURL(base + '?qrcode=' + enc(key)), async poll() {
      if (Date.now() - start >= 180000) return { status: 'expired' }
      const r = await kgLoginApi('/v2/get_userinfo_qrcode', { qrcode: key, dev: 'Android' })
      switch (+r.status) {
        case 0: return { status: 'expired' }
        case 1: return { status: 'waiting' }
        case 2: return { status: 'scanned' }
        case 4: {
          if (!(r.userid > 0) || !r.token) throw Error('酷狗登录凭据不完整')
          const profile = await completeMusicProfile(r, () => kgUserDetail(+r.userid, r.token))
          return success('kugou', 'userid=' + r.userid + '; token=' + r.token, profile)
        }
        default: throw Error('酷狗扫码失败 ' + r.status)
      }
    }
  }
}
async function wyLogin(s: Session): Promise<Login> {
  const origin = 'https://music.163.com'
  async function post(path: string, data: Row, extra: Fields = {}) {
    const reply = await s.send(origin + '/weapi/' + path, {
      method: 'POST', body: await weapi(data), headers: {
        ...form,
        Accept: '*/*', 'Accept-Language': 'zh-CN,zh-Hans;q=0.9', 'Cache-Control': 'no-cache', Pragma: 'no-cache',
        Referer: origin + '/', Origin: origin, 'User-Agent': desktop, 'x-os': 'web', 'x-channelsource': 'undefined', 'nm-gcore-status': '1', ...extra
      }
    })
    return { data: parse(reply.body), refresh: reply.headers['x-refresh-token'] }
  }
  const common = { type: 1, noCheckToken: true }
  const { data } = await post('login/qrcode/unikey', common)
  const key = data.unikey
  if (+data.code !== 200 || !key) throw Error(data.message || '网易云二维码获取失败')
  // Mobile's no-device-snapshot fallback. No remote device SDK in the PC WebView.
  const chainId = 'v1_unknown-' + (100000 + Math.floor(Math.random() * 900000)) + '_web_login_' + Date.now()
  const url = origin + '/st/platform/scanlogin?' + query({ codekey: key, chainId, hdw_device: 'web', hdw_appid: 'web', hitExp: 1 })
  return {
    qrImage: await QRCode.toDataURL(url), async poll() {
      const { data: r, refresh } = await post('login/qrcode/client/login', { ...common, key, ydDeviceToken: '' },
        { 'x-loginmethod': 'QrCode', 'x-login-chain-id': chainId })
      switch (+r.code) {
        case 800: return { status: 'expired', message: r.message }
        case 801: return { status: 'waiting', message: r.message }
        case 802: return { status: 'scanned', message: r.message }
        case 803: break
        default: throw Error(r.message || '网易云扫码状态异常 ' + r.code)
      }
      for (const [key, value] of Object.entries(parseQrBodyCookies(r.cookie || r.data?.cookie || '')))
        s.values[key] ||= value
      if (refresh) s.values.MUSIC_U ||= refresh
      s.values.os ||= 'pc'
      s.values.appver ||= '8.10.35'
      const confirmed = { ...s.values }
      const csrf = s.values.__csrf
      const verify = await post('w/nuser/account/get' + (csrf ? '?csrf_token=' + enc(csrf) : ''),
        { noCheckToken: true, ...(csrf ? { csrf_token: csrf } : {}) }).catch(() => null)
      s.values = { ...confirmed, ...s.values }
      if (!s.values.MUSIC_U) throw Error('网易云未返回 MUSIC_U')
      const profile = verify?.data.profile
      return success('netease', s.cookie, { nickname: profileText(profile?.nickname), avatar: avatarUrl(profile?.avatarUrl) })
    }
  }
}
export function hash33(s: string, seed = 0) {
  for (let i = 0; i < s.length; i++) seed = (seed * 33 + s.charCodeAt(i)) | 0
  return seed & 0x7fffffff
}
async function qqLogin(s: Session): Promise<Login> {
  const base = 'https://ssl.ptlogin2.qq.com/ptqr', aid = '716027609', client = '100497308'
  const headers = { 'User-Agent': windows, Referer: 'https://xui.ptlogin2.qq.com/' }
  const tail = '&daid=383&pt_3rd_aid=' + client
  const reply = await s.send(base + 'show?appid=' + aid + '&e=2&l=M&s=3&d=72&v=4&t=' + Math.random() + tail, { headers, binary: true })
  const sig = s.values.qrsig
  if (!sig || !reply.body) throw Error('QQ 二维码缺少 qrsig 或图片')
  return {
    qrImage: 'data:image/png;base64,' + reply.body, async poll() {
      const url = base + 'login?u1=' + enc('https://graph.qq.com/oauth2.0/login_jump') + '&ptqrtoken=' + hash33(sig) +
        '&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-' + Date.now() +
        '&js_ver=20102616&js_type=1&login_sig=&pt_uistyle=40&aid=' + aid + tail + '&'
      const r = await s.send(url, { headers: { ...headers, Cookie: 'qrsig=' + sig } })
      const args = Array.from(r.body.matchAll(/'([^']*)'/g), m => m[1])
      const code = Number(args[0])
      if (code === 66 || code === 67 || code === 65) return { status: code === 66 ? 'waiting' : code === 67 ? 'scanned' : 'expired' }
      if (code !== 0 || !args[2]) throw Error(args[4] || 'QQ 扫码失败')
      const redirect = new URL(args[2])
      if (redirect.protocol !== 'https:' || !/(^|\.)qq\.com$/.test(redirect.hostname)) throw Error('QQ 登录跳转地址无效')
      await s.send(redirect.href, { headers: { 'User-Agent': windows } })
      const skey = s.values.p_skey || s.values.skey
      if (!skey) throw Error('QQ 登录未返回 skey')
      const oauth = 'https://graph.qq.com/oauth2.0/'
      const redirect_uri = 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'
      const params = { response_type: 'code', client_id: client, redirect_uri }
      const auth = await s.send(oauth + 'authorize', {
        method: 'POST', headers: {
          ...form, 'User-Agent': windows, Origin: 'https://graph.qq.com',
          Referer: oauth + 'show?which=Login&display=pc&' + query(params)
        }, body: query({
          ...params, scope: 'all', state: 'state', switch: '',
          from_ptlogin: 1, src: 1, update_auth: 1, openapi: '1010_1030', g_tk: hash33(skey, 5381), auth_time: Date.now(), ui: crypto.randomUUID()
        })
      })
      const token = new URL(auth.headers.location || oauth).searchParams.get('code')
      if (!token) throw Error('QQ OAuth 授权未返回 code')
      const exchange = await s.send('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST', headers: {
          'User-Agent': windows, Referer: 'https://y.qq.com/', Origin: 'https://y.qq.com', 'Content-Type': 'application/json; charset=utf-8'
        },
        body: JSON.stringify({ comm: { g_tk: 5381, platform: 'yqq', ct: 24, cv: 0 }, req: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code: token } } })
      })
      const root = parse(exchange.body), d = root.req?.data || {}
      const id = d.musicid || d.uin || d.qqmusic_uin || d.str_musicid
      const key = d.musickey || d.key || d.qqmusic_key || d.qm_keyst
      if (+root.code !== 0 || +root.req?.code !== 0 || !(id > 0) || !key) throw Error('QQ音乐授权失败')
      Object.assign(s.values, { qqmusic_uin: id, qqmusic_key: key, qm_keyst: key })
      const profile = await completeMusicProfile(d, async () => {
        const comm = { g_tk: 5381, platform: 'yqq', ct: 24, cv: 4747474, uin: String(id), authst: key, tmeLoginType: s.values.tmeLoginType || '1' }
        const req = { module: 'music.UserInfo.userInfoServer', method: 'GetLoginUserInfo', param: {} }
        const info = await json('https://u.y.qq.com/cgi-bin/musicu.fcg', {
          method: 'POST', body: JSON.stringify({ comm, req }), redirect: false, timeout: 3500,
          headers: { ...qqHeaders, 'Content-Type': 'application/json; charset=utf-8', Cookie: s.cookie }
        })
        return +info.code === 0 && +info.req?.code === 0 ? info.req.data : null
      })
      profile.nickname ??= profileText(args[5])
      return success('qq', s.cookie, profile)
    }
  }
}
const generations = new Map<PlatformId, number>()
export async function startQrLogin(platform: PlatformId): Promise<Login> {
  if (!native()) throw Error('网页预览无法读取登录 Cookie，请使用桌面端扫码')
  const fn = ({ bilibili: biliLogin, ximalaya: xmLogin, kugou: kgLogin, qq: qqLogin, netease: wyLogin } as Partial<Record<PlatformId, (s: Session) => Promise<Login>>>)[platform]
  if (!fn) throw Error('该平台不支持扫码登录')
  const generation = (generations.get(platform) || 0) + 1
  generations.set(platform, generation)
  const session = await fn(new Session())
  let terminal: PollResult | undefined, running: Promise<PollResult> | undefined
  return {
    qrImage: session.qrImage, poll() {
      if (generations.get(platform) !== generation) return Promise.resolve({ status: 'expired' as const })
      if (terminal) return Promise.resolve(terminal)
      return running ??= session.poll().then((r): PollResult => {
        if (generations.get(platform) !== generation) return { status: 'expired' }
        if (r.status === 'success' || r.status === 'expired') terminal = r
        return r
      }).catch((e): PollResult => ({ status: 'error', message: String(e) })).finally(() => { running = undefined })
    }
  }
}
