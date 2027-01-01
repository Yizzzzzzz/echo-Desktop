import { afterEach, describe, expect, test } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import type { Playlist } from '../src/core/types';
import SidebarNav from '../src/ui/components/SidebarNav.vue';
import { appStore, navigate, type RemotePlaylistRef } from '../src/ui/state/appStore';
import { buildCompactPlaylistEntries } from '../src/ui/utils/compactPlaylists';

function makeRemote(
  platform: RemotePlaylistRef['platform'],
  id: string,
  title: string,
): RemotePlaylistRef {
  return { platform, id, title, cover: `https://example.com/${platform}_${id}.jpg` };
}

function makeLocal(id: string, name: string): Playlist {
  return { id, name, tracks: [] };
}

describe('buildCompactPlaylistEntries', () => {
  test('deduplicates pinned vs favorite by platform+id with pinned winning and keeps pinned->local->favorite order', () => {
    const sharedPin = makeRemote('netease', '100', '固定歌单A');
    const sharedFav = makeRemote('netease', '100', '收藏歌单A（重复）');
    const sameIdDiffPlatform = makeRemote('qq', '100', 'QQ同ID歌单');
    const onlyFav = makeRemote('bilibili', '200', 'B站收藏');
    const local1 = makeLocal('loc-1', '本地歌单1');

    const entries = buildCompactPlaylistEntries(
      [sharedPin],
      [local1],
      [sharedFav, sameIdDiffPlatform, onlyFav],
    );

    expect(entries.map((e) => [e.kind, e.key])).toEqual([
      ['pinned', 'compact_pin_netease_100'],
      ['local', 'compact_local_loc-1'],
      ['favorite', 'compact_fav_qq_100'],
      ['favorite', 'compact_fav_bilibili_200'],
    ]);
    expect(entries[0].kind === 'pinned' && entries[0].playlist.title).toBe('固定歌单A');
  });

  test('deduplicates duplicate items within the same list while preserving first occurrence', () => {
    const pin1 = makeRemote('netease', '1', 'First Pin');
    const pin1Dup = makeRemote('netease', '1', 'Dup Pin');
    const local1 = makeLocal('loc-1', 'First Local');
    const local1Dup = makeLocal('loc-1', 'Dup Local');
    const fav1 = makeRemote('qq', '2', 'First Fav');
    const fav1Dup = makeRemote('qq', '2', 'Dup Fav');

    const entries = buildCompactPlaylistEntries(
      [pin1, pin1Dup],
      [local1, local1Dup],
      [fav1, fav1Dup],
    );

    expect(entries).toHaveLength(3);
    expect(entries[0].kind === 'pinned' && entries[0].playlist.title).toBe('First Pin');
    expect(entries[1].kind === 'local' && entries[1].playlist.name).toBe('First Local');
    expect(entries[2].kind === 'favorite' && entries[2].playlist.title).toBe('First Fav');
  });

  test('returns empty array when all lists are empty', () => {
    expect(buildCompactPlaylistEntries([], [], [])).toEqual([]);
  });
});

describe('SidebarNav collapsed compact playlists SSR', () => {
  const origPinned = appStore.pinnedPlaylists.slice();
  const origLocal = appStore.localPlaylists.slice();
  const origFav = appStore.favoritePlaylists.slice();
  const origCollapsed = appStore.settings.sidebarCollapsed;
  const origTab = appStore.settings.sidebarPlaylistTab;

  afterEach(() => {
    appStore.pinnedPlaylists = origPinned.slice();
    appStore.localPlaylists = origLocal.slice();
    appStore.favoritePlaylists = origFav.slice();
    appStore.settings.sidebarCollapsed = origCollapsed;
    appStore.settings.sidebarPlaylistTab = origTab;
    navigate({ name: 'home' });
  });

  test('renders a pinned+favorited playlist only once in compact list with single aria-current while keeping expanded tabs intact', async () => {
    const shared = makeRemote('netease', '999', '双列表歌单');
    const extraFav = makeRemote('qq', '888', '仅收藏歌单');
    appStore.pinnedPlaylists = [shared];
    appStore.localPlaylists = [makeLocal('loc-9', '自建歌单')];
    appStore.favoritePlaylists = [shared, extraFav];
    appStore.settings.sidebarCollapsed = true;
    appStore.settings.sidebarPlaylistTab = 'collected';
    navigate({ name: 'remote-playlist', playlist: shared });

    const html = await renderToString(createSSRApp(SidebarNav));

    const compactStart = html.indexOf('aria-label="歌单快捷列表"');
    const expandedStart = html.indexOf('class="rail-scroll-area"');
    expect(compactStart).toBeGreaterThan(-1);
    expect(expandedStart).toBeGreaterThan(compactStart);

    const compactHtml = html.slice(compactStart, expandedStart);
    const expandedHtml = html.slice(expandedStart);

    // Compact list: 3 unique items (pinned shared, local, extraFav), only 1 aria-current="page"
    expect(compactHtml.match(/rail-compact-pl-btn/g)?.length).toBe(3);
    expect(compactHtml.match(/双列表歌单/g)?.length).toBeGreaterThan(0);
    expect(compactHtml.match(/aria-current="page"/g)?.length).toBe(1);
    expect(compactHtml.indexOf('双列表歌单')).toBeLessThan(compactHtml.indexOf('自建歌单'));
    expect(compactHtml.indexOf('自建歌单')).toBeLessThan(compactHtml.indexOf('仅收藏歌单'));

    // Expanded rail keeps both pinned row and collected-tab item untouched
    expect(expandedHtml.match(/双列表歌单/g)?.length).toBeGreaterThanOrEqual(4);
  });
});
