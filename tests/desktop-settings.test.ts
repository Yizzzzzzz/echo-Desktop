import { afterEach, expect, test, vi } from 'vitest'
import { version } from '../src-tauri/tauri.conf.json'
import { closeDecision, resolveTheme, themePreference } from '../src/core/desktop'
import { checkUpdate, compareVersions, currentVersion, updateUrl } from '../src/core/updates'

test('displayed version matches the desktop bundle', () => {
  expect(currentVersion).toBe(version)
})

test.each([
  ['1.10.0', '1.9.9', 1],
  ['0.9.8', '1.0.0', -1],
  ['v2.1.3', '2.1.3', 0],
  ['0.1.1', '0.1.0', 1],
] as const)('compare %s with %s', (a, b, result) => {
  expect(compareVersions(a, b)).toBe(result)
})

test.each(['', '1.2', '1.2.beta', '1.0.0.4', '9007199254740992.0.0'])('reject malformed version %s', value => {
  expect(() => compareVersions(value, '1.0.0')).toThrow('版本号')
})

afterEach(() => vi.unstubAllGlobals())

test('update errors preserve HTTP status, valid manifests expose only newer releases', async () => {
  const release = {
    version: '99.0.0', versionCode: 100, notes: '测试', publishedAt: '2026-12-31T00:00:00Z',
    downloadUrl: 'https://43.226.36.54/echo.exe',
  }
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(Response.json(release))
    .mockResolvedValueOnce(Response.json({ ...release, version: currentVersion }))
    .mockResolvedValueOnce(Response.json({ ...release, downloadUrl: 'file:///tmp/test' }))
  vi.stubGlobal('fetch', fetch)
  await expect(checkUpdate()).rejects.toThrow('HTTP 503')
  expect(fetch).toHaveBeenCalledWith(updateUrl, expect.anything())
  await expect(checkUpdate()).resolves.toEqual(release)
  await expect(checkUpdate()).resolves.toBeNull()
  await expect(checkUpdate()).rejects.toThrow('清单')
})

test('unknown and unset close preferences always prompt', () => {
  expect([undefined, 'invalid', 'ask', 'exit', 'tray'].map(closeDecision))
    .toEqual(['ask', 'ask', 'ask', 'exit', 'tray'])
})

test('new users track changes in system appearance, even after returning from OLED', () => {
  expect(themePreference({}).colorMode).toBe('system')
  expect(resolveTheme('system', 'oled', true)).toBe('midnight')
  expect(resolveTheme('system', 'midnight', false)).toBe('light')
})

test('legacy manual choices remain fixed across system changes', () => {
  expect(themePreference({ glassTheme: 'midnight' }).colorMode).toBe('dark')
  expect(themePreference({ colorMode: 'light' }).glassTheme).toBe('light')
  expect(resolveTheme('dark', 'oled', false)).toBe('oled')
  expect(resolveTheme('light', 'light', true)).toBe('light')
})

test.each([
  '43.226.36.54@evil.com', 'user:pass@43.226.36.54', '@43.226.36.54',
  '43.226.36.54.evil.com', '43.226.36.54:444', 'example.org', '8.8.8.8',
  'localhost', '127.0.0.2', '10.0.0.1', '172.16.0.1', '192.168.1.1',
  '169.254.1.1', '[::1]', '[fc00::1]', '[fe80::1]',
].map(host => 'https://' + host + '/setup.exe').concat('http://43.226.36.54/setup.exe'))(
  'reject update download outside the trusted origin or with credentials %s', async downloadUrl => {
    vi.stubGlobal('fetch', async () => Response.json({
      version: '99.0.0', versionCode: 100, notes: '', publishedAt: '2026-12-31', downloadUrl,
    }))
    await expect(checkUpdate()).rejects.toThrow('更新清单字段异常')
  })
