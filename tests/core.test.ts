import { describe, expect, it } from 'vitest'
import { cookieHeader, mergeCookies, parseCookieHeader, parseSetCookies } from '../src/http'
import { decryptUrl, hash33, validLx, xmSign, xmState } from '../src/protocol'
import { parseKuwo } from '../src/platforms'

describe('喜马拉雅', () => {
  it('等待、过期和确认严格区分', () => {
    expect(xmState(32000)).toBe('waiting')
    expect(xmState(32001)).toBe('expired')
    expect(xmState(0)).toBe('waiting')
    expect(xmState(0, 'token')).toBe('success')
    expect(xmState(403)).toBe('failed')
  })
  it('与移动端固定时间和随机数的签名相符', async () => {
    const nonce = Uint8Array.of(26, 43, 60, 77, 94, 111)
    expect(await xmSign(1735344000000, nonce)).toBe('&&qgoQPGkPg3U_eOov7C_qumoXAEzk6i9HpfT0FzLlsdmFr2vY-YdvJnbLAoZsUGYB_2')
  })
  it('解析 v3 测试地址并保留明文链接', () => {
    const vector = 'erUmHHfIZDbHCavIdUK4N68Qx0K8W1DmGI1d4ApOfSwBIknVd4oayezZ_lv9BIk5-KQZPOe2BMjB5Ta4sK4bg6cql-SjEBESExQVFhcYGRobHB0eHw'
    const plain = 'https://aod.cos.tx.xmcdn.com/storages/test-audio-128.m4a?sign=abc_123'
    expect(decryptUrl(vector)).toBe(plain)
    expect(decryptUrl(plain)).toBe(plain)
  })
})

it('QQ 轮询使用零初值，授权使用 5381', () => {
  expect(hash33('')).toBe(0)
  expect(hash33('abc')).toBe(108966)
  expect(hash33('Echo-QR_2026')).toBe(327955960)
  expect(hash33('abc', 5381)).toBe(193485963)
})

it('Cookie 解析保留等号、特殊名和过期日期中的逗号', () => {
  const jar = parseSetCookies([
    '1&_token=a==; Expires=Thu, 01 Jan 2099 00:00:00 GMT; HttpOnly, theme=blue; Path=/',
    'qrsig=old; Secure',
  ])
  expect(jar).toEqual({ '1&_token': 'a==', theme: 'blue', qrsig: 'old' })
  const update = parseSetCookies(['qrsig=old; Max-Age=0', 'theme=red'])
  expect(cookieHeader(mergeCookies(jar, update))).toBe('1&_token=a==; theme=red')
  expect(parseCookieHeader('MUSIC_U=ab=; Path=/; Secure; uid=99')).toEqual({ MUSIC_U: 'ab=', uid: '99' })
})

it('LX 只要求 lx. 加上任意一种初始化标记', () => {
  expect(validLx("lx.send('inited', {})")).toBe(true)
  expect(validLx('const e = lx.EVENT_NAMES')).toBe(true)
  expect(validLx('lx.request()')).toBe(false)
  expect(validLx('window.inited = true')).toBe(false)
})

it('酷我兼容单引号与标准 JSON', () => {
  expect(parseKuwo("{'title':'Echo\\'s 音乐'}")).toEqual({ title: "Echo's 音乐" })
  expect(parseKuwo('{"title":"a\'b"}')).toEqual({ title: "a'b" })
})
