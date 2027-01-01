import type { Playlist } from '../../core/types';
import type { RemotePlaylistRef } from '../state/appStore';

export type CompactPlaylistEntry =
  | { kind: 'pinned'; key: string; playlist: RemotePlaylistRef }
  | { kind: 'local'; key: string; playlist: Playlist }
  | { kind: 'favorite'; key: string; playlist: RemotePlaylistRef };

function remotePlaylistKey(item: Pick<RemotePlaylistRef, 'platform' | 'id'>): string {
  return `${item.platform}\0${item.id}`;
}

/**
 * 构建收起态歌单快捷列表：
 * - 保持 pinned → local → favorite 顺序
 * - 远端歌单按 platform + id 去重，固定（pinned）优先于收藏（favorite）
 * - 同列表内部重复项一并去重（保留先出现项）
 */
export function buildCompactPlaylistEntries(
  pinnedPlaylists: readonly RemotePlaylistRef[],
  localPlaylists: readonly Playlist[],
  favoritePlaylists: readonly RemotePlaylistRef[],
): CompactPlaylistEntry[] {
  const entries: CompactPlaylistEntry[] = [];
  const seenRemote = new Set<string>();
  const seenLocal = new Set<string>();

  for (const pin of pinnedPlaylists) {
    const key = remotePlaylistKey(pin);
    if (seenRemote.has(key)) continue;
    seenRemote.add(key);
    entries.push({
      kind: 'pinned',
      key: `compact_pin_${pin.platform}_${pin.id}`,
      playlist: pin,
    });
  }

  for (const pl of localPlaylists) {
    if (seenLocal.has(pl.id)) continue;
    seenLocal.add(pl.id);
    entries.push({
      kind: 'local',
      key: `compact_local_${pl.id}`,
      playlist: pl,
    });
  }

  for (const fav of favoritePlaylists) {
    const key = remotePlaylistKey(fav);
    if (seenRemote.has(key)) continue;
    seenRemote.add(key);
    entries.push({
      kind: 'favorite',
      key: `compact_fav_${fav.platform}_${fav.id}`,
      playlist: fav,
    });
  }

  return entries;
}
