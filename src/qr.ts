import QRCode from 'qrcode'
import SparkMD5 from 'spark-md5'
import { cookieHeader, getJson, mergeCookies, parseCookieHeader, parseSetCookies, platformHeaders, postForm, postJson, readJson, request } from './http'
import type { Reply } from './http'
import type { Fields, QrPlatform } from './types'
import { hash33, xmSign, xmState, type QrState } from './protocol'
import { message } from './utils'

export interface Session { key: string; jar: Fields }
export interface Poll {
  state: QrState
  cookie?: string
  nickname?: string
  message?: string
}

const xm = 'https://passport.ximalaya.com/web/qrCode/'
const bili = 'https://passport.bilibili.com/x/passport-login/web/qrcode/'
const netease = 'https://music.163.com/api/login/qrcode/'
const h5 = 'https://h5.kugou.com/apps/loginQRCode/html/index.html'
const pt = 'https://ssl.ptlogin2.qq.com/'
const graph = 'https://graph.qq.com/oauth2.0/'
const third = '100497308'
const appid = '716027609'
const qqCommon = { daid: '383', pt_3rd_aid: third }
const qqRedirect = 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'
const referrers = {
  bilibili: 'https://passport.bilibili.com/login', qq: 'https://xui.ptlogin2.qq.com/',
  ximalaya: 'https://passport.ximalaya.com/', netease: 'https://music.163.com/', kugou: h5,
}

function take(session: Session, reply: Reply) {
  const fresh = parseSetCookies(reply.setCookies)
  session.jar = mergeCookies(session.jar, fresh)
  return fresh
}

async function qrGet(p: QrPlatform, session: Session, url: string, extra: Fields = {}) {
  const headers = platformHeaders(p, cookieHeader(session.jar))
  delete headers.Origin
  const res = await request(url, { headers: { ...headers, Referer: referrers[p], ...extra }, timeoutMs: 10000 })
  const fresh = take(session, res)
  return { res, fresh }
}

async function kgSession(session: Session) {
  const options: Fields = session.key
    ? { appid: '1005', dev: 'Android', qrcode: session.key }
    : { appid: '1001', type: '1', qrcode_txt: h5 + '?appid=1005&' }
  const key = 'echo.kg.mid'
  const mid = localStorage.getItem(key) || BigInt('0x' + SparkMD5.hash(crypto.randomUUID())).toString()
  localStorage.setItem(key, mid)
  const params = {
    mid, dfid: '-', uuid: '-', clientver: '20489', clienttime: String(Math.floor(Date.now() / 1000)),
    srcappid: '2919', plat: '4', ...options,
  }
  const salt = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt'
  const sorted = Object.entries(params).map(pair => pair.join('=')).sort().join('')
  const signature = SparkMD5.hash(salt + sorted + salt)
  const path = session.key ? 'get_userinfo_qrcode' : 'qrcode'
  const { res } = await qrGet('kugou', session, 'https://gateway.kugou.com/v2/' + path + '?' +
    new URLSearchParams({ ...params, signature }), {
    'x-router': 'login-user.kugou.com', 'kg-rc': '1',
    'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
  })
  const root = readJson(res)
  if (!root.data || Number(root.error_code || 0)) throw new Error('酷狗登录服务暂不可用')
  return root.data
}

export async function createQr(platform: QrPlatform) {
  const session: Session = { key: '', jar: {} }
  let image = ''
  let content = ''
  if (platform === 'kugou') {
    const data = await kgSession(session)
    session.key = data.qrcode || data.key
    content = h5 + '?qrcode=' + encodeURIComponent(session.key)
  } else if (platform === 'qq') {
    const query = new URLSearchParams({
      appid, ...qqCommon, e: '2', l: 'M', s: '3', d: '72', v: '4', t: String(Math.random()),
    })
    const { res } = await qrGet(platform, session, pt + 'ptqrshow?' + query)
    session.key = session.jar.qrsig
    if (res.status === 200 && res.bodyBase64) image = 'data:image/png;base64,' + res.bodyBase64
  } else if (platform === 'ximalaya') {
    const data = readJson((await qrGet(platform, session, xm + 'gen?level=L')).res)
    session.key = data.qrId || data.qrid
    if (data.img) image = data.img.startsWith('data:image/') ? data.img : 'data:image/png;base64,' + data.img
  } else if (platform === 'netease') {
    const root = readJson((await qrGet(platform, session, netease + 'unikey?type=1')).res)
    session.key = root.unikey || root.data?.unikey
    content = 'https://music.163.com/login?codekey=' + encodeURIComponent(session.key)
  } else {
    const root = readJson((await qrGet(platform, session, bili + 'generate')).res)
    session.key = root.data?.qrcode_key
    content = root.data?.url
  }
  if (!session.key || !(image || content)) throw new Error('二维码获取失败，请在桌面端手动刷新')
  const qrImage = image || await QRCode.toDataURL(content, { width: 250, margin: 2 })
  return { qrImage, session }
}

function failure(text: string): Poll {
  return { state: 'failed', message: text }
}

async function finishQQ(s: Session, address: string, name: string): Promise<Poll> {
  const url = new URL(address)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.qq.com')) return failure('QQ 授权地址无效')
  await qrGet('qq', s, url.href)
  const skey = s.jar.p_skey || s.jar.skey
  if (!skey) return failure('QQ 未返回会话，请刷新后重新扫码')
  const auth = await postForm(graph + 'authorize', {
    response_type: 'code', client_id: third, redirect_uri: qqRedirect, scope: 'all',
    state: 'state', switch: '', from_ptlogin: '1', src: '1', update_auth: '1',
    openapi: '1010_1030', g_tk: String(hash33(skey, 5381)), auth_time: String(Date.now()), ui: crypto.randomUUID(),
  }, {
    ...platformHeaders('qq', cookieHeader(s.jar)), Origin: 'https://graph.qq.com',
    Referer: graph + 'show?which=Login&display=pc&response_type=code&client_id=' + third + '&redirect_uri=' + encodeURIComponent(qqRedirect),
  })
  take(s, auth)
  const code = new URL(auth.headers.location || '', graph).searchParams.get('code')
  if (!code) return failure('QQ 授权没有返回登录码')
  const res = await postJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    comm: { g_tk: 5381, platform: 'yqq', ct: 24, cv: 0 },
    req: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code } },
  }, platformHeaders('qq', cookieHeader(s.jar)))
  take(s, res)
  const root = readJson(res)
  if (+root.code !== 0 || +root.req?.code !== 0) return failure('QQ 音乐凭据换取失败')
  const data = root.req.data || {}
  const uin = String(data.str_musicid || data.musicid || data.uin || data.qqmusic_uin ||
    s.jar.qqmusic_uin || s.jar.musicid || s.jar.uin || s.jar.p_uin || '').replace(/^o?0*/, '')
  const key = data.musickey || data.key || data.qqmusic_key || data.qm_keyst || s.jar.qqmusic_key || s.jar.qm_keyst || s.jar.musickey
  if (!/^\d+$/.test(uin) || !key) return failure('缺少 QQ 音乐用户编号或密钥')
  // 仅保留音乐登录态，不持久化扫码过程中的通用 QQ 会话。
  const cookie = cookieHeader({ uin, qqmusic_uin: uin, qqmusic_key: key, qm_keyst: key, login_type: '1' })
  return { state: 'success', cookie, nickname: data.nick || data.nickname || name }
}

async function pollQQ(s: Session): Promise<Poll> {
  const query = new URLSearchParams({
    ...qqCommon, aid: appid, u1: graph + 'login_jump', ptqrtoken: String(hash33(s.key)),
    ptredirect: '0', h: '1', t: '1', g: '1', from_ui: '1', ptlang: '2052', action: '0-0-' + Date.now(),
    js_ver: '20102616', js_type: '1', login_sig: '', pt_uistyle: '40',
  })
  const { res } = await qrGet('qq', s, pt + 'ptqrlogin?' + query, { Cookie: 'qrsig=' + s.key })
  if (!res.bodyText.includes('ptuiCB(')) return failure('无法识别 QQ 登录状态')
  const fields = Array.from(res.bodyText.matchAll(/'((?:\\.|[^'\\])*)'/g), m => m[1].replace(/\\(['\\/])/g, '$1'))
  switch (fields[0]) {
    case '66': return { state: 'waiting' }
    case '67': return { state: 'scanned' }
    case '65': return { state: 'expired' }
    case '0': return finishQQ(s, fields[2], fields[5])
    default: return failure(fields[4] || 'QQ 登录失败')
  }
}

async function profile(p: 'bilibili' | 'ximalaya' | 'netease', cookie: string) {
  const headers = platformHeaders(p, cookie)
  const urls = {
    bilibili: 'https://api.bilibili.com/x/web-interface/nav',
    ximalaya: 'https://www.ximalaya.com/revision/main/getCurrentUser',
    netease: 'https://music.163.com/api/nuser/account/get',
  }
  if (p === 'ximalaya') headers['xm-sign'] = await xmSign()
  const root = await getJson(urls[p], headers, { timeoutMs: 3500 })
  return root.profile?.nickname || root.data?.uname || root.data?.nickname || root.data?.nickName
}

export async function pollQr(p: QrPlatform, s: Session): Promise<Poll> {
  try {
    if (p === 'qq') return await pollQQ(s)
    if (p === 'kugou') {
      const data = await kgSession(s)
      if (+data.status === 4) {
        if (!(+data.userid > 0 && data.token)) return failure('酷狗登录凭据不完整')
        return { state: 'success', nickname: data.nickname || data.nick_name,
          cookie: cookieHeader({ userid: String(data.userid), token: data.token }) }
      }
      return { state: ({ 0: 'expired', 1: 'waiting', 2: 'scanned' } as Record<number, QrState>)[data.status] || 'failed' }
    }
    const key = encodeURIComponent(s.key)
    const url = {
      ximalaya: xm + 'check/' + key + '/' + Date.now(),
      bilibili: bili + 'poll?qrcode_key=' + key,
      netease: netease + 'client/login?type=1&key=' + key,
    }[p]
    const { res, fresh } = await qrGet(p, s, url)
    const root = readJson(res)
    let state: QrState
    if (p === 'ximalaya') {
      state = xmState(+root.ret, fresh['1&_token'], root.msg || root.message)
    } else if (p === 'bilibili') {
      const codes: Record<number, QrState> = { 86101: 'waiting', 86090: 'scanned', 86038: 'expired', 0: 'success' }
      state = +root.code === 0 && codes[root.data?.code] || 'failed'
      if (state === 'success' && !s.jar.SESSDATA) return failure('未收到哔哩哔哩登录凭据')
    } else {
      const codes: Record<number, QrState> = { 800: 'expired', 801: 'waiting', 802: 'scanned', 803: 'success' }
      state = codes[root.code] || 'failed'
      if (state === 'success') {
        const value = root.cookie || root.data?.cookie || ''
        s.jar = mergeCookies(s.jar, Array.isArray(value) ? parseSetCookies(value) : parseCookieHeader(value))
        if (!s.jar.MUSIC_U) return failure('网易云未返回有效登录凭据')
      }
    }
    if (state !== 'success') return { state, message: root.msg || root.message }
    const cookie = cookieHeader(s.jar)
    const nickname = root.nickname || root.data?.nickname || await profile(p, cookie).catch(() => undefined)
    return { state, cookie, nickname }
  } catch (error) { return failure(message(error, '登录请求失败，请刷新重试')) }
}
