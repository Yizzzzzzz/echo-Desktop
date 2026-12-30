import { test } from 'vitest'
import assert from 'node:assert/strict'
import { abortable, request } from '../src/core/http'
import { EchoPlayer } from '../src/core/player'
import { PreviewOnlyError } from '../src/core/race'
import { resetNegativeCache, resolveOnce, resolveTrack } from '../src/core/resolve'
import { listSources } from '../src/core/sources'
import { loadJSON, saveJSON } from '../src/core/store'
import type { Track } from '../src/core/types'

// P0-03 / P1-01 / P1-06 / P1-07 regression tests (review-core-by-agy.md).
const track: Track = { platform: 'qq', id: 'qq:1', platformId: '1', title: '测试', artist: '甲', durationSec: 180 }
const disabled = [{ id: 'off', name: 'off', text: 'lx.send("inited",{sources:{}})', origin: '', enabled: false }]

// The GD limiter is module-global; jump its clock past the 60s window so
// tests do not rate-limit each other.
let clockOffset = 0
async function withFetch(fn: (u: URL) => unknown, task: () => Promise<void>, sources: unknown[] = []) {
  const oldFetch = globalThis.fetch, oldSources = loadJSON('sources', [])
  const realNow = performance.now.bind(performance)
  clockOffset += 61000
  performance.now = () => realNow() + clockOffset
  saveJSON('sources', sources)
  resetNegativeCache()
  globalThis.fetch = async input => {
    const body = await fn(new URL(String(input)))
    return new Response(JSON.stringify(body))
  }
  try { await task() } finally {
    performance.now = realNow
    globalThis.fetch = oldFetch
    saveJSON('sources', oldSources)
    resetNegativeCache()
  }
}
const kugouCandidate = {
  data: { info: [{ audio_id: 2, filename: '甲 - 测试', singername: '甲', songname: '测试', duration: 180, hash: 'abc', album_id: 0 }] }
}
const gdRow = (source: string) => [{ source, id: '9', name: '测试', artist: ['甲'] }]

test('P0-03 native http_request rejects on abort instead of hanging on invoke', async () => {
  const host = globalThis as unknown as Record<string, unknown>
  const oldWindow = host.window
  host.window = globalThis
  host.__TAURI_INTERNALS__ = { invoke: () => new Promise(() => { }) }
  try {
    const started = Date.now()
    await assert.rejects(request('https://example.org/a', { signal: AbortSignal.timeout(20) }))
    assert.ok(Date.now() - started < 1000)
    const controller = new AbortController()
    const pending = abortable(new Promise(() => { }), controller.signal)
    controller.abort()
    await assert.rejects(pending)
  } finally {
    delete host.__TAURI_INTERNALS__
    if (oldWindow === undefined) delete host.window
    else host.window = oldWindow
  }
})

test('P1-06 GD preview from the faster source does not discard the other source', async () => {
  await withFetch(async u => {
    if (u.hostname === 'mobilecdn.kugou.com') return { data: { info: [] } }
    assert.equal(u.hostname, 'music-api.gdstudio.xyz')
    const source = u.searchParams.get('source')!
    if (u.searchParams.get('types') === 'search') return gdRow(source)
    if (source === 'joox') await new Promise(r => setTimeout(r, 50))
    return { url: source === 'netease' ? 'https://cdn.test/a.mp3?is_trial=1' : 'https://cdn.test/full.mp3' }
  }, async () => {
    assert.equal((await resolveOnce(track)).url, 'https://cdn.test/full.mp3')
  })
})

test('P1-01 preview elimination reruns the race excluding the preview URL', async () => {
  let gateway = 0
  await withFetch(u => {
    if (u.hostname === 'mobilecdn.kugou.com') return kugouCandidate
    if (u.hostname === 'gateway.kugou.com') {
      gateway++
      return gateway === 1
        ? { status: 1, error_code: 0, is_free_part: 1, url: 'https://cdn.test/preview.mp3', timeLength: 30 }
        : { status: 1, error_code: 0, is_free_part: 0, url: 'https://cdn.test/full.mp3', timeLength: 180 }
    }
    return [] // GD: no match
  }, async () => {
    assert.equal((await resolveOnce(track)).url, 'https://cdn.test/full.mp3')
    assert.equal(gateway, 2)
  })
})

test('P1-01 preview-only failure is bounded to 2 retry rounds and writes no negative cache', async () => {
  let gateway = 0, full = false
  await withFetch(u => {
    if (u.hostname === 'mobilecdn.kugou.com') return kugouCandidate
    if (u.hostname === 'gateway.kugou.com') {
      gateway++
      return full
        ? { status: 1, error_code: 0, is_free_part: 0, url: 'https://cdn.test/full.mp3', timeLength: 180 }
        : { status: 1, error_code: 0, is_free_part: 1, url: 'https://cdn.test/preview' + gateway + '.mp3', timeLength: 30 }
    }
    return []
  }, async () => {
    await assert.rejects(resolveOnce(track), PreviewOnlyError)
    assert.equal(gateway, 3) // initial round + maxPreviewRetryRounds
    full = true
    // A 60s negative-cache entry would skip the cross lane here.
    assert.equal((await resolveOnce(track)).url, 'https://cdn.test/full.mp3')
  })
})

test('P1-06 resolveTrack probe retry shares the single GD attempt', async () => {
  let gdSearches = 0
  await withFetch(u => {
    if (u.hostname === 'music-api.gdstudio.xyz') { gdSearches++; return [] }
    return { data: { info: [] } }
  }, async () => {
    await assert.rejects(resolveTrack(track))
    assert.equal(gdSearches, 2) // netease + joox, first attempt only
  }, disabled)
})

test('P1-01 aborting resolveOnce unblocks a hanging cross-platform search', async () => {
  const oldFetch = globalThis.fetch, oldSources = loadJSON('sources', [])
  saveJSON('sources', [])
  globalThis.fetch = () => new Promise(() => { })
  try {
    const controller = new AbortController()
    const started = Date.now()
    const pending = resolveOnce(track, '320k', false, controller.signal)
    setTimeout(() => controller.abort(), 20)
    await assert.rejects(pending)
    assert.ok(Date.now() - started < 1000)
  } finally {
    globalThis.fetch = oldFetch
    saveJSON('sources', oldSources)
  }
})

test('P1-07 recover retries another candidate before probing all sources', async () => {
  let gateway = 0
  class FakeAudio {
    private value = ''
    get src() { return this.value }
    set src(v: string) {
      this.value = v
      this.duration = 180
      queueMicrotask(() => this.onloadedmetadata?.())
    }
    volume = 0; readyState = 0; duration = NaN; currentTime = 0; error = null
    preload = ''; ondurationchange = null; ontimeupdate = null
    onplaying = null; onwaiting = null; onpause = null; onended = null
    onloadedmetadata: (() => void) | null = null
    onerror: (() => void) | null = null
    pause() { } load() { } removeAttribute() { }
    async play() {
      if (this.src.includes('first')) setTimeout(() => this.onerror?.(), 0)
    }
  }
  const host = globalThis as unknown as Record<string, unknown>
  const oldAudio = host.Audio
  host.Audio = FakeAudio
  try {
    await withFetch(u => {
      if (u.hostname === 'mobilecdn.kugou.com') return kugouCandidate
      if (u.hostname === 'gateway.kugou.com') {
        gateway++
        return { status: 1, error_code: 0, is_free_part: 0, url: 'https://cdn.test/' + (gateway === 1 ? 'first' : 'second') + '.mp3', timeLength: 180 }
      }
      return []
    }, async () => {
      const player = new EchoPlayer()
      await player.playTracks([track])
      await new Promise(r => setTimeout(r, 100))
      assert.equal(player.resolved?.url, 'https://cdn.test/second.mp3')
      assert.equal(player.state.error, undefined)
      assert.equal(gateway, 2)
      assert.equal(listSources()[0].probe, undefined) // no full probe happened
    }, disabled)
  } finally {
    if (oldAudio === undefined) delete host.Audio
    else host.Audio = oldAudio
  }
})
