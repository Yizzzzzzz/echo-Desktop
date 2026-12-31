import { clean, cover, desktop, duration, enc, postJSON, request, unique, validUrl, type Row } from './http'
import type { Track, PlaylistResult, ResolvedAudio } from './types'

const music = 'https://music.youtube.com'
const web = 'https://www.youtube.com'
const locale = () => ({ hl: 'zh-CN', gl: 'JP', utcOffsetMinutes: -new Date().getTimezoneOffset() })
async function bootstrap() {
  const { body } = await request(music + '/', { headers: { 'User-Agent': desktop } })
  const field = (key: string) => body.match(new RegExp('"' + key + '"\\s*:\\s*"([^"]+)"'))?.[1] || ''
  const key = field('INNERTUBE_API_KEY')
  if (!key) throw Error('YouTube Music 初始化失败')
  return { key, visitorData: field('VISITOR_DATA'), clientVersion: field('INNERTUBE_CLIENT_VERSION') || '1.20260403.09.00' }
}
type Config = Awaited<ReturnType<typeof bootstrap>>
async function api(config: Config, path: string, body: Row) {
  const { key, visitorData, clientVersion } = config
  const context = {
    client: { clientName: 'WEB_REMIX', clientVersion, visitorData, ...locale(), userAgent: desktop, platform: 'DESKTOP' },
    user: { lockedSafetyMode: false }, request: { internalExperimentFlags: [], sessionIndex: 0 }
  }
  let url = music + '/youtubei/v1/' + path + '?prettyPrint=false&key=' + enc(key)
  if (path === 'search' && body.continuation) url += '&ctoken=' + enc(body.continuation) + '&continuation=' + enc(body.continuation)
  return postJSON(url, { ...body, context }, {
    Origin: music, 'X-Origin': music, Referer: music + '/', 'User-Agent': desktop,
    'X-Goog-Visitor-Id': visitorData, 'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': clientVersion
  })
}
function nodes(root: Row, key: string): Row[] {
  const out: Row[] = []
  function walk(x: Row) {
    if (!x || typeof x !== 'object') return
    if (x[key]) out.push(x[key])
    else Object.values(x).forEach(walk)
  }
  walk(root)
  return out
}
function continuation(r: Row): string | undefined {
  return nodes(r, 'nextContinuationData')[0]?.continuation || nodes(r, 'continuationCommand')[0]?.token
}
function items(root: Row) {
  return nodes(root, 'musicResponsiveListItemRenderer').map(r => {
    const runs: Row[][] = (r.flexColumns || []).map((c: Row) => c.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [])
    const title = clean(runs[0]?.[0]?.text)
    const videoId = r.playlistItemData?.videoId || nodes(r, 'watchEndpoint')[0]?.videoId
    const browseId = r.navigationEndpoint?.browseEndpoint?.browseId || runs[0]?.[0]?.navigationEndpoint?.browseEndpoint?.browseId
    const image = nodes(r, 'musicThumbnailRenderer')[0]?.thumbnail?.thumbnails?.at(-1)?.url
    const parts = runs.slice(1).flat()
    const time = r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text || parts.find(x => /^\d+:\d+/.test(x.text))?.text
    const artists = parts.filter(x => x.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('UC'))
    return {
      title, videoId, browseId, cover: cover(image), durationSec: duration(time),
      artist: clean(artists.map(x => x.text).join('、') || parts[0]?.text)
    }
  })
}
function songs(r: Row): Track[] {
  return unique(items(r).filter(x => x.videoId && x.title).map(({ videoId, browseId, ...x }): Track => ({
    ...x, platform: 'youtube', platformId: videoId, id: 'youtube:' + videoId
  })))
}
export async function ytSearch(query: string, page: number) {
  const config = await bootstrap()
  let token: string | undefined
  for (let p = 1; ; p++) {
    const r = await api(config, 'search', { query, params: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D', continuation: token })
    if (p === page) return songs(r)
    token = continuation(r)
    if (!token) return []
  }
}
export async function ytLists(query: string): Promise<PlaylistResult[]> {
  const config = await bootstrap()
  const results = await Promise.all(['EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ%3D', 'EgeKAQQoAEABagoQAxAEEAoQCRAF'].map(async params =>
    items(await api(config, 'search', { query, params })).filter(x => x.browseId && x.title)
      .map((x): PlaylistResult => ({ platform: 'youtube', id: x.browseId, title: x.title, cover: x.cover }))))
  return unique(results.flat())
}
export async function ytBrowse(browseId: string) {
  const config = await bootstrap(), list: Track[] = [], seen = new Set<string>()
  let token: string | undefined
  do {
    const r = await api(config, 'browse', token ? { continuation: token } : { browseId })
    list.push(...songs(nodes(r, 'musicPlaylistShelfRenderer')[0] || r))
    token = continuation(r)
    if (!token || seen.has(token)) break
    seen.add(token)
  } while (true)
  return unique(list)
}
export async function ytLyrics(videoId: string) {
  const config = await bootstrap()
  const next = await api(config, 'next', { videoId, isAudioOnly: true })
  const browseId = nodes(next, 'browseEndpoint').find(x => x.browseId?.startsWith('MPLYt'))?.browseId
  if (!browseId) return ''
  const r = await api(config, 'browse', { browseId })
  return nodes(r, 'musicDescriptionShelfRenderer')[0]?.description?.runs?.map((x: Row) => x.text).join('') || ''
}
export async function ytDirect(videoId: string): Promise<ResolvedAudio> {
  const { key, visitorData } = await bootstrap()
  const url = web + '/youtubei/v1/player?prettyPrint=false&id=' + enc(videoId) + '&key=' + enc(key)
  const profiles = [
    {
      id: '101', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      clientName: 'VISIONOS', clientVersion: '0.1', deviceMake: 'Apple', deviceModel: 'RealityDevice14,1', osName: 'visionOS', osVersion: '1.3.21O771'
    },
    {
      id: '28', ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      clientName: 'ANDROID_VR', clientVersion: '1.65.10', deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12L', androidSdkVersion: 32
    },
  ]
  return Promise.any(profiles.map(async ({ id, ua, ...profile }): Promise<ResolvedAudio> => {
    const client = { ...profile, ...locale(), platform: 'MOBILE', visitorData, userAgent: id === '28' ? ua : undefined }
    const context = { client, user: { lockedSafetyMode: false }, request: { useSsl: true, internalExperimentFlags: [], consistencyTokenJars: [] } }
    const r = await postJSON(url, { context, videoId, contentCheckOk: true, racyCheckOk: true }, {
      'User-Agent': ua, Origin: web, Referer: web + '/', 'X-YouTube-Client-Name': id, 'X-YouTube-Client-Version': profile.clientVersion,
      'X-Goog-Visitor-Id': visitorData, 'X-Goog-Api-Format-Version': '2'
    })
    const formats: Row[] = r.streamingData?.adaptiveFormats || []
    const best = formats.filter(f => f.mimeType?.startsWith('audio/') && validUrl(f.url)).sort((a, b) => b.bitrate - a.bitrate)[0]
    if (r.playabilityStatus?.status !== 'OK' || !best) throw Error(r.playabilityStatus?.reason || '无可用音频直链')
    return { url: best.url, kind: 'direct', headers: { 'User-Agent': ua }, sourceName: 'YouTube', extension: best.mimeType.includes('webm') ? 'webm' : 'm4a' }
  }))
}

export interface YoutubeHomeItem {
  kind: 'track' | 'playlist' | 'artist' | 'album'
  id: string
  title: string
  subtitle: string
  cover?: string
  track?: Track
}
export interface YoutubeHomeShelf { title: string, items: YoutubeHomeItem[], continuation?: string }
function ytText(node?: Row): string {
  return clean(node?.simpleText || node?.runs?.map((r: Row) => r.text).join(''))
}
function homeItem(item: Row): YoutubeHomeItem[] {
  const r = item.musicTwoRowItemRenderer || item.musicResponsiveListItemRenderer
  if (!r) return []
  const flex: Row[] = (r.flexColumns || []).map((c: Row) => c.musicResponsiveListItemFlexColumnRenderer?.text)
  const title = ytText(r.title || flex[0])
  if (!title) return []
  const subs: Row[] = r.subtitle ? [r.subtitle] : flex.slice(1)
  const subtitle = subs.map(ytText).join(' · ')
  const image = cover(nodes(r, 'musicThumbnailRenderer')[0]?.thumbnail?.thumbnails?.at(-1)?.url)
  const endpoint = r.navigationEndpoint
  const browse = endpoint?.browseEndpoint || nodes(flex[0], 'browseEndpoint')[0]
  const video = endpoint?.watchEndpoint?.videoId || r.playlistItemData?.videoId
  const id = browse?.browseId
  const page = browse?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || ''
  const common = { title, subtitle, cover: image }
  if (id) {
    const kind = id.startsWith('UC') || page.endsWith('_ARTIST') ? 'artist'
      : /^(MPRE|OLAK)/.test(id) || page.endsWith('_ALBUM') ? 'album' : 'playlist'
    return [{ ...common, kind, id }]
  }
  if (!video) return []
  const runs = subs.flatMap(s => s?.runs || [])
  const artist = runs.filter(r => r.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('UC')).map(r => r.text).join('、')
  const time = ytText(r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text) || subtitle.match(/\b(?:\d+:)?\d+:\d{2}\b/)?.[0]
  return [{ ...common, kind: 'track', id: video, track: { platform: 'youtube', platformId: video,
    id: 'youtube:' + video, title, artist, cover: image, durationSec: duration(time) } }]
}
export async function youtubeHome(token?: string) {
  const root = await api(await bootstrap(), 'browse', token ? { continuation: token } : { browseId: 'FEmusic_home' })
  if (root.error) throw Error(root.error.message || 'YouTube Music 首页访问失败')
  const box = nodes(root, 'sectionListRenderer')[0] || nodes(root, 'sectionListContinuation')[0]
  const sections: Row[] = box?.contents || nodes(root, 'appendContinuationItemsAction')[0]?.continuationItems || []
  const shelves: YoutubeHomeShelf[] = []
  for (const section of sections) {
    const r = section.musicCarouselShelfRenderer || section.musicShelfRenderer || section.gridRenderer
    if (!r) continue
    const title = ytText(r.header?.musicCarouselShelfBasicHeaderRenderer?.title || r.header?.gridHeaderRenderer?.title || r.title)
    const entries: Row[] = r.contents || r.items || []
    const items = entries.flatMap(homeItem)
    if (items.length) shelves.push({ title, items, continuation: continuation(r) })
  }
  if (!shelves.length) throw Error('YouTube Music 首页没有可解析的推荐栏目')
  return { shelves, continuation: continuation(box?.continuations || sections.filter(r => r.continuationItemRenderer)) }
}
