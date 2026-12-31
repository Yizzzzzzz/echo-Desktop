import { accountGuard, cookieFields, cookieHeader, wyAgent } from './credentials'
import { desktop, enc, form, json, native, request, type Row } from './http'
import { weapi, eapi } from './signing'
import { cookie } from './store'

export class NeteaseLoginError extends Error {}
export const neteaseCookie = () => cookie('netease').trim()
export async function netease(path: string, params: Row, login = false) {
  const auth = neteaseCookie()
  const signedIn = /(?:^|;\s*)MUSIC_U=[^;\s]+/.test(auth)
  if (login && !signedIn) throw new NeteaseLoginError('请先登录网易云音乐')
  const origin = 'https://music.163.com'
  const accountApi = path === 'w/nuser/account/get' || path === 'user/playlist'
  const values = cookieFields(auth)
  let csrf = values.__csrf || ''
  if (accountApi && signedIn) {
    values.os ||= 'pc'
    values.appver ||= '8.10.35'
  }
  let header = accountApi ? cookieHeader(values) : auth
  // Old accounts may have MUSIC_U only. The native bridge can read Set-Cookie.
  if (native() && accountApi && signedIn && !csrf) {
    const warm = await request(origin + '/', { headers: { Cookie: header, 'User-Agent': wyAgent }, timeout: 10000, redirect: false })
      .catch(() => undefined)
    if (auth !== neteaseCookie()) throw new NeteaseLoginError('网易云账号已切换，请刷新')
    for (const line of warm?.cookies || []) {
      const match = /^__csrf=([^;]+)/.exec(line)
      if (match && !/;\s*max-age=-?0\b/i.test(line)) csrf = match[1]
    }
    if (csrf) header += '; __csrf=' + csrf
  }
  const endpoint = path.startsWith('v1/album/') ? 'https://interface.music.163.com' + '/weapi/' + path
    : path === 'playlist/highquality/tags' ? origin + '/api/' + path : origin + '/weapi/' + path
  const root = await json(endpoint + (csrf || !accountApi ? '?csrf_token=' + enc(csrf) : ''), {
    method: 'POST', body: await weapi(csrf || !accountApi ? { ...params, csrf_token: csrf } : params), redirect: false,
    headers: { ...form, 'User-Agent': accountApi ? wyAgent : desktop, Referer: origin + '/', Origin: origin, ...(header ? { Cookie: header } : {}) }
  })
  if (login && auth !== neteaseCookie()) throw new NeteaseLoginError('网易云账号已切换，请刷新')
  if (+root.code === 301) throw new NeteaseLoginError('请重新登录网易云音乐')
  if (+root.code !== 200) throw Error(root.message || root.msg || '网易云音乐请求失败 ' + root.code)
  return root
}


export const neteaseLevels = ['standard', 'higher', 'exhigh', 'lossless', 'hires', 'jyeffect', 'sky', 'jymaster'] as const
export type NeteaseLevel = typeof neteaseLevels[number]
export function neteaseLevel(quality: string): NeteaseLevel {
  if (quality === '128k') return 'standard'
  if (quality === 'flac') return 'lossless'
  return neteaseLevels.find(x => x === quality) || 'exhigh'
}
export async function neteasePlayerRow(id: string, quality: string, signal: AbortSignal): Promise<Row> {
  if (!/^[1-9]\d*$/.test(id)) throw Error('网易云歌曲 ID 无效')
  const { auth, check } = accountGuard('netease')
  const cookies = cookieFields(auth)
  if (!cookies.MUSIC_U) throw Error('网易云缺少 MUSIC_U')
  const path = '/eapi/song/enhance/player/url/v1'
  const body = await eapi(path, { ids: '[' + id + ']', level: neteaseLevel(quality), encodeType: 'flac' })
  const headers = {
    ...form, Accept: '*/*', 'Accept-Language': 'zh-CN,zh-Hans;q=0.9', Referer: 'https://music.163.com',
    'User-Agent': 'Mozilla/5.0 (Linux; Android 10; NeriPlayer) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    check()
    const r = await json('https://interface.music.163.com' + path, {
      method: 'POST', headers: { ...headers, Cookie: cookieHeader(cookies) }, body, redirect: false, signal, timeout: 6000
    })
    check()
    if (+r.code === 301 && !attempt) {
      const warm = await request('https://music.163.com/', { headers: { Cookie: auth, 'User-Agent': wyAgent }, signal, redirect: false })
      for (const line of warm.cookies) {
        const csrf = /^__csrf=([^;]+)/.exec(line)
        if (csrf) cookies.__csrf = csrf[1]
      }
      continue
    }
    if (+r.code === 301) throw new NeteaseLoginError('网易云登录已过期')
    if (+r.code !== 200 || !r.data?.[0]) throw Error('网易云 EAPI 获取音频失败 ' + r.code)
    return r.data[0]
  }
  throw Error('网易云 EAPI 会话刷新失败')
}
