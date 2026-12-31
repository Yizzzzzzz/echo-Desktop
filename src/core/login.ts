import { cookieHeader, qqCredentials, wyAgent } from './credentials'
import { qqAccount } from './accountPlaylists'
import { invoke } from '@tauri-apps/api/core'
import { saveAccount } from './store'
import QRCode from 'qrcode'
import type { Fields, Login, PlatformId, PollResult } from './types'
import { enc, form, json, native, parse, query, request, type RequestOptions, type Row } from './http'
import { avatarUrl, musicProfile, profileText, xmProfile, type Profile } from './accountProfile'
import { biliHeaders, qqHeaders, windows } from './credentials'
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
  get cookie() { return cookieHeader(this.values) }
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
  async send(url: string, opts: RequestOptions & { preserveCookies?: boolean } = {}) {
    const { preserveCookies, ...reqOpts } = opts
    const headers: Fields = { ...(this.cookie ? { Cookie: this.cookie } : {}), ...reqOpts.headers }
    const reply = await request(url, { redirect: false, ...reqOpts, headers })
    // Collect per-response updates so a valid Set-Cookie for one domain (e.g. graph.qq.com)
    // is never wiped by a sibling clearing Set-Cookie for another domain (e.g. ptlogin2.qq.com).
    const set: Fields = Object.create(null)
    const removed = new Set<string>()
    for (const raw of reply.cookies) {
      for (const line of raw.split(/,\s*(?=[^=;,\s]+=)/)) {
        const [pair] = line.trim().replace(/^cookie:\s*/i, '').split(';')
        const i = pair.indexOf('=')
        if (i <= 0) continue
        const key = pair.slice(0, i).trim().replace(/^1%26_token$/, '1&_token')
        if (cookieAttrs.test(key)) continue
        const value = pair.slice(i + 1).trim().replace(/^(?:""|'')$/, '')
        if (!value || cookieExpired(line)) {
          if (!(key in set)) removed.add(key)
        } else if (!/[\r\n]/.test(pair)) {
          removed.delete(key)
          set[key] = value
        }
      }
    }
    if (!preserveCookies) {
      for (const key of removed) delete this.values[key]
    }
    for (const [key, value] of Object.entries(set)) this.values[key] = value
    if (reply.status < 200 || reply.status >= 400) throw Error('扫码请求 HTTP ' + reply.status)
    return reply
  }
}
// Netease QR `cookie` may be a plain Cookie header or `;`-concatenated
// Set-Cookie entries with attributes. Buffer each pair until the next one so
// a trailing `Max-Age=0`/`Expires=1970` deletes its own cookie instead of
// being split away from it (iOS NeteaseAccountClient.parseQrBodyCookies).
export function parseQrBodyCookies(raw: string): Fields {
  const session = new Session()
  let pending = ''
  for (const pair of String(raw || '').trim().replace(/^cookie:\s*/i, '').split(/;|,\s*(?=[^=;,\s]+=)/)) {
    const name = pair.split('=', 1)[0].trim()
    if (!name || !pair.includes('=') || cookieAttrs.test(name)) {
      pending += ';' + pair
    } else {
      if (pending) session.absorb(pending)
      pending = pair
    }
  }
  if (pending) session.absorb(pending)
  return { ...session.values }
}
function success(platform: PlatformId, cookie: string, { nickname, avatar }: Profile): PollResult {
  if (!cookie) throw Error('未返回登录凭据')
  const result: PollResult = { status: 'success', account: { platform, cookie, nickname, avatar } }
  if (!nickname || !avatar) result.message = '已取得登录凭据，平台未返回完整用户名或头像，请刷新账号资料'
  return result
}
// Optional lookups use the newly confirmed credentials, never the stored account
// or Session.send (a failed lookup must not overwrite the login cookies).
async function completeMusicProfile(data: Row, lookup: () => Promise<Row>): Promise<Profile> {
  const profile = musicProfile(data)
  if (!profile.nickname || !profile.avatar) {
    const detail = await lookup()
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
        if (status !== 'success') return { status, message: message || (status === 'error' ? '喜马拉雅扫码受限 ' + root.ret : undefined) }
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
  const headers = { 'User-Agent': windows, Referer: 'https://passport.bilibili.com/login',
    Accept: 'application/json, text/plain, */*', 'Accept-Language': 'zh-CN,zh-Hans;q=0.9', 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
  const data = parse((await s.send(base + 'generate', { headers })).body)
  const { url, qrcode_key } = data.data || {}
  if (+data.code !== 0 || !url || !qrcode_key) throw Error(data.message || '获取 B 站二维码失败')
  return {
    qrImage: await QRCode.toDataURL(url), async poll() {
      const r = parse((await s.send(base + 'poll?qrcode_key=' + enc(qrcode_key), { headers })).body)
      if (+r.code !== 0) throw Error(r.message || '轮询失败')
      if (r.data?.code == null) throw Error('B 站轮询缺少状态码')
      const code = +r.data.code
      if (code === 0) {
        if (!s.values.SESSDATA) throw Error('B 站未返回 SESSDATA')
        let warning: string | undefined
        const nav = await json('https://api.bilibili.com/x/web-interface/nav', {
          headers: { ...biliHeaders, Cookie: s.cookie }, redirect: false, timeout: 3500
        }).catch(e => { warning = 'B 站已返回凭据，但资料读取失败 ' + String(e); return null })
        if (nav && (+nav.code !== 0 || !nav.data?.isLogin || !(nav.data?.mid > 0))) throw Error(nav.message || 'B 站账号验证失败')
        const user = nav && +nav.code === 0 && nav.data?.isLogin !== false ? nav.data : undefined
        const result = success('bilibili', s.cookie, { nickname: profileText(user?.uname), avatar: avatarUrl(user?.face) })
        if (warning) result.message = warning
        return result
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
  let confirmed: Row | undefined
  return {
    qrImage: await QRCode.toDataURL(base + '?qrcode=' + enc(key)), async poll() {
      if (Date.now() - start >= 180000) return { status: 'expired' }
      const r = confirmed || await kgLoginApi('/v2/get_userinfo_qrcode', { qrcode: key, dev: 'Android' })
      switch (+r.status) {
        case 0: return { status: 'expired' }
        case 1: return { status: 'waiting' }
        case 2: return { status: 'scanned' }
        case 4: {
          if (!(r.userid > 0) || !r.token) throw Error('酷狗登录凭据不完整')
          confirmed = r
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
        Referer: origin + '/', Origin: origin, 'User-Agent': wyAgent, 'x-os': 'web', 'x-channelsource': 'undefined', 'nm-gcore-status': '1', ...extra
      }
    })
    return { data: parse(reply.body), refresh: reply.headers['x-refresh-token']?.trim() }
  }
  const common = { type: 1, noCheckToken: true }
  const { data } = await post('login/qrcode/unikey', common)
  const key = profileText(data.unikey)
  if (+data.code !== 200 || !key) throw Error(data.message || '网易云二维码获取失败')
  let ydDeviceToken = '', warning = ''
  try {
    const snapshot = parse(await invoke<string>('netease_device'))
    if (typeof snapshot.token === 'string') ydDeviceToken = snapshot.token
    for (const [k, v] of Object.entries(parseQrBodyCookies(snapshot.cookies))) {
      if (!/^(MUSIC_|__csrf)/i.test(k)) s.values[k] ||= v
    }
    if (!ydDeviceToken) warning = '网易云未返回设备令牌'
  } catch { warning = '网易云设备服务不可用' }
  const device = s.values.sDeviceId || 'unknown-' + Math.floor(Math.random() * 1000000)
  const chainId = 'v1_' + device + '_web_login_' + Date.now()
  const url = origin + '/st/platform/scanlogin?' + query({ codekey: key, chainId, hdw_device: 'web', hdw_appid: 'web', hitExp: 1 })
  let confirmed: Fields | undefined
  return {
    qrImage: await QRCode.toDataURL(url), async poll() {
      if (!confirmed) {
        const { data: r, refresh } = await post('login/qrcode/client/login', { ...common, key, ydDeviceToken },
          { 'x-loginmethod': 'QrCode', 'x-login-chain-id': chainId })
        const message = r.message || r.msg
        switch (+r.code) {
          case 800: return { status: 'expired', message }
          case 801: return { status: 'waiting', message }
          case 802: return { status: 'scanned', message }
          case 803: break
          default: throw Error('网易云扫码失败 ' + r.code + ' ' + (message || '') + ' ' + warning)
        }
        const body = parseQrBodyCookies(profileText(r.cookie, r.data?.cookie) || '')
        for (const [name, value] of Object.entries(body)) s.values[name] ||= value
        if (refresh && !/[;\r\n]/.test(refresh)) s.values.MUSIC_U ||= refresh
        s.values.os ||= 'pc'
        s.values.appver ||= '8.10.35'
        confirmed = { ...s.values }
      }
      // Retry verification with the confirmed jar. A QR code is single-use.
      s.values = { ...confirmed }
      const csrf = s.values.__csrf
      const { data: verify } = await post('w/nuser/account/get' + (csrf ? '?csrf_token=' + enc(csrf) : ''),
        { noCheckToken: true, ...(csrf ? { csrf_token: csrf } : {}) })
      if (+verify.code === 200 && !s.values.MUSIC_U && confirmed.MUSIC_U) s.values.MUSIC_U = confirmed.MUSIC_U
      if (!s.values.MUSIC_U && !confirmed.MUSIC_U) throw Error('网易云扫码已确认，但未取得有效 MUSIC_U，请重新扫码')
      const profile = verify.profile
      if (+verify.code !== 200 || !(verify.account?.id > 0 || profile?.userId > 0))
        throw Error('网易云账号验证失败 ' + verify.code + ' ' + (verify.message || verify.msg || '请重新扫码'))
      return success('netease', s.cookie, { nickname: profileText(profile?.nickname), avatar: avatarUrl(profile?.avatarUrl) })
    }
  }
}
export function hash33(s: string, seed = 0) {
  for (let i = 0; i < s.length; i++) seed = (seed * 33 + s.charCodeAt(i)) | 0
  return seed & 0x7fffffff
}
const wxAppId = 'wx48db31d50e334801'
function extractOAuthCode(location?: string, body?: string): string | undefined {
  const candidates = [location, body].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  for (const raw of candidates) {
    try {
      const parsed = new URL(raw, 'https://graph.qq.com/oauth2.0/')
      const code = parsed.searchParams.get('code')?.trim()
      if (code) return code
    } catch { /* fall through to regex */ }
    const m = /[?&]code=([^&#"'\\s]+)/.exec(raw)
    if (m?.[1]) {
      try { return decodeURIComponent(m[1]) } catch { return m[1] }
    }
  }
  return undefined
}
async function qqExchange(s: Session, token: string, wx: boolean, fallback?: string): Promise<() => Promise<PollResult>> {
  const channelLabel = wx ? '微信' : 'QQ'
  const exchange = await s.send('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST', preserveCookies: true, headers: {
      'User-Agent': windows, Referer: 'https://y.qq.com/', Origin: 'https://y.qq.com', 'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({ comm: { g_tk: 5381, platform: 'yqq', ct: 24, cv: 0, ...(wx ? { tmeAppID: 'qqmusic' } : {}) },
      req: wx ? { module: 'music.login.LoginServer', method: 'Login', param: { strAppid: wxAppId, code: token, loginMode: 2 } }
        : { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code: token } } })
  })
  const root = parse(exchange.body, 'https://u.y.qq.com/'), d = root.req?.data || {}
  const rootCode = Number(root.code ?? 0)
  const reqCode = root.req?.code == null ? -1 : Number(root.req.code)
  if (rootCode !== 0 || reqCode !== 0) {
    const detail = profileText(root.req?.msg, root.req?.message, d.errMsg, d.errtip, d.errTip2, root.message, root.msg)
    throw Error(`QQ 音乐${channelLabel}换票失败 (code=${reqCode !== 0 ? reqCode : rootCode})${detail ? '：' + detail : ''}`)
  }
  const extraCookies: Fields = { ...s.values, tmeLoginType: wx ? '2' : '1' }
  if (wx) {
    const wxOpenId = profileText(d.openid)
    const wxUnionId = profileText(d.unionid)
    const wxRefresh = profileText(d.refresh_token)
    const euin = profileText(d.encryptUin, d.euin)
    if (wxOpenId) extraCookies.wxopenid = wxOpenId
    if (wxUnionId) extraCookies.wxunionid = wxUnionId
    if (wxRefresh) extraCookies.wxrefresh_token = wxRefresh
    if (euin) extraCookies.euin = euin
  }
  s.values = qqCredentials(extraCookies, d).values
  const login = musicProfile(d)
  return async () => {
    const api = qqAccount({ ...qqHeaders, Cookie: s.cookie })
    const info = await api.request('music.UserInfo.userInfoServer', 'GetLoginUserInfo', {})
    const profile = musicProfile(info)
    profile.nickname ??= login.nickname || profileText(fallback)
    profile.avatar ??= login.avatar
    return success('qq', s.cookie, profile)
  }
}
async function wxLogin(s: Session): Promise<Login> {
  const base = 'https://open.weixin.qq.com/'
  const page = await s.send(base + 'connect/qrconnect?' + query({
    appid: wxAppId, scope: 'snsapi_login', state: 'state',
    redirect_uri: 'https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/'
  }), { headers: { 'User-Agent': windows, Referer: 'https://y.qq.com/' }, preserveCookies: true })
  const uuid = /\/connect\/qrcode\/([\w-]+)/.exec(page.body)?.[1] || /uuid=([\w-]+)/.exec(page.body)?.[1]
  if (!uuid) throw Error('QQ 音乐微信扫码未返回 uuid')
  let scanned = false, verify: (() => Promise<PollResult>) | undefined
  return {
    qrImage: await QRCode.toDataURL(base + 'connect/confirm?uuid=' + uuid), async poll() {
      if (verify) return verify()
      let body: string
      try {
        const res = await s.send('https://lp.open.weixin.qq.com/connect/l/qrconnect?' +
          query({ uuid, _: Date.now(), ...(scanned ? { last: 404 } : {}) }),
          { headers: { 'User-Agent': windows, Referer: base }, timeout: 35000, preserveCookies: true })
        body = res.body
      } catch (e) {
        if (/超时|timeout|timed out/i.test(String(e))) {
          return { status: scanned ? 'scanned' : 'waiting' }
        }
        throw e
      }
      const code = /wx_errcode\s*=\s*(\d+)/.exec(body)?.[1]
      switch (code) {
        case '408': return { status: 'waiting' }
        case '404': scanned = true; return { status: 'scanned' }
        case '402': return { status: 'expired' }
        case '403': return { status: 'expired', message: '已取消微信登录' }
        case '405': {
          const token = /wx_code\s*=\s*['"]([^'"]+)['"]/.exec(body)?.[1]
          if (!token) throw Error('微信扫码已确认但未返回授权码，请刷新二维码重试')
          verify = await qqExchange(s, token, true)
          return verify()
        }
        default: throw Error('微信扫码状态异常 (code=' + (code || '空') + ')')
      }
    }
  }
}
async function qqLogin(s: Session): Promise<Login> {
  const base = 'https://ssl.ptlogin2.qq.com/ptqr', aid = '716027609', client = '100497308'
  const headers = { 'User-Agent': windows, Referer: 'https://xui.ptlogin2.qq.com/' }
  const tail = '&daid=383&pt_3rd_aid=' + client
  const reply = await s.send(base + 'show?appid=' + aid + '&e=2&l=M&s=3&d=72&v=4&t=' + Math.random() + tail, { headers, binary: true, preserveCookies: true })
  const sig = s.values.qrsig
  if (!sig || !reply.body) throw Error('QQ 二维码缺少 qrsig 或图片')
  let verify: (() => Promise<PollResult>) | undefined
  return {
    qrImage: 'data:image/png;base64,' + reply.body, async poll() {
      if (verify) return verify()
      const url = base + 'login?u1=' + enc('https://graph.qq.com/oauth2.0/login_jump') + '&ptqrtoken=' + hash33(sig) +
        '&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-' + Date.now() +
        '&js_ver=20102616&js_type=1&login_sig=&pt_uistyle=40&aid=' + aid + tail + '&'
      const r = await s.send(url, { headers: { ...headers, Cookie: 'qrsig=' + sig }, preserveCookies: true })
      const callback = /\bptuiCB\s*\(/.exec(r.body)
      if (!callback) throw Error('无法解析 QQ 扫码响应')
      const args = Array.from(r.body.slice(callback.index).matchAll(/'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g),
        m => (m[1] ?? m[2]).replace(/\\(['"\\/])/g, '$1'))
      if (!/^\d+$/.test(args[0])) throw Error('QQ 扫码缺少状态码')
      const code = Number(args[0])
      if (code === 66 || code === 67 || code === 65) return { status: code === 66 ? 'waiting' : code === 67 ? 'scanned' : 'expired' }
      if (code === 68) return { status: 'expired', message: args[4] || '已取消 QQ 登录' }
      if (code !== 0 || !args[2]) throw Error('QQ 扫码失败 (code=' + code + ') ' + (args[4] || '缺少跳转地址'))
      let nextUrl = new URL(args[2])
      for (let hop = 0; hop < 3; hop++) {
        if (nextUrl.protocol !== 'https:' || !/(^|\.)qq\.com$/.test(nextUrl.hostname)) throw Error('QQ 登录跳转地址无效')
        const sigReply = await s.send(nextUrl.href, { headers: { 'User-Agent': windows }, preserveCookies: true })
        if (s.values.p_skey || s.values.skey) break
        const loc = sigReply.headers.location || sigReply.headers.Location
        if (sigReply.status >= 300 && sigReply.status < 400 && loc) {
          nextUrl = new URL(loc, nextUrl.href)
          continue
        }
        break
      }
      const skey = s.values.p_skey || s.values.skey
      if (!skey) throw Error('QQ 登录 check_sig 阶段未返回 p_skey/skey，请重新扫码')
      const oauth = 'https://graph.qq.com/oauth2.0/'
      const redirect_uri = 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'
      const params = { response_type: 'code', client_id: client, redirect_uri }
      const auth = await s.send(oauth + 'authorize', {
        method: 'POST', preserveCookies: true, headers: {
          ...form, 'User-Agent': windows, Origin: 'https://graph.qq.com',
          Referer: oauth + 'show?which=Login&display=pc&' + query(params)
        }, body: query({
          ...params, scope: 'all', state: 'state', switch: '',
          from_ptlogin: 1, src: 1, update_auth: 1, openapi: '1010_1030', g_tk: hash33(skey, 5381), auth_time: Date.now(), ui: crypto.randomUUID()
        })
      })
      const loc = auth.headers.location || auth.headers.Location
      const token = extractOAuthCode(loc, auth.status === 200 ? auth.body : undefined)
      if (!token) throw Error('QQ OAuth 授权未返回 code（HTTP ' + auth.status + (loc ? '，已返回跳转但无 code' : '，无 Location 跳转') + '），请重新扫码')
      verify = await qqExchange(s, token, false, args[5])
      return verify()
    }
  }
}
const generations = new Map<PlatformId, number>()
export async function startQrLogin(platform: PlatformId, options: { persist?: boolean, qqChannel?: 'qq' | 'wechat' } = {}): Promise<Login> {
  if (!native()) throw Error('网页预览无法读取登录 Cookie，请使用桌面端扫码')
  const fn = ({ bilibili: biliLogin, ximalaya: xmLogin, kugou: kgLogin, qq: options.qqChannel === 'wechat' ? wxLogin : qqLogin, netease: wyLogin } as Partial<Record<PlatformId, (s: Session) => Promise<Login>>>)[platform]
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
        // The existing modal owns persistence after its cancellation check.
        // Non-UI consumers can opt into the same write here.
        if (r.status === 'success' && r.account && options.persist) saveAccount(r.account)
        if (r.status === 'success' || r.status === 'expired') terminal = r
        return r
      }).catch((e): PollResult => ({ status: 'error', message: String(e) })).finally(() => { running = undefined })
    }
  }
}
