import type { PlatformId, Track } from './types'
import { loadJSON, saveJSON, trackIdentity } from './store'

export interface BlockedTrack {
  key: string
  title: string
  artist: string
  platform: PlatformId
  blockedAt: number
}

export interface BlockedArtist {
  name: string
  normalized: string
  blockedAt: number
}

export interface BlocklistState {
  tracks: BlockedTrack[]
  artists: BlockedArtist[]
}

const BLOCKLIST_KEY = 'pc.blocklist.v1'

export function normalizeArtistToken(name: string): string {
  return String(name || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

export function splitArtistNames(artist: string | undefined | null): string[] {
  const raw = String(artist || '').trim()
  if (!raw) return []
  const parts = raw
    .split(/\s*(?:[/,，、&+]|\s+x\s+|\b(?:feat|ft)\.?(?=\s|$))\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of parts) {
    const norm = normalizeArtistToken(part)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    out.push(part)
  }
  return out
}

export function loadBlocklist(): BlocklistState {
  const raw = loadJSON<Partial<BlocklistState>>(BLOCKLIST_KEY, {})
  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks.filter((item): item is BlockedTrack => Boolean(item && typeof item.key === 'string'))
    : []
  const artists = Array.isArray(raw.artists)
    ? raw.artists.filter(
        (item): item is BlockedArtist =>
          Boolean(item && typeof item.name === 'string' && typeof item.normalized === 'string'),
      )
    : []
  return { tracks, artists }
}

export function saveBlocklist(state: BlocklistState): void {
  saveJSON(BLOCKLIST_KEY, state)
}

export function addBlockedTrack(state: BlocklistState, track: Track, now = Date.now()): { state: BlocklistState; added: boolean } {
  const key = trackIdentity(track)
  if (state.tracks.some((item) => item.key === key)) {
    return { state, added: false }
  }
  const entry: BlockedTrack = {
    key,
    title: track.title,
    artist: track.artist || '未知歌手',
    platform: track.platform,
    blockedAt: now,
  }
  return {
    state: {
      tracks: [entry, ...state.tracks],
      artists: state.artists,
    },
    added: true,
  }
}

export function removeBlockedTrack(state: BlocklistState, key: string): BlocklistState {
  return {
    tracks: state.tracks.filter((item) => item.key !== key),
    artists: state.artists,
  }
}

export function addBlockedArtist(state: BlocklistState, artistName: string, now = Date.now()): { state: BlocklistState; added: boolean } {
  const clean = artistName.trim()
  const normalized = normalizeArtistToken(clean)
  if (!normalized || state.artists.some((item) => item.normalized === normalized)) {
    return { state, added: false }
  }
  const entry: BlockedArtist = {
    name: clean,
    normalized,
    blockedAt: now,
  }
  return {
    state: {
      tracks: state.tracks,
      artists: [entry, ...state.artists],
    },
    added: true,
  }
}

export function removeBlockedArtist(state: BlocklistState, normalized: string): BlocklistState {
  const norm = normalizeArtistToken(normalized)
  return {
    tracks: state.tracks,
    artists: state.artists.filter((item) => item.normalized !== norm),
  }
}

export function isTrackBlockedInState(track: Track | undefined | null, state: BlocklistState): boolean {
  if (!track) return false
  const key = trackIdentity(track)
  if (state.tracks.some((item) => item.key === key)) return true
  if (!state.artists.length) return false
  const blockedSet = new Set(state.artists.map((a) => a.normalized))
  const fullNorm = normalizeArtistToken(track.artist)
  if (fullNorm && blockedSet.has(fullNorm)) return true
  return splitArtistNames(track.artist).some((part) => blockedSet.has(normalizeArtistToken(part)))
}

export function filterBlockedTracks(tracks: readonly Track[], state: BlocklistState): Track[] {
  return tracks.filter((track) => !isTrackBlockedInState(track, state))
}
