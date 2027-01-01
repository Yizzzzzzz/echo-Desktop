import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { neteaseSavedAlbums, getAccounts, playlistTracks, refreshAccountProfile, refreshMissingAccountProfiles, removeAccount,
  saveAccount, saveJSON, startQrLogin, syncAccountPlaylists, isAccountPlaylistFavorite,
  setLocalPlaylistFavorite, isLocalPlaylistFavorite, type PlatformId } from '../src/core'
import { parseQrBodyCookies } from '../src/core/login'
import type { Row } from '../src/core/http'
import * as signing from '../src/core/signing'

const mock = vi.fn<(url: string, opts: RequestInit) => Promise<Response>>()
function reply(...rows: unknown[]) { for (const row of rows) mock.mockResolvedValueOnce(Response.json(row)) }
const qq = (data: Row) => ({ code: 0, req: { code: 0, data } })
const headers = (i = 0) => new Headers(mock.mock.calls[i][1].headers)
const url = (i = 0) => new URL(mock.mock.calls[i][0])
const save = (platform: PlatformId, cookie: string) => saveAccount({ platform, cookie })
beforeEach(() => {
  vi.stubGlobal('fetch', mock.mockReset())
  saveJSON('accounts', {})
  saveJSON('kg.device', { dfid: 'd', mid: '123' })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  saveJSON('accounts', {})
  saveJSON('kg.device', null)
})
function native(...replies: Row[]) {
  const requests: Row[] = []
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('__TAURI_INTERNALS__', {
    async invoke(cmd: string, args: Row) {
      if (cmd === 'netease_device') return JSON.stringify({ token: 'device', cookies: 'sDeviceId=sid; MUSIC_U=stale' })
      requests.push(args.request)
      const step = replies.shift()
      if (!step) throw Error('unexpected request')
      return { cookies: [], headers: {}, status: 200, ...step, body: typeof step.body === 'string' ? step.body : JSON.stringify(step.body) }
    }
  })
  return requests
}
test('QQ accepts cookie-only exchange credentials, normalizes padded UIN, verifies and persists once', async () => {
  const calls = native(
    { body: 'AA==', cookies: ['qrsig=sig==; Path=/'] },
    { body: "ptuiCB('0','0','https://graph.qq.com/sig','0','','昵称')", cookies: ['p_uin=O00042', 'skey=backup'] },
    { status: 302, body: '', cookies: ['p_skey=s==; Path=/'] },
    { status: 302, body: '', headers: { location: 'https://y.qq.com/?code=c%2B1' } },
    { body: qq({ musicid: '0' }), cookies: ['qm_keyst=a==; Expires=Fri, 01 Jan 2099 00:00:00 GMT, skey=key'] },
    { body: { code: 0, req: { code: 10006, msg: '未登录' } } },
    { body: qq({ info: { groups: [{ '42': { user_nick: '甲', head_pic_url: { url: '//cdn/a' } } }] } }) },
    { body: qq({ list: [] }) }, { body: qq({ total: 0 }) })
  const login = await startQrLogin('qq', { persist: true })
  const p = login.poll()
  expect(login.poll()).toBe(p)
  expect(await p).toMatchObject({ status: 'error', message: expect.stringContaining('10006') })
  expect(getAccounts().qq).toBeUndefined()
  const done = await login.poll()
  expect(done.status).toBe('success')
  expect(await login.poll()).toBe(done)
  expect(getAccounts().qq).toMatchObject({ nickname: '甲', avatar: 'https://cdn/a' })
  expect(calls[1].headers.Cookie).toBe('qrsig=sig==')
  expect(calls[3].headers.Cookie).toContain('p_skey=s==')
  expect(new URLSearchParams(calls[3].body).get('g_tk')).toBe('193504306')
  expect(JSON.parse(calls[4].body).req.param.code).toBe('c+1')
  await syncAccountPlaylists('qq')
  expect(calls).toHaveLength(9)
  for (const r of calls.slice(5)) {
    expect(r).toMatchObject({ url: 'https://u.y.qq.com/cgi-bin/musicu.fcg', method: 'POST', headers: {
      Origin: 'https://y.qq.com', Referer: 'https://y.qq.com/', 'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': expect.stringContaining('Windows NT 10.0')
    } })
    expect(JSON.parse(r.body).comm).toEqual({
      uin: '42', authst: 'a==', tmeLoginType: '1', platform: 'yqq', ct: 24, cv: 4747474, g_tk: 5381
    })
    expect(r.headers.Cookie).toBe(getAccounts().qq.cookie)
    expect(r.headers.Cookie.split('; ')).toEqual(expect.arrayContaining([
      'uin=o42', 'qqmusic_uin=42', 'qqmusic_key=a==', 'qm_keyst=a==', 'tmeLoginType=1',
      'p_uin=O00042', 'p_skey=s==', 'skey=key'
    ]))
    expect(r.redirect).toBe(false)
  }
  expect(calls.slice(-2).map(r => JSON.parse(r.body).req)).toEqual([
    { module: 'music.musicasset.PlaylistBaseRead', method: 'GetPlaylistByUin', param: { uin: '42' } },
    { module: 'music.musicasset.PlaylistFavRead', method: 'GetPlaylistFavInfo', param: { uin: '42', offset: 0, size: 50 } }
  ])
})

test('QQ falls back to skey for OAuth and prefers mobile exchange fields over stale cookie and nonstandard keys', async () => {
  const calls = native(
    { body: 'AA==', cookies: ['qrsig=sig'] },
    { body: "ptuiCB('0','0','https://graph.qq.com/sig','0','','')", cookies: ['uin=o52'] },
    { status: 302, body: '', cookies: ['skey=backup'] },
    { status: 302, body: '', headers: { location: 'https://y.qq.com/?code=c' } },
    { body: qq({ musicid: 42, key: ' fresh== ', str_musickey: 'stale' }), cookies: ['qqmusic_key=old'] },
    { body: qq({}) }, { body: qq({ list: [] }) }, { body: qq({ total: 0 }) })
  const qr = await startQrLogin('qq', { persist: true })
  expect((await qr.poll()).status).toBe('success')
  expect(new URLSearchParams(calls[3].body).get('g_tk')).toBe('1938553723')
  await syncAccountPlaylists('qq')
  for (const call of calls.slice(-2)) {
    expect(JSON.parse(call.body).comm).toMatchObject({ uin: '42', authst: 'fresh==' })
    expect(call.headers.Cookie).toContain('qm_keyst=fresh==')
    expect(call.headers.Cookie).toContain('skey=backup')
  }
})

test.each([
  [{ code: 10006, msg: '授权过期' }, 'code=10006'],
  [qq({ code: 1001, musicid: 42, musickey: 'fake' }), 'req.data.code=1001']
])('QQ exchange reports the failing level and does not save rejected credentials (%#)', async (body, code) => {
  const calls = native({ body: '<img src="/connect/qrcode/uuid1">' },
    { body: 'window.wx_errcode=405;window.wx_code="wx-1";' }, { body })
  const qr = await startQrLogin('qq', { qqChannel: 'wechat', persist: true })
  expect(await qr.poll()).toMatchObject({ status: 'error', message: expect.stringContaining(code) })
  expect(getAccounts().qq).toBeUndefined()
  expect(calls).toHaveLength(3)
})
test('QQ rejects unexpected callback and never forwards cookies to non-QQ hosts', async () => {
  const calls = native({ body: 'AA==', cookies: ['qrsig=s'] }, { body: 'unknown' },
    { body: "ptuiCB('0','0','https://qq.com.evil.org','0','','')" }, { body: "ptuiCB('65','0','','0','','')" })
  const login = await startQrLogin('qq')
  expect((await login.poll()).message).toContain('解析')
  expect((await login.poll()).message).toContain('跳转')
  expect((await login.poll()).status).toBe('expired')
  expect(calls).toHaveLength(4)
})
test('WEAPI uses device snapshot and refresh header, retries only verification, then uses saved credentials', async () => {
  const weapi = vi.spyOn(signing, 'weapi')
  const user = { code: 200, profile: { userId: '12', nickname: '乙', avatarUrl: '//cdn/b' } }
  const calls = native({ body: { code: 200, unikey: 'key' } }, { body: { code: 802 } },
    { body: { code: 803, data: { cookie: '__csrf=abc+; Path=/; MUSIC_U=gone; Max-Age=0' } }, headers: { 'x-refresh-token': 'fresh==' } },
    { body: { code: 301, message: '未登录' }, cookies: ['MUSIC_U=; Max-Age=0'] }, { body: user }, { body: user },
    { body: { code: 200, playlist: [], more: false } })
  const login = await startQrLogin('netease', { persist: true })
  expect((await login.poll()).status).toBe('scanned')
  expect((await login.poll()).status).toBe('error')
  expect(getAccounts().netease).toBeUndefined()
  expect((await login.poll()).status).toBe('success')
  expect(getAccounts().netease.nickname).toBe('乙')
  expect(calls[1].headers.Cookie).not.toContain('stale')
  expect(calls[1].headers['x-login-chain-id']).toMatch(/^v1_sid_web_login_/)
  expect(weapi).toHaveBeenCalledWith(expect.objectContaining({ ydDeviceToken: 'device', key: 'key' }))
  await syncAccountPlaylists('netease')
  expect(calls).toHaveLength(7)
  for (const r of calls.slice(3)) {
    expect(r.headers.Cookie).toContain('MUSIC_U=fresh==')
    expect(r.url).toContain('csrf_token=abc%2B')
  }
})
test('803 without a usable token or user cannot succeed, superseded QR expires', async () => {
  const key = { body: { code: 200, unikey: 'k' } }
  native(key, key, { body: { code: 803, cookie: 'MUSIC_U=; Path=/' } }, { body: { code: 200, profile: {} } })
  const old = await startQrLogin('netease')
  const current = await startQrLogin('netease')
  expect((await old.poll()).status).toBe('expired')
  expect((await current.poll()).message).toContain('MUSIC_U')
  expect(parseQrBodyCookies('a=A==; b=1; a=gone; Max-Age=0; c=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT')).toEqual({ b: '1' })
})
test('refresh missing profiles for five providers from existing credentials', async () => {
  save('qq', 'p_uin=o009; musickey=k==')
  save('kugou', 'userid=8; token=kg==')
  save('netease', 'MUSIC_U=wy; __csrf=c')
  save('bilibili', 'SESSDATA=bb')
  save('ximalaya', '1&_token=xm')
  mock.mockImplementation(async (url, opts) => {
    const u = new URL(url), h = new Headers(opts.headers), cookie = h.get('Cookie')
    switch (u.hostname) {
      case 'u.y.qq.com':
        expect(h.get('User-Agent')).toContain('Windows')
        expect(cookie).toContain('qqmusic_key=k==')
        expect(JSON.parse(String(opts.body)).req.method).toBe('GetLoginUserInfo')
        return Response.json(qq({ info: { head_pic: '//img/qq', nick: 'QQ' } }))
      case 'gateway.kugou.com':
        expect(u.pathname).toBe('/v3/get_my_info')
        expect(h.get('x-router')).toBe('usercenter.kugou.com')
        expect(u.searchParams.get('token')).toBe('kg==')
        expect(JSON.parse(String(opts.body)).p).toMatch(/^[A-F0-9]{256}$/)
        return Response.json({ data: { users: [{ nick_name: '酷狗', user_pic: '//img/{size}/kg' }] } })
      case 'music.163.com':
        expect(h.get('User-Agent')).toContain('Edg/149')
        expect(cookie).toContain('MUSIC_U=wy')
        return Response.json({ code: 200, profile: { userId: 5, nickname: '网易', avatarUrl: '//img/wy' } })
      case 'api.bilibili.com':
        expect(cookie).toBe('SESSDATA=bb')
        return Response.json({ code: 0, data: { isLogin: true, mid: 6, uname: 'B站', face: '//img/b' } })
      case 'www.ximalaya.com':
        expect(cookie).toBe('1&_token=xm')
        expect(h.has('xm-sign')).toBe(true)
        return Response.json({ ret: 200, data: { uid: 7, nickName: '喜马', headImg: 'group/x' } })
      default: throw Error('unexpected host')
    }
  })
  expect((await refreshMissingAccountProfiles()).map(r => r.account?.avatar)).toEqual([
    'https://img/qq','https://img/400/kg','https://img/wy','https://img/b','https://imagev2.xmcdn.com/group/x'
  ])
  expect(await refreshMissingAccountProfiles()).toEqual([])
  expect(getAccounts().kugou.nickname).toBe('酷狗')
})
test('expired or switched account never overwrites a newer one', async () => {
  save('bilibili','SESSDATA=old')
  reply({ code: -101 })
  await expect(refreshAccountProfile('bilibili')).rejects.toThrow('失效')
  mock.mockImplementationOnce(async () => {
    removeAccount('bilibili')
    return Response.json({ code: 0, data: { mid: 1, isLogin: true, uname: '旧用户' } })
  })
  await expect(refreshAccountProfile('bilibili')).rejects.toThrow('切换')
  expect(getAccounts().bilibili).toBeUndefined()
})
test('QQ and Bilibili classify remote lists and keep identifiers for opening', async () => {
  save('qq', 'uin=o42; qm_keyst=key')
  reply(qq({ list: [{ dirid: 201, name: '喜欢' }, { tid: 2, name: '歌单', cover: { url: '//img/a' }, song_cnt: 2 }] }),
    qq({ list: [{ tid: 3, name: '收藏' }] }))
  expect(await syncAccountPlaylists('qq')).toMatchObject([{ kind: 'liked' },
    { kind: 'created', cover: 'https://img/a', trackCount: 2 }, { kind: 'favorite' }])
  save('bilibili','SESSDATA=ok')
  reply({ code: 0, data: { mid: 9, isLogin: true } }, { code: 0, data: { list: [{ id: 1, title: '夹', media_count: 2 }] } },
    { code: 0, data: { count: 1, list: [{ type: 21, id: 6, title: '合集', upper: { mid: 42 } }] } })
  expect(await syncAccountPlaylists('bilibili')).toMatchObject([{ kind: 'created' }, { id: 'season:42:6', kind: 'favorite' }])
  expect(url(4).pathname).toContain('/collected/list')
})
test('Netease detects incomplete pagination, sends WEAPI song detail with Cookie', async () => {
  save('netease','MUSIC_U=test; __csrf=csrf')
  const profile = { code: 200, profile: { userId: 5 } }
  reply(profile, { code: 200, more: true, playlist: [{ id: 1, name: 'A', specialType: 5 }] },
    { code: 200, more: false, playlist: [{ id: 2, name: 'B', trackCount: 1 }, { id: 3, name: 'C', subscribed: true }] },
    { code: 200, playlist: { trackIds: [{ id: 5 }] } }, { code: 200, songs: [{ id: 5, name: '歌' }] },
    profile, { code: 200, more: true, playlist: [] })
  expect((await syncAccountPlaylists('netease')).map(r => r.kind)).toEqual(['liked','created','favorite'])
  expect(await playlistTracks('netease','2')).toMatchObject([{ title: '歌' }])
  expect(url(4).pathname).toBe('/weapi/v3/song/detail')
  expect(headers(4).get('Cookie')).toContain('MUSIC_U=test')
  await expect(syncAccountPlaylists('netease')).rejects.toThrow('分页')
})
test('Kugou cloud list, public fallback and aliases produce playable metadata', async () => {
  save('kugou','userid=77; token=secret')
  reply({ data: { list: [{ listid: 22, global_collection_id: 'G9', name: '单', collect: 1, file_count: 1 }] } },
    { error_code: 9 }, { data: { files: [{ FileName: '人 - 歌', FileHash: 'hash', SQHash: 'sq', duration_ms: 60000 }] } })
  const [list] = await syncAccountPlaylists('kugou')
  expect(list).toMatchObject({ kind: 'favorite', trackCount: 1 })
  expect(await playlistTracks('kugou',list.id)).toMatchObject([{ title: '歌', durationSec: 60, raw: { hash: 'hash', sqhash: 'sq' } }])
  expect(headers().get('x-router')).toBe('cloudlist.service.kugou.com')
  expect(JSON.parse(String(mock.mock.calls[1][1].body)).listid).toBe(22)
  expect(url(2).searchParams.get('global_collection_id')).toBe('G9')
  expect(headers(2).has('x-router')).toBe(false)
})
test('Ximalaya subscriptions, published albums, local bookmarks and incomplete replies', async () => {
  save('ximalaya','1&_token=sess')
  const user = { ret: 200, data: { uid: 6 } }
  const subscriptions = { ret: 200, data: { albumsInfo: [{ id: 3, title: '订阅', trackCount: 1 }] } }
  const own = { ret: 200, data: { pubPageInfo: { pubInfoList: [{ albumId: 4, title: '我的' }] } } }
  reply(user, subscriptions, own, subscriptions, user, { ret: 200, data: {} })
  const lists = await syncAccountPlaylists('ximalaya')
  expect(lists.map(r => r.kind)).toEqual(['created','favorite'])
  expect(await isAccountPlaylistFavorite('ximalaya','3')).toBe(true)
  setLocalPlaylistFavorite(lists[0],true)
  expect(isLocalPlaylistFavorite(lists[0])).toBe(true)
  setLocalPlaylistFavorite(lists[0],false)
  expect(isLocalPlaylistFavorite(lists[0])).toBe(false)
  await expect(syncAccountPlaylists('ximalaya')).rejects.toThrow('列表')
})

test('QQ Music WeChat QR uses last=404, Login mode 2 and verifies its own session', async () => {
  const calls = native({ body: '<img src="/connect/qrcode/uuid1">' },
    { body: 'window.wx_errcode=408;' }, { body: 'window.wx_errcode=404;' },
    { body: 'window.wx_errcode=405;window.wx_code="wx-1";' },
    { body: qq({ musicid: 12, musickey: 'key' }), cookies: ['wxuin=24'] },
    { body: qq({ info: { nickname: '用户', avatar: '//cdn/a' } }) },
    { body: qq({ list: [] }) }, { body: qq({ total: 0 }) })
  const qr = await startQrLogin('qq', { qqChannel: 'wechat', persist: true })
  expect((await qr.poll()).status).toBe('waiting')
  expect((await qr.poll()).status).toBe('scanned')
  expect((await qr.poll()).account?.cookie).toContain('tmeLoginType=2')
  expect(calls[3].url).toContain('last=404')
  expect(JSON.parse(calls[4].body)).toMatchObject({ comm: { tmeAppID: 'qqmusic' },
    req: { method: 'Login', param: { code: 'wx-1', loginMode: 2 } } })
  await syncAccountPlaylists('qq')
  for (const r of calls.slice(5)) {
    expect(JSON.parse(r.body).comm).toMatchObject({ tmeLoginType: '2', uin: '12', authst: 'key' })
    expect(r.headers.Cookie).toBe(getAccounts().qq.cookie)
    expect(r.headers.Cookie).toContain('wxuin=24')
  }
})
test('QQ double quoted callbacks and Netease anonymous profile are not mistaken for confirmation', async () => {
  native({ body: 'AA==', cookies: ['qrsig=s'] }, { body: 'ptuiCB("67","0","","0","","")' },
    { body: { code: 200, unikey: 'k' } }, { body: { code: 803, cookie: 'MUSIC_U=x' } },
    { body: { code: 200, profile: { nickname: 'guest', userId: 0 } } })
  expect((await (await startQrLogin('qq')).poll()).status).toBe('scanned')
  expect((await (await startQrLogin('netease',{ persist: true })).poll()).status).toBe('error')
  expect(getAccounts().netease).toBeUndefined()
})

test('older native Netease credentials preheat missing CSRF before profile requests', async () => {
  save('netease', 'MUSIC_U=old')
  const calls = native({ body: '', cookies: ['__csrf=abc+; Path=/'] },
    { body: { code: 200, profile: { userId: 12, nickname: '乙', avatarUrl: '//cdn/b' } } })
  await refreshAccountProfile('netease')
  expect(calls[0].url).toBe('https://music.163.com/')
  expect(calls[1].headers.Cookie).toBe('MUSIC_U=old; os=pc; appver=8.10.35; __csrf=abc+')
  expect(calls[1].url).toContain('csrf_token=abc%2B')
})

test('QQ check_sig preserves valid p_skey alongside cross-domain clearing cookie and succeeds with fallback nick', async () => {
  native(
    { body: 'AA==', cookies: ['qrsig=sig'] },
    { body: "ptuiCB('0','0','https://ptlogin2.graph.qq.com/check_sig?x=1','0','','QQ昵称')", cookies: ['p_uin=o00042'] },
    { status: 302, body: '', cookies: [
      'p_skey=valid_pskey; Path=/; Domain=graph.qq.com',
      'p_skey=; Expires=Fri, 02-Jan-1970 00:00:00 GMT; Path=/; Domain=ptlogin2.graph.qq.com'
    ] },
    { status: 302, body: '', headers: { location: 'https://y.qq.com/portal/wx_redirect.html?code=oauth_ok' } },
    { body: qq({ musicid: 42, musickey: 'Q_H_L_ok', nick: '换票昵称' }) },
    { body: qq({ code: 0, info: {} }) }
  )
  const login = await startQrLogin('qq', { persist: true })
  const res = await login.poll()
  expect(res.status).toBe('success')
  expect(getAccounts().qq).toMatchObject({ nickname: '换票昵称' })
  expect(getAccounts().qq.cookie).toContain('qqmusic_key=Q_H_L_ok')
})

test('WeChat QR long-poll timeout keeps waiting and exchange error exposes errMsg', async () => {
  let step = 0
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('__TAURI_INTERNALS__', {
    async invoke(_cmd: string, args: Row) {
      step++
      if (step === 1) return { status: 200, headers: {}, cookies: [], body: '<img src="/connect/qrcode/wx_u1">' }
      if (step === 2) throw Error('请求超时')
      if (step === 3) return { status: 200, headers: {}, cookies: [], body: 'window.wx_errcode=405;window.wx_code="bad_code";' }
      if (step === 4) {
        expect(JSON.parse(args.request.body).req.param.strAppid).toBe('wx48db31d50e334801')
        return { status: 200, headers: {}, cookies: [], body: JSON.stringify({ code: 0, req: { code: 104400, data: { errMsg: '微信授权码无效' } } }) }
      }
      throw Error('unexpected')
    }
  })
  const qr = await startQrLogin('qq', { qqChannel: 'wechat' })
  expect((await qr.poll()).status).toBe('waiting')
  const err = await qr.poll()
  expect(err.status).toBe('error')
  expect(err.message).toContain('104400')
  expect(err.message).toContain('微信授权码无效')
})

test('Bilibili folder sync tolerates deleted/invalid entries and null collected data, while surfacing API errors', async () => {
  save('bilibili', 'SESSDATA=ok')
  reply(
    { code: 0, data: { mid: 9, isLogin: true } },
    { code: 0, data: { count: 2, list: [{ id: 10, title: '默认收藏夹', media_count: 3 }, { id: 0, title: '' }] } },
    { code: 0, data: { count: 3, has_more: false, list: [
      { id: 20, title: '他人夹', type: 11, media_count: 5 },
      { id: 0, title: '已失效收藏夹', state: 1, type: 11 },
      { id: 30, title: '缺失UP主合集', type: 21, mid: 0 }
    ] } }
  )
  const lists = await syncAccountPlaylists('bilibili')
  expect(lists.map(x => ({ id: x.id, kind: x.kind }))).toEqual([
    { id: '10', kind: 'created' },
    { id: '20', kind: 'favorite' }
  ])

  reply(
    { code: 0, data: { mid: 9, isLogin: true } },
    { code: 0, data: { count: 1, list: [{ id: 10, title: '默认收藏夹', media_count: 0 }] } },
    { code: 0, data: null }
  )
  expect((await syncAccountPlaylists('bilibili')).map(x => x.id)).toEqual(['10'])

  reply(
    { code: 0, data: { mid: 9, isLogin: true } },
    { code: -400, message: '请求参数异常' }
  )
  await expect(syncAccountPlaylists('bilibili')).rejects.toThrow('请求参数异常')
})

test('Kugou profile refresh falls back to /v2/get_my_info when /v3/get_my_info returns 20006', async () => {
  save('kugou', 'userid=88; token=kg_tok')
  mock.mockImplementationOnce(async (u) => {
    expect(new URL(u).pathname).toBe('/v3/get_my_info')
    return Response.json({ status: 0, error_code: 20006, data: null })
  }).mockImplementationOnce(async (u, opts) => {
    const parsed = new URL(u)
    expect(parsed.pathname).toBe('/v2/get_my_info')
    const body = JSON.parse(String(opts.body))
    expect(String(body.visit_time)).toBe(parsed.searchParams.get('clienttime'))
    return Response.json({ status: 1, error_code: 0, data: { nickname: '酷狗用户', pic: '//img/{size}/u.jpg' } })
  })
  const acc = await refreshAccountProfile('kugou')
  expect(acc).toMatchObject({ nickname: '酷狗用户', avatar: 'https://img/400/u.jpg' })
})

test('Netease saved albums use the mobile resource list and preserve album detail IDs', async () => {
  save('netease', 'MUSIC_U=test')
  const dataInfo = { picUrl: 'https://example.com/a.jpg', data: { id: 42, name: '唱片', size: 8 } }
  reply({ code: 200, profile: { userId: 123 } },
    { code: 200, data: { mainCollectInfo: { mineAllTabDto: { dataList: [{ dataInfo }] } } } })
  expect(await neteaseSavedAlbums()).toMatchObject([{ id: '42', title: '唱片', cover: dataInfo.picUrl, trackCount: 8 }])
  expect(url(1).pathname).toBe('/eapi/mine/rn/resource/list')
  expect(headers(1).get('Cookie')).toContain('MUSIC_U=test')
})
