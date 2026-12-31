import { cover, validUrl, type Row } from './http'
import type { AccountState } from './types'
import { xmCover } from './ximalaya'

export type Profile = Pick<AccountState, 'nickname' | 'avatar'>

export function profileText(...values: unknown[]) {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (text && text.toLowerCase() !== 'null') return text
  }
}

export function avatarUrl(value: unknown, normalize = cover) {
  const raw = profileText(value)
  if (!raw || (/^[a-z][\w+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw))) return
  const url = normalize(raw)
  if (url && validUrl(url)) return url
}

export function xmProfile(data: Row): Profile {
  const nickname = profileText(data.nickname, data.nickName, data.userName)
  for (const key of ['avatar', 'coverPath', 'headImg', 'logoPic', 'smallPic', 'avatarUrl']) {
    const avatar = avatarUrl(data[key], xmCover)
    if (avatar) return { nickname, avatar }
  }
  return { nickname }
}

// QQ Music and Kugou vary casing, separators and nesting between login and profile APIs.
// Prefer profile containers. Some responses also wrap them in arrays or numeric keys.
const containers = ['info', 'userinfo', 'baseinfo', 'profile', 'creator', 'user', 'users', 'result']
const avatarKeys = [
  'headpic', 'headurl', 'headpicurl', 'headimgurl', 'headimg', 'head', 'faceurl', 'portraiturl',
  'avatarurl', 'avatar', 'userpic', 'userlogo', 'figureurlqq2', 'figureurlqq1', 'figureurlqq640',
  'figureurlqq', 'figureurl640', 'figureurl', 'figureurl2', 'figureurl1', 'picurl', 'pic', 'logo'
]

export function musicProfile(data: Row): Profile {
  const rows: Row[] = []
  let budget = 512
  function visit(value: unknown, depth: number) {
    if (!value || typeof value !== 'object' || depth > 8 || --budget < 0) return
    if (Array.isArray(value)) {
      for (const entry of value.slice(0, 16)) visit(entry, depth + 1)
      return
    }
    const row: Row = Object.create(null)
    for (const [key, v] of Object.entries(value)) row[key.toLowerCase().replaceAll('_', '')] = v
    for (const key of containers) visit(row[key], depth + 1)
    if (depth > 2) delete row.name
    rows.push(row)
    for (const [key, child] of Object.entries(row)) {
      if (!containers.includes(key) && !/token|cookie|key|album|playlist|song|banner/.test(key)) visit(child, depth + 1)
    }
  }
  visit(data, 0)
  const nickname = profileText(...rows.flatMap(r => [r.nick, r.nickname, r.usernick, r.usernickname, r.name, r.username]))
  // Prefer explicit avatar fields to generic pic/logo, even when nested.
  for (const key of avatarKeys) {
    for (const row of rows) {
      const v = row[key]
      const avatar = avatarUrl(typeof v === 'object' ? profileText(v?.url, v?.pic, v?.picUrl, v?.headUrl) : v)
      if (avatar) return { nickname, avatar }
    }
  }
  return { nickname }
}
