import { test } from 'vitest'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { applyProbes, directories, musicInfo } from '../src/core/sources'
import { parseLyrics } from '../src/core/lyrics'
import { xmAudio, xmSign } from '../src/core/ximalaya'
import { xmStatus, hash33 } from '../src/core/login'
import { avatarUrl, musicProfile, xmProfile } from '../src/core/accountProfile'
import { weapi } from '../src/core/signing'
import { GdLimit, gdMatches, preview, prompt, race, ranked, type Lane, type Priority } from '../src/core/race'
import { resumable } from '../src/core/player'
import { publicMedia } from '../src/core/together'
import { tracks, wbiQuery } from '../src/core/search'
import {
  downloadTrack, EchoPlayer, fetchLyrics, getStats, playlistTracks, recordPlay, searchTracks,
  searchPlaylists, PLATFORMS, saveJSON, saveAccount, getAccounts, removeAccount, type Track, type Probe
} from '../src/core/index'

const track: Track = { platform: 'netease', id: 'netease:1', platformId: '1', title: '测试', artist: '甲、乙', durationSec: 180 }
const xm: Track = { ...track, platform: 'ximalaya', id: 'ximalaya:1' }
const url = 'https://audio.xmcdn.com/demo.m4a'
const ok = (data: unknown) => new Response(JSON.stringify(data))
async function mockHttp(fn: (url: URL, init: RequestInit) => unknown, task: () => Promise<void>) {
  const old = globalThis.fetch
  globalThis.fetch = async (url, opts) => ok(fn(new URL(String(url)), opts || {}))
  try { await task() } finally { globalThis.fetch = old }
}
test('Android XimalayaParserTest signature vector', async () => {
  assert.equal(await xmSign(1735344000000, '1a2b3c4d', '5e6f'), '&&qgoQPGkPg3U_eOov7C_qumoXAEzk6i9HpfT0FzLlsdmFr2vY-YdvJnbLAoZsUGYB_2')
})
test('iOS PlatformAccountTests WEAPI known answer', async () => {
  const r = new URLSearchParams(await weapi({ type: 1, id: 12345 }, '0123456789abcdef'))
  assert.equal(r.get('params'), 'Y0HGDdsJLeIumLqZt94JVcilFotSNWMdK/XYDmbX4LieHriHJk8Yn5ot9MQ4h/0J')
  assert.equal(r.get('encSecKey'), '35701388baf89fed412e11269b9c76625d095ecaf17f03fa018abe19ea2d38b9' +
    '49debf242ee39a71ca1f6cda71b1b86a45aa909ee27f7e78e267d34e732f0de9' +
    '48206c3340a788d0003372183e2f753c1f78b66ac23d134ac1fc9b993156520e' +
    'a826b8aa89a962d4491b4b8d7e08738e1da9b07aa39bf4a7ef0b1c210728cd52')
})
test('QQ hash33 and GTK agree with iOS overflow vectors', () => {
  assert.equal(hash33('qrsig_overflow_test_123456'), 82766412)
  assert.equal(hash33('p_skey_overflow_test_123456', 5381), 915067030)
})
test('Ximalaya poll status requires a token and prioritizes expiry and risk', () => {
  assert.equal(xmStatus(32000, '二维码已失效', false), 'waiting')
  assert.equal(xmStatus(32001, '', true), 'expired')
  assert.equal(xmStatus(32000, '', true), 'success')
  assert.equal(xmStatus(0, '', false), 'waiting')
  assert.equal(xmStatus(3001, '', true), 'error')
  assert.equal(xmStatus(-1, '已扫码，请确认', false), 'scanned')
})
test('Ximalaya media host, permission and trial gates precede playback', () => {
  assert.equal(xmAudio({ playUrl64: 'l3eIPrV-sUKB0zM_JNSxH4sqyJnLTAtRdgacA_xABScAAQIDBAUGBwgJCgsMDQ4P' }, false), url)
  assert.equal(xmAudio({ data: { playUrlList: [{ type: 'V224', url: url + '.low' }, { type: 'V164', url }] } }, false), url)
  assert.throws(() => xmAudio({ playUrl64: 'https://notxmcdn.com/demo' }, false))
  assert.throws(() => xmAudio({ playUrl64: url, isPaid: true }, false))
  assert.throws(() => xmAudio({ isPaid: true, isAuthorized: false, playUrl64: url }, true))
  assert.throws(() => xmAudio({ isTrial: true, playUrl64: url }, true))
  assert.throws(() => xmAudio({ duration: 80, playUrl64: url }, true, 120))
})
test('Ximalaya resume thresholds and download prohibition', async () => {
  assert.equal(resumable(4, 100), false)
  assert.equal(resumable(5, 100), true)
  assert.equal(resumable(95, 100), false)
  assert.equal(resumable(980, 1000), false)
  await assert.rejects(downloadTrack(xm), /喜马拉雅/)
})
test('Ximalaya signed searches, album fallback, static transcript, no cross search', async () => {
  await mockHttp((u, opts) => {
    assert.match(new Headers(opts.headers).get('xm-sign') || '', /^&&.+_2$/)
    if (u.pathname === '/revision/search') {
      assert.equal(u.searchParams.get('rows'), '30')
      return { ret: 200, data: { result: { response: { docs: [{ id: 123, title: '<em>节目</em>', nickname: '主播' }] } } } }
    }
    if (u.pathname === '/mobile/v1/album/track/') return { data: { list: [] } }
    if (u.pathname === '/revision/play/v1/show') return { data: { tracksAudioPlay: [{ trackId: 1, trackName: '第一集' }], hasMore: false } }
    if (u.pathname === '/revision/track/simple') return { data: { trackInfo: { draft: '段落一\n段落二' } } }
    throw Error('unexpected ' + u.href)
  }, async () => {
    assert.equal((await searchTracks('ximalaya', '节目'))[0].title, '节目')
    assert.equal((await searchPlaylists('ximalaya', '节目'))[0].id, '123')
    assert.equal((await playlistTracks('ximalaya', '123'))[0].raw?.albumId, '123')
    assert.deepEqual(await fetchLyrics(xm), [{ timeSec: 0, text: '段落一' }, { timeSec: 0, text: '段落二' }])
  })
})
test('platform mappings keep LX IDs, hash variants and duration units', () => {
  assert.equal(PLATFORMS.length, 8)
  const kg = tracks('kugou', [{ audio_id: 1, songname: '一', hash: 'a', '320hash': 'b', sqhash: 'c', duration: 185 }])[0]
  assert.equal(musicInfo(kg)._types.flac.hash, 'c')
  assert.equal(musicInfo(kg).interval, '3:05')
  assert.equal(tracks('kuwo', [{ MUSICRID: 'MUSIC_45', SONGNAME: '标题' }])[0].platformId, '45')
  assert.equal(tracks('netease', [{ id: 1, name: '一', dt: 180000 }])[0].durationSec, 180)
  assert.equal(tracks('bilibili', [{ bvid: 'BV1', title: '一', duration: '1:02:03' }])[0].durationSec, 3723)
  assert.equal(tracks('qq', [{ mid: 'Q', title: '一', singer: [{ name: '乙' }] }])[0].artist, '乙')
  assert.equal(tracks('migu', [{ id: 2, name: '一', rateFormats: [{ formatType: 'SQ' }] }])[0].raw?.formats, 'SQ')
})
test('WBI parameter filtering and sorted signature input', () => {
  const key = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ab'
  const result = wbiQuery({ keyword: "a !'()*", cid: 1 }, key, 123)
  assert.match(result, /^cid=1&keyword=a%20&wts=123&w_rid=[\da-f]{32}$/)
  assert.equal(result, wbiQuery({ cid: 1, keyword: 'a ' }, key, 123))
})
test('QRC, YRC, KRC and multi-tag LRC use absolute seconds', () => {
  const qrc = parseLyrics('<LyricInfo LyricContent="[1000,900]甲(1000,300)乙(1300,600)"/>')
  assert.deepEqual(qrc[0].words, [{ timeSec: 1, text: '甲' }, { timeSec: 1.3, text: '乙' }])
  assert.equal(parseLyrics('[1000,900](1000,300,0)甲(1300,600,0)乙')[0].text, '甲乙')
  assert.equal(parseLyrics('[1000,900]<0,300,0>甲<300,600,0>乙')[0].words?.[1].timeSec, 1.3)
  assert.deepEqual(parseLyrics('[offset:-500]\n[00:01.50][00:02.50]甲').map(x => x.timeSec), [1, 2])
})
test('QQ requests unencrypted QRC before LRC', async () => {
  const calls: number[] = []
  await mockHttp(u => {
    if (u.hostname === 'u.y.qq.com') {
      const { req } = JSON.parse(u.searchParams.get('data')!)
      calls.push(req.param.qrc)
      assert.equal(req.param.crypt, 0)
      return { req: { code: 0, data: { lyric: btoa('[500,500]A(500,500)') } } }
    }
    return {}
  }, async () => {
    const lines = await fetchLyrics({ ...track, platform: 'qq' })
    assert.deepEqual(calls, [1])
    assert.equal(lines[0].words?.[0].timeSec, .5)
  })
})
test('Gitee discovery includes new directories and rejects path segments', () => {
  const entries = ['new', 'a', 'new', '..', 'foo/bar', ''].map(name => ({ name, type: 'dir' }))
  assert.deepEqual(directories([...entries, { type: 'file', name: 'test.js' }]), ['a', 'new'])
})
test('manual off, automatic recovery, stable latency order and all-timeout protection', () => {
  const items = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id, text: '', origin: '', enabled: i > 1, autoDisabled: i === 1 }))
  const ready: Probe = { status: 'available', elapsedMs: 5, platforms: ['KG'] }
  const timeout: Probe = { ...ready, status: 'timeout' }
  const r = applyProbes(items, new Map([['a', ready], ['b', ready], ['c', timeout], ['d', { ...ready, elapsedMs: 2 }]]))
  assert.deepEqual(r.map(s => [s.id, s.enabled]), [['d', true], ['a', false], ['b', true], ['c', false]])
  assert.deepEqual(applyProbes(items, new Map(items.map(s => [s.id, timeout]))).map(x => x.enabled), [false, false, true, true])
})
test('offline probe round (unavailable/mixed, or only manual-off available) disables nothing', () => {
  const items = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id, text: '', origin: '', enabled: i > 1, autoDisabled: i === 1 }))
  const ready: Probe = { status: 'available', elapsedMs: 5, platforms: ['KG'] }
  const timeout: Probe = { ...ready, status: 'timeout' }
  const unavailable: Probe = { ...ready, status: 'unavailable' }
  const switches = (r: ReturnType<typeof applyProbes>) => r.map(s => [s.id, s.enabled, s.autoDisabled])
  const preserved = [['a', false, false], ['b', false, true], ['c', true, false], ['d', true, false]]
  // Offline / DNS failure: every script reports unavailable, not timeout.
  assert.deepEqual(switches(applyProbes(items, new Map(items.map(s => [s.id, unavailable])))), preserved)
  // One unavailable among timeouts must not unlock mass-disable either.
  assert.deepEqual(switches(applyProbes(items, new Map([['a', timeout], ['b', unavailable], ['c', timeout], ['d', timeout]]))), preserved)
  // The only available source was manually switched off: keep the rest enabled.
  assert.deepEqual(switches(applyProbes(items, new Map([['a', ready], ['b', timeout], ['c', unavailable], ['d', timeout]]))), preserved)
  // With a usable enabled source, failures are still auto-disabled.
  const r = applyProbes(items, new Map([['a', unavailable], ['b', ready], ['c', unavailable], ['d', timeout]]))
  assert.deepEqual(r.map(s => [s.id, s.enabled]), [['b', true], ['a', false], ['c', false], ['d', false]])
})
test('matching rejects singer mismatch and duration drift, prefers exact versions', () => {
  const rows = ranked(track, [{ ...track, title: '测试 (Live)' }, { ...track, artist: '丙' }, { ...track, durationSec: 211 }, track])
  assert.deepEqual(rows.map(x => x.exact), [true, false])
  assert.ok(gdMatches(track, '测试', ['乙', '甲']))
  assert.ok(!gdMatches(track, '测试 (Live)', ['乙', '甲']))
  assert.ok(!gdMatches(track, '测试', ['乙']))
})
test('GD rolling limits apply to every request', () => {
  const limit = new GdLimit()
  for (let i = 0; i < 5; i++) assert.ok(limit.acquire(0))
  assert.ok(!limit.acquire(9999))
  for (let i = 0; i < 5; i++) assert.ok(limit.acquire(10000))
  assert.ok(!limit.acquire(59999))
  assert.ok(limit.acquire(60000))
})
test('rejects membership prompts, short clips and local room URLs', () => {
  assert.ok(preview(100, 59))
  assert.ok(!preview(100, 60))
  assert.ok(prompt('https://music.test/a?is_trial=1'))
  assert.ok(!prompt('https://vip.example.com/song?signature=preview'))
  assert.ok(!publicMedia('http://127.1/a'))
  assert.ok(!publicMedia('http://[::1]/a'))
  assert.ok(publicMedia(url))
})
const audio = (sourceName: string) => ({ sourceName, url: 'https://test.invalid/' + sourceName })
function lane(priority: Priority, ms: number, name: string, fail = false): Lane {
  return {
    best: priority, run: signal => new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail ? reject(Error()) : resolve({ priority, audio: audio(name) }), ms)
      signal.addEventListener('abort', () => clearTimeout(timer))
    })
  }
}
test('direct within 650ms beats faster exact', async () => {
  assert.equal((await race([lane(1, 0, 'exact'), lane(0, 40, 'direct')])).sourceName, 'direct')
})
test('alternate stops waiting after 400ms if only exact is outstanding', async () => {
  assert.equal((await race([lane(2, 0, 'alternate'), lane(1, 550, 'exact')])).sourceName, 'alternate')
})
test('direct arriving after grace cannot displace the winner', async () => {
  assert.equal((await race([lane(1, 0, 'exact'), lane(0, 850, 'direct')])).sourceName, 'exact')
})
test('GD starts immediately after primary exhaustion and otherwise waits 3s', async () => {
  let when = performance.now()
  assert.equal((await race([lane(0, 10, 'fail', true)], async () => audio('gd'))).sourceName, 'gd')
  assert.ok(performance.now() - when < 1000)
  when = performance.now()
  assert.equal((await race([lane(0, 4000, 'slow')], async () => audio('gd'))).sourceName, 'gd')
  assert.ok(performance.now() - when >= 2950)
})
test('persistence and player state do not need a DOM at import', () => {
  saveAccount({ platform: 'qq', cookie: 'test=1' })
  assert.equal(getAccounts().qq.cookie, 'test=1')
  removeAccount('qq')
  assert.equal(getAccounts().qq, undefined)
  const p = new EchoPlayer()
  p.setVolume(2)
  assert.equal(p.state.volume, 1)
  saveJSON('stats', { totalPlays: 0, totalSeconds: 0, byPlatform: {}, recent: [] })
  recordPlay(track, 5)
  recordPlay(track, 7)
  assert.equal(getStats().recent.length, 1)
  assert.equal(getStats().totalSeconds, 12)
  assert.equal(getStats().byPlatform.netease, 2)
})

test('default restoration follows the live directory and keeps local scripts', async () => {
  const { importSource, restoreDefaultSources, listSources, deleteSources, setSourceEnabled } = await import('../src/core/sources')
  saveJSON('sources', [])
  const local = await importSource('/* @name local */ lx.send("inited", {sources:{kw:{}}})')
  setSourceEnabled(local.id, false)
  const previous = globalThis.fetch
  globalThis.fetch = async input => {
    const u = new URL(String(input))
    if (u.pathname.startsWith('/api/v5/')) return ok([{ type: 'dir', name: '新增目录' }, { type: 'file', name: 'readme' }])
    assert.equal(decodeURIComponent(u.pathname), '/a269180/echo-public/raw/master/sources/新增目录/latest.js')
    return new Response('/* @name default */ lx.send("inited",{sources:{wy:{}}})')
  }
  try {
    await restoreDefaultSources()
    const result = await restoreDefaultSources()
    assert.equal(result.length, 2)
    assert.equal(listSources().find(s => s.id === local.id)?.enabled, false)
    assert.deepEqual(deleteSources(result.map(s => s.id)), [])
    await assert.rejects(importSource('<html>lx.send("inited")</html>'))
  } finally { globalThis.fetch = previous }
})

test('LX worker handshake, form request, JSON callback, quality fallback and trial rejection', async () => {
  if (typeof Worker === 'undefined') return
  const { importSource, probeSources, scriptAudio, deleteSources } = await import('../src/core/sources')
  const s = await importSource(`/* @name Local worker fixture */
    const {on,send,request,EVENT_NAMES,utils}=globalThis.lx
    on(EVENT_NAMES.request,({source,action,info})=>new Promise((resolve,reject)=>{
      if(source!=='wy'||action!=='musicUrl'||info.type!=='128k') return reject(Error('bad LX payload'))
      request('https://fixture.example.org/resolve',{method:'POST',form:{id:info.musicInfo.songmid}},
        (err,res,body)=>{
          if(err||res.statusCode!==200||body!==res.body) reject(Error('bad response'))
          else resolve({url:body.url,isTrial:body.trial})
        })
    }))
    setTimeout(()=>send(EVENT_NAMES.inited,{status:true,sources:{wy:{qualitys:['128k']}}}),1)
  `)
  let trial = false
  try {
    const result = await probeSources()
    assert.deepEqual(result.find(x => x.id === s.id)?.probe?.platforms, ['WY'])
    await mockHttp((u, init) => {
      assert.equal(u.hostname, 'fixture.example.org')
      assert.equal(init.body, 'id=1')
      return { url: 'https://fixture.example.org/test.mp3', trial }
    }, async () => {
      const signal = new AbortController().signal
      assert.equal((await scriptAudio(s, track, '320k', signal)).url, 'https://fixture.example.org/test.mp3')
      trial = true
      await assert.rejects(scriptAudio(s, track, '320k', signal), /完整音频/)
    })
  } finally { deleteSources([s.id]) }
})

test('LX classic-worker session: sloppy mode, inited-then-throw, pendingStart, buffer utf8/hex', async () => {
  const { startLxScript } = await import('../src/core/lx.worker')
  // Run the nested classic-worker code in a vm context, bridging postMessage.
  const run = (text: string, musicInfo?: Record<string, unknown>) => new Promise<Record<string, any>>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('LX session timed out')), 2000)
    startLxScript({ text, metadata: { name: 'fixture' }, musicInfo, quality: '128k' }, {
      send: msg => { if (msg.tag === 'done' || msg.tag === 'failure') { clearTimeout(timer); resolve(msg) } },
      http: (_url, _options, cb) => { cb(null, { statusCode: 200, headers: {}, body: {} }, {}); return () => { } },
      spawn: code => {
        let onMessage: (msg: any) => void = () => { }
        const listeners: Array<(e: any) => void> = []
        const sandbox: Record<string, any> = {
          console, setTimeout, clearTimeout, queueMicrotask, TextEncoder, TextDecoder, atob, btoa,
          postMessage: (msg: any) => queueMicrotask(() => onMessage(msg)),
          addEventListener: (_type: string, cb: (e: any) => void) => listeners.push(cb)
        }
        sandbox.globalThis = sandbox
        sandbox.self = sandbox
        vm.createContext(sandbox)
        queueMicrotask(() => vm.runInContext(code, sandbox))
        return {
          postMessage: msg => queueMicrotask(() => listeners.forEach(cb => cb({ data: msg }))),
          terminate: () => { },
          onMessage: cb => { onMessage = cb },
          onError: () => { }
        }
      }
    })
  })
  // Inited followed by a top-level throw must not fake a successful probe.
  const crashed = await run(`lx.send('inited', { sources: { wy: {} } }); throw Error('boom')`)
  assert.equal(crashed.tag, 'failure')
  assert.match(crashed.message, /boom/)
  // Async inited after top-level completion still completes the probe.
  const probed = await run(`setTimeout(() => lx.send('inited', { sources: { wy: { qualitys: ['128k'] } } }), 5)`)
  assert.deepEqual(probed, { tag: 'done', platforms: ['wy'] })
  // Sloppy-mode undeclared assignment, handler registered asynchronously after
  // inited (pendingStart), and UTF-8/hex buffer round-trips.
  const resolved = await run(`
    undeclared = [
      lx.utils.buffer.bufToString('中文', 'base64'),
      lx.utils.buffer.bufToString('ab', 'hex'),
      lx.utils.buffer.from('5Lit5paH', 'base64'),
      lx.utils.buffer.from('e4b8ade69687', 'hex'),
      lx.utils.crypto.md5('abc')
    ].join(':')
    lx.send('inited', { sources: { wy: { qualitys: ['128k'] } } })
    setTimeout(() => lx.on('request', () => ({ url: 'https://example.org/' + undeclared })), 5)
  `, { source: 'wy', songmid: '1' })
  assert.equal(resolved.tag, 'done')
  assert.equal(resolved.result.url,
    'https://example.org/5Lit5paH:6162:中文:中文:900150983cd24fb0d6963f7d28e17f72')
})

test('YouTube Music bootstrap, POST search and unsigned audio response', async () => {
  const { ytDirect } = await import('../src/core/youtube')
  const previous = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    if (u.pathname === '/') return ok({ INNERTUBE_API_KEY: 'test', INNERTUBE_CLIENT_VERSION: 'v', VISITOR_DATA: 'local' })
    assert.equal(u.searchParams.get('key'), 'test')
    const data = JSON.parse(String(init?.body))
    if (u.pathname === '/youtubei/v1/search') {
      assert.equal(data.query, 'abc')
      assert.equal(data.params, 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D')
      return ok({
        contents: [{
          musicResponsiveListItemRenderer: {
            playlistItemData: { videoId: 'v1' },
            flexColumns: ['标题', '歌手', '3:10'].map(text => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text }] } } }))
          }
        }]
      })
    }
    assert.equal(u.pathname, '/youtubei/v1/player')
    assert.equal(data.videoId, 'v1')
    return ok({ playabilityStatus: { status: 'OK' }, streamingData: { adaptiveFormats: [{ url: 'https://media.example.org/a', mimeType: 'audio/mp4' }] } })
  }
  try {
    const [song] = await searchTracks('youtube', 'abc')
    assert.equal(song.durationSec, 190)
    assert.equal((await ytDirect(song.platformId)).extension, 'm4a')
  } finally { globalThis.fetch = previous }
})

test('late audio callbacks cannot overwrite a newer track or restart a paused player', async () => {
  const previous = globalThis.Audio
  class FakeAudio {
    static instances: FakeAudio[] = []
    paused = true
    readyState = 1
    duration = 180
    currentTime = 0
    onplaying = () => { }
    onpause = () => { }
    ontimeupdate = () => { }
    constructor() { FakeAudio.instances.push(this) }
    async play() { this.paused = false; this.onplaying() }
    pause() { this.paused = true; this.onpause() }
    removeAttribute() { }
    load() { }
  }
  globalThis.Audio = FakeAudio as unknown as typeof Audio
  const p = new EchoPlayer()
  const song2 = { ...track, id: 'netease:2', platformId: '2' }
  const remote = { tracks: [track, song2], index: 0, mode: 'sequence' as const, playing: true, position: 0, audio: audio('a') }
  try {
    await p.applyRoom(remote)
    const old = FakeAudio.instances[0]
    assert.equal(p.state.playing, true)
    await p.applyRoom({ ...remote, index: 1, playing: false, position: 30, audio: audio('b') })
    old.currentTime = 120
    old.ontimeupdate()
    old.onplaying()
    assert.equal(p.state.current?.id, song2.id)
    assert.equal(p.state.positionSec, 30)
    assert.equal(p.state.playing, false)
    p.seek(500)
    assert.equal(p.state.positionSec, 180)
    await p.toggle()
    assert.equal(p.state.playing, true)
    await p.playTracks([])
    assert.equal(p.state.current, undefined)
  } finally { globalThis.Audio = previous }
})

test('room join, member secret, authenticated socket, sequence, stale state and leave', async () => {
  const { joinTogether } = await import('../src/core/together')
  const previous = globalThis.WebSocket
  const state = { roomId: 'AB1', version: 2, settings: { allowMemberControl: true }, queue: [], currentIndex: -1, playback: { state: 'paused', basePositionMs: 0 } }
  const seen: string[] = [], sent: Record<string, unknown>[] = []
  let created!: (s: Socket) => void
  const connected = new Promise<Socket>(resolve => { created = resolve })
  class Socket {
    url: string
    readyState = 1
    onopen = () => { }
    onmessage = (e: { data: string }) => { void e }
    constructor(url: string) { this.url = String(url); created(this) }
    send(msg: string) { sent.push(JSON.parse(msg)) }
    close() { }
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  let left = false
  try {
    await mockHttp((u, o) => {
      if (u.pathname === '/api/rooms/AB1/join') {
        assert.equal(JSON.parse(String(o.body)).nickname, '测试')
        return { ok: true, roomId: 'AB1', memberSecret: 'test', state, role: 'controller', token: 'token1' }
      }
      assert.equal(u.pathname, '/api/rooms/AB1/leave')
      assert.equal(new Headers(o.headers).get('Authorization'), 'Bearer token1')
      left = true
      return { ok: true }
    }, async () => {
      const handle = joinTogether({ server: 'https://room.example.org', name: '测试!', room: 'ab1', onEvent: e => seen.push(e.type) })
      try {
        handle.send({ type: 'SEEK', positionMs: 1000 })
        const ws = await connected
        ws.onopen()
        assert.equal(ws.url, 'wss://room.example.org/api/rooms/AB1/ws?token=token1')
        assert.equal(sent[0].clientSequence, 1)
        ws.onmessage({ data: JSON.stringify({ type: 'stale', state: { ...state, version: 1 } }) })
        assert.deepEqual(seen, ['state'])
      } finally { handle.close() }
      assert.ok(left)
    })
  } finally { globalThis.WebSocket = previous }
})

test('mobile profile aliases prefer user fields, normalize URLs and skip absent or unsafe data', () => {
  assert.deepEqual(musicProfile({ nick_name: ' 甲 ', pic: '//a/{size}/kg.jpg' }), { nickname: '甲', avatar: 'https://a/400/kg.jpg' })
  assert.deepEqual(musicProfile({ nick: '外层', info: { nick: '乙', avatar: { url: 'http://a/qq' } } }),
    { nickname: '乙', avatar: 'https://a/qq' })
  assert.deepEqual(musicProfile({ logo: '//a/logo', userInfo: { nickName: '丙', figureurl_qq_2: '//a/head' } }),
    { nickname: '丙', avatar: 'https://a/head' })
  assert.equal(musicProfile({ nickname: ' NuLl ', album: { name: '歌单' } }).nickname, undefined)
  assert.equal(musicProfile({ headUrl: 'javascript:bad', avatar: {} }).avatar, undefined)
  assert.equal(avatarUrl('https://user:pass@example.org/a'), undefined)
  assert.equal(xmProfile({ avatar: 'null', smallPic: '//a/xm' }).avatar, 'https://a/xm')
})

test('all five login sessions follow provider polling and credential exchange', async () => {
  const { startQrLogin, loadJSON } = await import('../src/core/index')
  const replies: Array<{ path: string, body: unknown, cookies?: string[], headers?: Record<string, string> }> = []
  type LoginRequest = { url: string, headers: Record<string, string>, body?: string }
  const requests: LoginRequest[] = []
  const previousDevice = loadJSON<unknown>('kg.device', null)
  const host = globalThis as unknown as Record<string, unknown>
  const previousWindow = host.window
  host.window = globalThis
  host.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, { request }: { request: LoginRequest }) => {
      if (cmd === 'netease_device') return JSON.stringify({ token: '', cookies: '' })
      requests.push(request)
      assert.equal(cmd, 'http_request')
      const step = replies.shift()!
      assert.ok(new URL(request.url).pathname.startsWith(step.path))
      return { body: typeof step.body === 'string' ? step.body : JSON.stringify(step.body), cookies: step.cookies || [], headers: step.headers || {}, status: 200 }
    }
  }
  try {
    const bili = '/x/passport-login/web/qrcode/'
    replies.push({ path: bili + 'generate', body: { code: 0, data: { url: 'https://example.org/scan', qrcode_key: 'abc' } } })
    const b = await startQrLogin('bilibili')
    for (const [code, status] of [[86101, 'waiting'], [86090, 'scanned'], [86038, 'expired']]) {
      replies.push({ path: bili + 'poll', body: { code: 0, data: { code } } })
      assert.equal((await b.poll()).status, status)
    }
    assert.equal((await b.poll()).status, 'expired')
    const biliSuccess = async (nav: unknown) => {
      replies.push({ path: bili + 'generate', body: { code: 0, data: { url: 'https://example.org/scan', qrcode_key: 'abc' } } },
        { path: bili + 'poll', body: { code: 0, data: { code: 0 } }, cookies: ['SESSDATA=new; Path=/'] },
        { path: '/x/web-interface/nav', body: nav, cookies: ['SESSDATA=; Max-Age=0'] })
      const login = await startQrLogin('bilibili')
      const result = await login.poll()
      assert.equal(result.status, 'success')
      assert.equal(requests.at(-1)?.headers.Cookie, 'SESSDATA=new')
      assert.equal(result.account?.cookie, 'SESSDATA=new')
      return result.account!
    }
    const account = await biliSuccess({ code: 0, data: { mid: 42, isLogin: true, uname: ' 测试 ', face: '//a/bili' } })
    assert.equal(account.nickname, '测试')
    assert.equal(account.avatar, 'https://a/bili')
    saveAccount(account)
    assert.deepEqual(getAccounts().bilibili, account)
    removeAccount('bilibili')
    const withoutProfile = await biliSuccess('invalid JSON')
    assert.equal(withoutProfile.avatar, undefined)
    assert.equal(withoutProfile.nickname, undefined)
    replies.push({ path: '/web/qrCode/gen', body: { ret: 0, qrId: 'A', img: 'AA==' } },
      { path: '/web/qrCode/check/A/', body: { ret: 32000 } },
      { path: '/web/qrCode/check/A/', body: { ret: 0 }, cookies: ['1%26_token=fake==; Path=/'] },
      { path: '/revision/main/getCurrentUser', body: { ret: 200, data: { uid: 42, nickName: '测试', headImg: 'group1/x.jpg' } } })
    const x = await startQrLogin('ximalaya')
    assert.equal((await x.poll()).status, 'waiting')
    assert.deepEqual((await x.poll()).account, { platform: 'ximalaya', cookie: '1&_token=fake==', nickname: '测试',
      avatar: 'https://imagev2.xmcdn.com/group1/x.jpg' })
    saveJSON('kg.device', { mid: '123', dfid: 'test' })
    replies.push({ path: '/v2/qrcode', body: { data: { qrcode: 'X' } } })
    const k = await startQrLogin('kugou')
    for (const [status, expected] of [[1, 'waiting'], [2, 'scanned'], [4, 'success']]) {
      replies.push({ path: '/v2/get_userinfo_qrcode', body: { data: { status, userid: 12, token: 'test', nick_name: '酷狗昵称' } } })
      if (status === 4) replies.push({ path: '/v3/get_my_info', body: { data: { nickname: '旧昵称', user_pic: '//a/{size}/kg' } } })
      assert.equal((await k.poll()).status, expected)
    }
    assert.deepEqual((await k.poll()).account, { platform: 'kugou', cookie: 'userid=12; token=test', nickname: '酷狗昵称', avatar: 'https://a/400/kg' })
    assert.equal(requests.at(-1)?.headers['x-router'], 'usercenter.kugou.com')
    replies.push({ path: '/weapi/login/qrcode/unikey', body: { code: 200, unikey: 'A' } })
    const n = await startQrLogin('netease')
    for (const [code, expected] of [[801, 'waiting'], [802, 'scanned'], [803, 'success']]) {
      replies.push({ path: '/weapi/login/qrcode/client/login', body: { code, cookie: 'MUSIC_U=fake; Path=/' } })
      if (code === 803) replies.push({ path: '/weapi/w/nuser/account/get', body: { code: 200, profile: { userId: 123, nickname: '云', avatarUrl: 'http://a/wy' } } })
      assert.equal((await n.poll()).status, expected)
    }
    assert.equal((await n.poll()).account?.nickname, '云')
    assert.equal((await n.poll()).account?.avatar, 'https://a/wy')
    replies.push({ path: '/ptqrshow', body: 'AA==', cookies: ['qrsig=abc'] },
      { path: '/ptqrlogin', body: "ptuiCB('66','0','','0','','')" },
      { path: '/ptqrlogin', body: "ptuiCB('67','0','','0','','')" },
      { path: '/ptqrlogin', body: "ptuiCB('0','0','https://graph.qq.com/test','0','','测试')" },
      { path: '/test', body: '', cookies: ['p_skey=fake'] },
      { path: '/oauth2.0/authorize', body: '', headers: { location: 'https://y.qq.com/?code=test' } },
      { path: '/cgi-bin/musicu.fcg', body: { code: 0, req: { code: 0, data: { musicid: 123, musickey: 'test' } } } },
      { path: '/cgi-bin/musicu.fcg', body: { code: 0, req: { code: 0, data: { info: { headUrl: '//a/qq' } } } } })
    const qq = await startQrLogin('qq')
    assert.equal((await qq.poll()).status, 'waiting')
    assert.equal((await qq.poll()).status, 'scanned')
    const qqAccount = (await qq.poll()).account
    assert.match(qqAccount?.cookie || '', /qqmusic_key=test/)
    assert.equal(qqAccount?.nickname, '测试')
    assert.equal(qqAccount?.avatar, 'https://a/qq')
    assert.equal(JSON.parse(requests.at(-1)!.body!).req.method, 'GetLoginUserInfo')
    assert.equal(requests.at(-1)?.headers.Cookie, qqAccount?.cookie)
    assert.equal(replies.length, 0)
  } finally {
    saveJSON('kg.device', previousDevice)
    delete host.__TAURI_INTERNALS__
    if (previousWindow === undefined) delete host.window
    else host.window = previousWindow
  }
})
