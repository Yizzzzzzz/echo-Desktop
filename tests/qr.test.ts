import { beforeEach, expect, it, vi } from 'vitest'
import { createQr, pollQr } from '../src/qr'
import type { Reply } from '../src/http'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }))

function reply(data: unknown, setCookies: string[] = []): Reply {
  return { status: 200, bodyText: JSON.stringify(data), bodyBase64: '', headers: {}, finalUrl: '', setCookies }
}
beforeEach(() => { invoke.mockReset() })

it('喜马拉雅精确使用 gen 和 check 路径，保留会话但仅接收本次响应的凭据', async () => {
  invoke.mockResolvedValueOnce(reply({ qrId: 'qr1', img: 'a' }, ['seed=test']))
    .mockResolvedValueOnce(reply({ ret: 32000 }))
    .mockResolvedValueOnce(reply({ ret: 0 }))
    .mockResolvedValueOnce(reply({ ret: 32001 }))
  const { session } = await createQr('ximalaya')
  expect(invoke.mock.calls[0][1].input.url).toBe('https://passport.ximalaya.com/web/qrCode/gen?level=L')
  expect((await pollQr('ximalaya', session)).state).toBe('waiting')
  const { headers, url } = invoke.mock.calls[1][1].input
  expect(url).toMatch(/^https:\/\/passport\.ximalaya\.com\/web\/qrCode\/check\/qr1\/\d+$/)
  expect(headers.Cookie).toBe('seed=test')
  expect((await pollQr('ximalaya', session)).state).toBe('waiting')
  expect((await pollQr('ximalaya', session)).state).toBe('expired')
  expect(invoke).toHaveBeenCalledTimes(4)
})

it('QQ 逐步接收重定向 Cookie、授权码和音乐凭据', async () => {
  invoke.mockResolvedValueOnce({ ...reply({}, ['qrsig=abc']), bodyBase64: 'eA==' })
    .mockResolvedValueOnce({ ...reply({}), bodyText: "ptuiCB('0','0','https://ptlogin2.qq.com/check_sig','0','ok','测试')" })
    .mockResolvedValueOnce(reply({}, ['p_skey=temporary']))
    .mockResolvedValueOnce({ ...reply({}), status: 302, headers: { location: 'https://y.qq.com/?code=demo' } })
    .mockResolvedValueOnce(reply({ code: 0, req: { code: 0, data: { musicid: 123, musickey: 'key' } } }))
  const { session } = await createQr('qq')
  const result = await pollQr('qq', session)
  expect(result.state).toBe('success')
  expect(result.cookie).toContain('qqmusic_uin=123')
  expect(result.cookie).not.toContain('temporary')
  expect(invoke.mock.calls[1][1].input.url).toContain('ptqrtoken=108966')
  expect(invoke.mock.calls[3][1].input.followRedirects).toBe(false)
  expect(JSON.parse(invoke.mock.calls[4][1].input.body).req.param.code).toBe('demo')
})
