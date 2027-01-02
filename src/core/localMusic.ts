import Spark from 'spark-md5'
import { invoke } from '@tauri-apps/api/core'
import { native } from './http'
import { loadJSON, saveJSON } from './store'
import type { Track } from './types'

export const SUPPORTED_LOCAL_AUDIO_EXTENSIONS = [
  'mp3', 'flac', 'm4a', 'aac', 'ogg', 'wav', 'opus', 'webm',
] as const

export interface LocalLibraryItem {
  id: string
  path: string
  fileName: string
  fileSize: number
  extension: string
  importedAt: number
  lyrics?: string
  track: Track
}

export interface LocalImportReport {
  imported: number
  duplicates: number
  failed: number
  errors: string[]
}

export interface LocalArtistGroup {
  name: string
  tracks: Track[]
  items: LocalLibraryItem[]
  cover?: string
}

export interface LocalAlbumGroup {
  name: string
  artist: string
  tracks: Track[]
  items: LocalLibraryItem[]
  cover?: string
}

export interface ParsedAudioMeta {
  title: string
  artist: string
  album?: string
  durationSec?: number
  lyrics?: string
}

interface ScannedLocalAudioFromRust {
  path: string
  fileName: string
  fileSize: number
  extension: string
  title: string
  artist: string
  album?: string | null
  durationSec?: number | null
  lyrics?: string | null
}

interface RustLocalScanResult {
  items: ScannedLocalAudioFromRust[]
  skipped: number
  errors: string[]
}

const LOCAL_LIBRARY_KEY = 'pc.localMusic.v1'

export function isSupportedAudioFilename(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() || ''
  return (SUPPORTED_LOCAL_AUDIO_EXTENSIONS as readonly string[]).includes(ext)
}

export function parseMetaFromFilename(fileName: string): { title: string; artist: string } {
  const stem = fileName.replace(/\.[^.]+$/, '').trim()
  if (!stem) return { title: '未知曲目', artist: '未知歌手' }
  const sep = stem.match(/^(.+?)\s+-\s+(.+)$/)
  if (sep && sep[1].trim() && sep[2].trim()) {
    return { artist: sep[1].trim(), title: sep[2].trim() }
  }
  return { title: stem, artist: '未知歌手' }
}

function decodeTextBytes(bytes: Uint8Array, encodingByte: number): string {
  try {
    if (encodingByte === 1 || encodingByte === 2) {
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(bytes.subarray(2)).replace(/\0+$/g, '').trim()
      }
      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(bytes.subarray(2)).replace(/\0+$/g, '').trim()
      }
      return new TextDecoder(encodingByte === 2 ? 'utf-16be' : 'utf-16le').decode(bytes).replace(/\0+$/g, '').trim()
    }
    if (encodingByte === 3) {
      return new TextDecoder('utf-8').decode(bytes).replace(/\0+$/g, '').trim()
    }
    return new TextDecoder('latin1').decode(bytes).replace(/\0+$/g, '').trim()
  } catch {
    return ''
  }
}

function synchsafe(b0: number, b1: number, b2: number, b3: number): number {
  return ((b0 & 0x7f) << 21) | ((b1 & 0x7f) << 14) | ((b2 & 0x7f) << 7) | (b3 & 0x7f)
}

function readU32BE(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0
}

function readU32LE(buf: Uint8Array, off: number): number {
  return ((buf[off + 3] << 24) | (buf[off + 2] << 16) | (buf[off + 1] << 8) | buf[off]) >>> 0
}

function readU16LE(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8)) >>> 0
}

function parseId3v2(buf: Uint8Array): Partial<ParsedAudioMeta> {
  if (buf.length < 10 || buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return {}
  const version = buf[3]
  if (version !== 3 && version !== 4) return {}
  const flags = buf[5]
  const tagSize = synchsafe(buf[6], buf[7], buf[8], buf[9])
  let offset = 10
  if (flags & 0x40) {
    if (offset + 4 > buf.length) return {}
    const extSize = version === 4
      ? synchsafe(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3])
      : readU32BE(buf, offset)
    offset += extSize + (version === 3 ? 4 : 0)
  }
  const end = Math.min(buf.length, 10 + tagSize)
  const out: Partial<ParsedAudioMeta> = {}
  while (offset + 10 <= end) {
    const id = String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3])
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    const size = version === 4
      ? synchsafe(buf[offset + 4], buf[offset + 5], buf[offset + 6], buf[offset + 7])
      : readU32BE(buf, offset + 4)
    offset += 10
    if (size <= 0 || offset + size > end) break
    const payload = buf.subarray(offset, offset + size)
    offset += size
    if (id === 'TIT2' && payload.length > 1) {
      const text = decodeTextBytes(payload.subarray(1), payload[0])
      if (text) out.title = text
    } else if (id === 'TPE1' && payload.length > 1) {
      const text = decodeTextBytes(payload.subarray(1), payload[0])
      if (text) out.artist = text
    } else if (id === 'TALB' && payload.length > 1) {
      const text = decodeTextBytes(payload.subarray(1), payload[0])
      if (text) out.album = text
    } else if (id === 'USLT' && payload.length > 4) {
      const enc = payload[0]
      let pos = 4
      const wide = enc === 1 || enc === 2
      while (pos + (wide ? 1 : 0) < payload.length) {
        if (wide ? (payload[pos] === 0 && payload[pos + 1] === 0) : payload[pos] === 0) {
          pos += wide ? 2 : 1
          break
        }
        pos += wide ? 2 : 1
      }
      const lyrics = decodeTextBytes(payload.subarray(pos), enc)
      if (lyrics) out.lyrics = lyrics
    }
  }
  return out
}

function parseFlac(buf: Uint8Array): Partial<ParsedAudioMeta> {
  if (buf.length < 8 || String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) !== 'fLaC') return {}
  let offset = 4
  const out: Partial<ParsedAudioMeta> = {}
  const utf8 = new TextDecoder('utf-8')
  while (offset + 4 <= buf.length) {
    const header = buf[offset]
    const isLast = (header & 0x80) !== 0
    const blockType = header & 0x7f
    const len = (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]
    offset += 4
    if (offset + len > buf.length) break
    const block = buf.subarray(offset, offset + len)
    offset += len

    if (blockType === 0 && block.length >= 18) {
      const sampleRate = (block[10] << 12) | (block[11] << 4) | (block[12] >> 4)
      const totalSamples =
        (block[13] & 0x0f) * 4294967296 + readU32BE(block, 14)
      if (sampleRate > 0 && totalSamples > 0) {
        out.durationSec = totalSamples / sampleRate
      }
    } else if (blockType === 4 && block.length >= 8) {
      let pos = 0
      const vendorLen = readU32LE(block, pos)
      pos += 4 + vendorLen
      if (pos + 4 <= block.length) {
        const count = readU32LE(block, pos)
        pos += 4
        for (let i = 0; i < count && pos + 4 <= block.length; i++) {
          const itemLen = readU32LE(block, pos)
          pos += 4
          if (pos + itemLen > block.length) break
          const entry = utf8.decode(block.subarray(pos, pos + itemLen))
          pos += itemLen
          const eq = entry.indexOf('=')
          if (eq <= 0) continue
          const k = entry.slice(0, eq).toUpperCase()
          const v = entry.slice(eq + 1).trim()
          if (!v) continue
          if (k === 'TITLE') out.title = v
          else if (k === 'ARTIST') out.artist = v
          else if (k === 'ALBUM') out.album = v
          else if (k === 'LYRICS' || k === 'UNSYNCEDLYRICS') out.lyrics = v
        }
      }
    }
    if (isLast) break
  }
  return out
}

function parseWav(buf: Uint8Array): Partial<ParsedAudioMeta> {
  if (buf.length < 12) return {}
  if (String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) !== 'RIFF') return {}
  if (String.fromCharCode(buf[8], buf[9], buf[10], buf[11]) !== 'WAVE') return {}
  let offset = 12
  let byteRate = 0
  let dataSize = 0
  const out: Partial<ParsedAudioMeta> = {}
  const utf8 = new TextDecoder('utf-8')
  while (offset + 8 <= buf.length) {
    const id = String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3])
    const size = readU32LE(buf, offset + 4)
    offset += 8
    if (offset + size > buf.length) break
    if (id === 'fmt ' && size >= 16) {
      byteRate = readU32LE(buf, offset + 8)
    } else if (id === 'data') {
      dataSize = size
    } else if (id === 'LIST' && size >= 4) {
      const listType = String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3])
      if (listType === 'INFO') {
        let pos = offset + 4
        const listEnd = offset + size
        while (pos + 8 <= listEnd) {
          const tag = String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3])
          const tagLen = readU32LE(buf, pos + 4)
          pos += 8
          if (pos + tagLen > listEnd) break
          const val = utf8.decode(buf.subarray(pos, pos + tagLen)).replace(/\0+$/g, '').trim()
          pos += tagLen + (tagLen % 2)
          if (!val) continue
          if (tag === 'INAM') out.title = val
          else if (tag === 'IART') out.artist = val
          else if (tag === 'IPRD') out.album = val
        }
      }
    }
    offset += size + (size % 2)
  }
  if (byteRate > 0 && dataSize > 0) {
    out.durationSec = dataSize / byteRate
  }
  return out
}

function parseMp4Atoms(buf: Uint8Array, start: number, end: number, out: Partial<ParsedAudioMeta>, depth = 0): void {
  if (depth > 8) return
  const utf8 = new TextDecoder('utf-8')
  let offset = start
  while (offset + 8 <= end) {
    const size = readU32BE(buf, offset)
    if (size < 8 || offset + size > end) break
    const type = String.fromCharCode(buf[offset + 4], buf[offset + 5], buf[offset + 6], buf[offset + 7])
    const bodyStart = offset + 8
    const bodyEnd = offset + size

    if (type === 'moov' || type === 'udta' || type === 'ilst') {
      parseMp4Atoms(buf, bodyStart, bodyEnd, out, depth + 1)
    } else if (type === 'meta' && bodyStart + 4 <= bodyEnd) {
      parseMp4Atoms(buf, bodyStart + 4, bodyEnd, out, depth + 1)
    } else if (type === 'mvhd' && bodyStart + 20 <= bodyEnd) {
      const version = buf[bodyStart]
      if (version === 0 && bodyStart + 20 <= bodyEnd) {
        const timescale = readU32BE(buf, bodyStart + 12)
        const duration = readU32BE(buf, bodyStart + 16)
        if (timescale > 0 && duration > 0) out.durationSec = duration / timescale
      }
    } else if (type === '\xa9nam' || type === '\xa9ART' || type === '\xa9alb' || type === '\xa9lyr') {
      let inner = bodyStart
      while (inner + 16 <= bodyEnd) {
        const dSize = readU32BE(buf, inner)
        const dType = String.fromCharCode(buf[inner + 4], buf[inner + 5], buf[inner + 6], buf[inner + 7])
        if (dSize < 16 || inner + dSize > bodyEnd) break
        if (dType === 'data') {
          const text = utf8.decode(buf.subarray(inner + 16, inner + dSize)).trim()
          if (text) {
            if (type === '\xa9nam') out.title = text
            else if (type === '\xa9ART') out.artist = text
            else if (type === '\xa9alb') out.album = text
            else if (type === '\xa9lyr') out.lyrics = text
          }
          break
        }
        inner += dSize
      }
    }
    offset = bodyEnd
  }
}

export function parseAudioMetadataBytes(bytes: Uint8Array, fileName: string): ParsedAudioMeta {
  const fallback = parseMetaFromFilename(fileName)
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  let parsed: Partial<ParsedAudioMeta> = {}
  if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    parsed = parseId3v2(bytes)
  } else if (bytes.length >= 4 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'fLaC') {
    parsed = parseFlac(bytes)
  } else if (bytes.length >= 12 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF') {
    parsed = parseWav(bytes)
  } else if (ext === 'm4a' || ext === 'mp4' || (bytes.length >= 8 && String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]) === 'ftyp')) {
    parseMp4Atoms(bytes, 0, bytes.length, parsed)
  }
  return {
    title: parsed.title?.trim() || fallback.title,
    artist: parsed.artist?.trim() || fallback.artist,
    album: parsed.album?.trim() || undefined,
    durationSec: parsed.durationSec && Number.isFinite(parsed.durationSec) && parsed.durationSec > 0
      ? Math.round(parsed.durationSec)
      : undefined,
    lyrics: parsed.lyrics?.trim() || undefined,
  }
}

export function normalizeLocalPathKey(path: string): string {
  return path.trim().replace(/\\/g, '/').toLowerCase()
}

export function isDuplicateLocalItem(
  candidate: { path: string; title: string; artist: string; durationSec?: number },
  existing: readonly LocalLibraryItem[],
): boolean {
  const normPath = normalizeLocalPathKey(candidate.path)
  if (existing.some((item) => normalizeLocalPathKey(item.path) === normPath)) {
    return true
  }
  const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  const t = norm(candidate.title)
  const a = norm(candidate.artist)
  if (!t) return false
  return existing.some((item) => {
    if (norm(item.track.title) !== t || norm(item.track.artist) !== a) return false
    if (candidate.durationSec && item.track.durationSec) {
      return Math.abs(candidate.durationSec - item.track.durationSec) <= 2
    }
    return false
  })
}

export function buildLocalLibraryItem(input: {
  path: string
  fileName: string
  fileSize: number
  extension: string
  meta: ParsedAudioMeta
  objectUrl?: string
  importedAt?: number
}): LocalLibraryItem {
  const id = 'local_' + Spark.hash(normalizeLocalPathKey(input.path)).slice(0, 16)
  const raw: Record<string, string> = {
    localPath: input.path,
    localImported: '1',
    extension: input.extension.toLowerCase(),
  }
  if (input.objectUrl) raw.localObjectUrl = input.objectUrl
  if (input.meta.lyrics) raw.localLyrics = input.meta.lyrics
  const track: Track = {
    id,
    platform: 'local',
    platformId: id,
    title: input.meta.title,
    artist: input.meta.artist,
    album: input.meta.album,
    durationSec: input.meta.durationSec,
    raw,
  }
  return {
    id,
    path: input.path,
    fileName: input.fileName,
    fileSize: input.fileSize,
    extension: input.extension.toLowerCase(),
    importedAt: input.importedAt ?? Date.now(),
    lyrics: input.meta.lyrics,
    track,
  }
}

export function groupLocalByArtist(items: readonly LocalLibraryItem[]): LocalArtistGroup[] {
  const map = new Map<string, LocalLibraryItem[]>()
  for (const item of items) {
    const artist = item.track.artist?.trim() || '未知歌手'
    const bucket = map.get(artist)
    if (bucket) bucket.push(item)
    else map.set(artist, [item])
  }
  return [...map.entries()]
    .map(([name, list]) => ({
      name,
      items: list,
      tracks: list.map((x) => x.track),
      cover: list.find((x) => x.track.cover)?.track.cover,
    }))
    .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'zh-Hans-CN'))
}

export function groupLocalByAlbum(items: readonly LocalLibraryItem[]): LocalAlbumGroup[] {
  const map = new Map<string, LocalLibraryItem[]>()
  for (const item of items) {
    const album = item.track.album?.trim() || '未分类专辑'
    const bucket = map.get(album)
    if (bucket) bucket.push(item)
    else map.set(album, [item])
  }
  return [...map.entries()]
    .map(([name, list]) => {
      const artists = new Set(list.map((x) => x.track.artist?.trim() || '未知歌手'))
      const artist = artists.size === 1 ? [...artists][0] : '多位歌手'
      return {
        name,
        artist,
        items: list,
        tracks: list.map((x) => x.track),
        cover: list.find((x) => x.track.cover)?.track.cover,
      }
    })
    .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'zh-Hans-CN'))
}

export function loadLocalLibrary(): LocalLibraryItem[] {
  const list = loadJSON<LocalLibraryItem[]>(LOCAL_LIBRARY_KEY, [])
  return Array.isArray(list)
    ? list.filter((item) => item && typeof item.id === 'string' && typeof item.path === 'string' && item.track)
    : []
}

export function saveLocalLibrary(items: LocalLibraryItem[]): void {
  // Never persist ephemeral browser blob URLs across reloads
  const serializable = items.map((item) => {
    if (!item.track.raw?.localObjectUrl) return item
    const { localObjectUrl: _, ...restRaw } = item.track.raw
    return {
      ...item,
      track: { ...item.track, raw: restRaw },
    }
  })
  saveJSON(LOCAL_LIBRARY_KEY, serializable)
}

export async function pickLocalAudioFilesNative(): Promise<string[]> {
  if (!native()) throw Error('桌面文件选择器仅在桌面端可用')
  return invoke<string[]>('pick_local_audio_files')
}

export async function pickLocalMusicFolderNative(): Promise<string | null> {
  if (!native()) throw Error('桌面文件夹选择器仅在桌面端可用')
  return invoke<string | null>('pick_local_music_folder')
}

export async function scanLocalPathsNative(
  paths: string[],
  existing: readonly LocalLibraryItem[],
): Promise<{ added: LocalLibraryItem[]; report: LocalImportReport }> {
  if (!native()) throw Error('扫描本地路径需要桌面端')
  const result = await invoke<RustLocalScanResult>('scan_local_music', { paths })
  const added: LocalLibraryItem[] = []
  const report: LocalImportReport = {
    imported: 0,
    duplicates: 0,
    failed: result.errors.length,
    errors: result.errors.slice(0, 10),
  }
  const combined = [...existing]
  for (const row of result.items) {
    const meta: ParsedAudioMeta = {
      title: row.title,
      artist: row.artist,
      album: row.album || undefined,
      durationSec: row.durationSec ?? undefined,
      lyrics: row.lyrics || undefined,
    }
    if (isDuplicateLocalItem({ path: row.path, title: meta.title, artist: meta.artist, durationSec: meta.durationSec }, combined)) {
      report.duplicates++
      continue
    }
    const item = buildLocalLibraryItem({
      path: row.path,
      fileName: row.fileName,
      fileSize: row.fileSize,
      extension: row.extension,
      meta,
    })
    added.push(item)
    combined.unshift(item)
    report.imported++
  }
  return { added, report }
}

export async function importBrowserAudioFiles(
  files: Iterable<File>,
  existing: readonly LocalLibraryItem[],
): Promise<{ added: LocalLibraryItem[]; report: LocalImportReport }> {
  const added: LocalLibraryItem[] = []
  const report: LocalImportReport = { imported: 0, duplicates: 0, failed: 0, errors: [] }
  const combined = [...existing]
  const fileList = [...files]
  const lrcMap = new Map<string, File>()
  for (const f of fileList) {
    if (/\.lrc$/i.test(f.name)) {
      const stem = f.name.replace(/\.lrc$/i, '').toLowerCase()
      lrcMap.set(stem, f)
    }
  }
  for (const file of fileList) {
    if (!isSupportedAudioFilename(file.name)) continue
    try {
      const slice = await file.slice(0, Math.min(file.size, 512 * 1024)).arrayBuffer()
      const meta = parseAudioMetadataBytes(new Uint8Array(slice), file.name)
      if (!meta.lyrics) {
        const stem = file.name.replace(/\.[^.]+$/, '').toLowerCase()
        const sidecar = lrcMap.get(stem)
        if (sidecar) {
          meta.lyrics = (await sidecar.text()).trim() || undefined
        }
      }
      const pseudoPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
      if (isDuplicateLocalItem({ path: pseudoPath, title: meta.title, artist: meta.artist, durationSec: meta.durationSec }, combined)) {
        report.duplicates++
        continue
      }
      const ext = file.name.split('.').pop()?.toLowerCase() || 'mp3'
      const objectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : undefined
      const item = buildLocalLibraryItem({
        path: pseudoPath,
        fileName: file.name,
        fileSize: file.size,
        extension: ext,
        meta,
        objectUrl,
      })
      added.push(item)
      combined.unshift(item)
      report.imported++
    } catch (e) {
      report.failed++
      report.errors.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { added, report }
}

export async function registerLocalMusicPathsNative(paths: string[]): Promise<void> {
  if (!native() || !paths.length) return
  await invoke('register_local_music_paths', { paths })
}

export async function resolveLocalAudioUrl(track: Track): Promise<{ url: string; extension?: string }> {
  const ext = track.raw?.extension || track.raw?.localPath?.split('.').pop()?.toLowerCase()
  if (track.raw?.localObjectUrl) {
    return { url: track.raw.localObjectUrl, extension: ext }
  }
  const path = track.raw?.localPath
  if (!path) throw Error('本地音乐缺少文件路径')
  if (!native()) throw Error('网页预览模式下刷新后需重新导入本地文件')
  const url = await invoke<string>('open_local_audio', { path })
  if (!url) throw Error('未能打开本地音频文件')
  return { url, extension: ext }
}
