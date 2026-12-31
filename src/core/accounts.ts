import { accountGuard, kgCredentials } from './credentials'
import { avatarUrl, musicProfile, profileText, xmProfile, type Profile } from './accountProfile'
import { qqAccount } from './accountPlaylists'
import { biliHeaders, qqHeaders } from './credentials'
import { getAccounts, saveAccount } from './store'
import { kgUserDetail } from './signing'
import { netease } from './netease'
import { xmGet } from './ximalaya'
import { json } from './http'
import type { AccountState, PlatformId } from './types'

export async function neteaseProfile() {
  const { profile } = await netease('w/nuser/account/get', {}, true)
  if (!(profile?.userId > 0)) throw Error('网易云账号资料缺少 userId，请重新登录')
  return profile
}

async function fetchProfile(platform: PlatformId, auth: string): Promise<Profile> {
  switch (platform) {
    case 'netease': {
      const user = await neteaseProfile()
      return { nickname: profileText(user.nickname), avatar: avatarUrl(user.avatarUrl) }
    }
    case 'qq': {
      const { request } = qqAccount({ ...qqHeaders, Cookie: auth })
      return musicProfile(await request('music.UserInfo.userInfoServer', 'GetLoginUserInfo', {}))
    }
    case 'kugou': {
      const { userid, token } = kgCredentials(auth)
      return musicProfile(await kgUserDetail(userid, token))
    }
    case 'bilibili': {
      const { code, data } = await json('https://api.bilibili.com/x/web-interface/nav',
        { headers: { ...biliHeaders, Cookie: auth }, redirect: false })
      if (+code !== 0 || !data?.isLogin || !(data.mid > 0)) throw Error('B 站登录失效 ' + code)
      return { nickname: profileText(data.uname), avatar: avatarUrl(data.face) }
    }
    case 'ximalaya': {
      const { data } = await xmGet('https://www.ximalaya.com/revision/main/getCurrentUser', undefined, Date.now(), false, auth)
      if (!(Number(data?.uid || data?.id) > 0) || data.isLogin === false || data.loggedIn === false || data.isLoginBan)
        throw Error('喜马拉雅登录失效')
      return xmProfile(data)
    }
    default: throw Error('该平台不支持账号资料')
  }
}
export async function refreshAccountProfile(platform: PlatformId): Promise<AccountState> {
  const { auth, check } = accountGuard(platform)
  const profile = await fetchProfile(platform, auth)
  check()
  const previous = getAccounts()[platform]
  if (!profile.nickname && !profile.avatar) throw Error('平台未返回可识别的用户名和头像')
  const account = { ...previous, nickname: profile.nickname || previous.nickname, avatar: profile.avatar || previous.avatar }
  saveAccount(account)
  if (!account.avatar || !account.nickname) throw Error('已保存部分资料，平台缺少有效' + (!account.avatar ? '头像' : '用户名'))
  return account
}
export async function refreshMissingAccountProfiles() {
  const missing = Object.values(getAccounts()).filter(a => a.cookie && (!a.nickname || !a.avatar))
  return Promise.all(missing.map(async ({ platform }) => {
    try { return { platform, account: await refreshAccountProfile(platform) } }
    catch (e) { return { platform, error: String(e) } }
  }))
}
