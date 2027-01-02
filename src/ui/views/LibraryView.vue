<script setup lang="ts">
/**
 * 我的音乐视图（同步移动端 + 参考图二结构）：
 * - 顶部资料卡：真实头像 + 刷新资料 + 扫码登录（已去除播放统计按钮）
 * - 四卡：我喜欢 / 听歌统计 / 最近播放 / 音源
 * - 分类排（本地 / 收藏 / 各平台）+ 搜索 + 分类切换 + 列表（封面/名/歌曲数，支持打开播放与固定到侧栏）
 * - 保留所有既有功能：网易云云盘/关注歌手、B站稍后再看、喜马拉雅订阅/喜欢/关注/续播、最近播放
 */
import { computed, onMounted, reactive, ref, shallowReactive, watch } from 'vue';
import {
  biliWatchLater,
  getStats,
  neteaseCloudSongs,
  neteaseFollowedArtists,
  player,
  ximalayaFollowing,
  ximalayaLikedTracks,
  neteaseSavedAlbums,
  type AccountPlaylist,
  type Creator,
  type PlatformId,
  type Track,
} from '../../core';
import {
  appStore,
  clearLocalRecentTracks,
  clearXimalayaResumes,
  currentRoute,
  deleteLocalPlaylist,
  enqueueTrack,
  getMergedRecentTracks,
  getPrimaryLoggedInAccount,
  isPlaylistPinned,
  isPlatformLikedPlaylist,
  isTrackLiked,
  navigate,
  openAccountQrModal,
  playTrackList,
  refreshAllLoggedInProfiles,
  replaceCurrentRoute,
  syncPlatformPlaylists,
  toggleFavoritePlaylist,
  toggleLikeTrack,
  togglePinPlaylist,
  trackKey,
  type LibrarySection,
  type RemotePlaylistRef,
} from '../state/appStore';
import { confirmDialog } from '../state/dialog';
import {
  formatDurationChinese,
  formatTime,
  getPlatformBadgeStyle,
  getPlatformColor,
  getPlatformLabel,
  getQrLoginPlatforms,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import TrackMenu from '../components/TrackMenu.vue';
import Icons from '../components/Icons.vue';
import LocatePlayingButton from '../components/LocatePlayingButton.vue';

type StaticCategory = 'local' | 'favorites' | 'recent';
type ActiveCategory = StaticCategory | `platform:${PlatformId}`;
const activeCategory = computed<ActiveCategory>({
  get() {
    const r = currentRoute();
    if (r.name !== 'library') return 'local';
    if (r.tab === 'favorites' || r.tab === 'recent') return r.tab;
    if (r.tab === 'ximalaya') return 'platform:ximalaya';
    const pid = r.tab === 'synced' ? loggedInPlatforms.value[0]
      : playlistPlatforms.find(id => r.tab === `platform:${id}`);
    return pid ? `platform:${pid}` : 'local';
  },
  set(tab) { replaceCurrentRoute({ name: 'library', tab }); },
});
const filterQuery = ref('');
const recentListEl = ref<HTMLElement | null>(null);
const flashTrackId = ref('');
const profileAvatarFailed = ref(false);

// 平台专属扩展数据状态（按需真实拉取，错误如实展示）
const cloudState = reactive({
  tracks: [] as Track[],
  loading: false,
  loadingMore: false,
  loaded: false,
  error: '',
  total: 0,
  nextOffset: undefined as number | undefined,
  usedBytes: 0,
  maxBytes: 0,
});

// Each account owns its results. Ignore pending replies after logout or replacement.
function accountList<T>(platform: PlatformId, fetchItems: () => Promise<T[]>, fallback: string) {
  const state = shallowReactive({ items: [] as T[], loading: false, loaded: false, error: '' });
  let revision = 0;
  watch(() => appStore.accounts[platform]?.cookie, () => {
    revision++;
    Object.assign(state, { items: [], loading: false, loaded: false, error: '' });
  }, { flush: 'sync' });

  async function load(force = false) {
    if (!appStore.accounts[platform]?.cookie || state.loading || (!force && state.loaded)) return;
    const token = revision;
    state.loading = true;
    state.error = '';
    try {
      const items = await fetchItems();
      if (token !== revision) return;
      state.items = items;
      state.loaded = true;
    } catch (err) {
      if (token === revision) state.error = toChineseError(err, fallback);
    } finally {
      if (token === revision) state.loading = false;
    }
  }
  return { state, load };
}

const { state: followedArtistsState, load: loadFollowedArtists } =
  accountList('netease', () => neteaseFollowedArtists(0, 50), '读取关注歌手失败');
const { state: albumState, load: loadAlbums } =
  accountList('netease', neteaseSavedAlbums, '读取网易云专辑失败');
const { state: watchLaterState, load: loadWatchLater } =
  accountList('bilibili', () => biliWatchLater(1), '读取 B 站稍后再看失败');
const { state: xmLikedState, load: loadXmLiked } =
  accountList('ximalaya', ximalayaLikedTracks, '读取喜马拉雅喜欢声音失败');
const { state: xmFollowingState, load: loadXmFollowing } =
  accountList('ximalaya', () => ximalayaFollowing(1), '读取喜马拉雅关注主播失败');

const playlistPlatforms = getQrLoginPlatforms().map((p) => p.id);
const loggedInPlatforms = computed(() =>
  playlistPlatforms.filter((id) => Boolean(appStore.accounts[id]?.cookie)),
);

const activePlatformId = computed<PlatformId | null>(() => {
  if (!activeCategory.value.startsWith('platform:')) return null;
  return activeCategory.value.slice('platform:'.length) as PlatformId;
});

const needsLogin = computed(() =>
  activePlatformId.value !== null && !loggedInPlatforms.value.includes(activePlatformId.value),
);

watch(activeCategory, () => { filterQuery.value = ''; });

const primaryAccount = computed(() => getPrimaryLoggedInAccount());
const primaryAvatar = computed(() => primaryAccount.value?.avatar?.trim() || '');

watch(primaryAvatar, () => {
  profileAvatarFailed.value = false;
});

const profileErrorSummary = computed(() => {
  const entries = Object.entries(appStore.accountProfileErrors);
  if (!entries.length) return '';
  return entries.map(([p, msg]) => `${getPlatformLabel(p)}：${msg}`).join('；');
});

const coreStats = computed(() => {
  void appStore.statsVersion;
  try {
    return getStats();
  } catch {
    return { totalPlays: 0, totalSeconds: 0, byPlatform: {}, recent: [] };
  }
});

const enabledSourcesCount = computed(() => appStore.sources.filter((s) => s.enabled).length);

const profileTitle = computed(() => {
  if (!primaryAccount.value) return '我的音乐';
  return (
    primaryAccount.value.nickname?.trim() ||
    `${getPlatformLabel(primaryAccount.value.platform)}用户`
  );
});

const profileSubtitle = computed(() => {
  if (coreStats.value.totalPlays > 0 || primaryAccount.value) {
    return `已连接 ${loggedInPlatforms.value.length} 个平台 · 累计播放 ${coreStats.value.totalPlays} 次 · ${formatDurationChinese(coreStats.value.totalSeconds)}`;
  }
  return '登录平台账号以同步头像、用户名与平台歌单';
});

const recentTracks = computed(() => getMergedRecentTracks());

const ximalayaResumeList = computed(() =>
  Object.values(appStore.ximalayaResumes).sort((a, b) => b.updatedAt - a.updatedAt),
);

const normalizedQuery = computed(() => filterQuery.value.trim().toLowerCase());

const filteredLocalPlaylists = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return appStore.localPlaylists;
  return appStore.localPlaylists.filter((pl) => pl.name.toLowerCase().includes(q));
});

const showLikedInLocal = computed(() => {
  const q = normalizedQuery.value;
  return !q || '我喜欢'.includes(q) || '我喜欢的音乐'.includes(q);
});

const filteredFavorites = computed(() => {
  const q = normalizedQuery.value;
  const list = appStore.favoritePlaylists.filter((fav) => {
    const isAlbum = Boolean(fav.isXimalayaAlbum || isXimalayaPlatform(fav.platform));
    return contentKind.value === 'album' ? isAlbum : !isAlbum;
  });
  if (!q) return list;
  return list.filter(
    (fav) =>
      fav.title.toLowerCase().includes(q) ||
      getPlatformLabel(fav.platform).toLowerCase().includes(q),
  );
});

const activePlatformBucket = computed(() =>
  activePlatformId.value ? appStore.syncedPlaylists[activePlatformId.value] : undefined,
);

const sectionLabels: Record<LibrarySection, string> = {
  playlist: '歌单', album: '专辑', created: '歌单', liked: '喜欢', favorite: '收藏', other: '其他',
  'netease-cloud': '云盘', 'netease-artists': '关注歌手', 'netease-albums': '专辑',
  'bili-watchlater': '稍后再看', 'xm-liked': '收藏', 'xm-following': '关注', 'xm-resume': '历史',
};

const sections = computed<LibrarySection[]>(() => {
  const items = activePlatformBucket.value?.items ?? [];
  switch (activePlatformId.value) {
    case 'netease': return ['created', 'favorite', 'netease-albums', 'netease-artists', 'netease-cloud'];
    case 'qq': return ['created', 'favorite'];
    case 'kugou': return items.some(p => p.kind === 'other')
      ? ['created', 'favorite', 'other'] : ['created', 'favorite'];
    case 'bilibili': return ['created', 'favorite', 'bili-watchlater'];
    case 'ximalaya': return ['favorite', 'xm-liked', 'xm-following', 'xm-resume', 'created'];
    default: return activeCategory.value === 'favorites' ? ['playlist', 'album'] : ['playlist'];
  }
});

function sectionLabel(key: LibrarySection) {
  if (activePlatformId.value === 'ximalaya') {
    if (key === 'favorite') return '订阅';
    if (key === 'created') return '自建专辑';
  }
  if (activePlatformId.value === 'bilibili' && key === 'created') return '自建收藏夹';
  return sectionLabels[key];
}

function displaySection(section: LibrarySection): LibrarySection {
  const platform = activePlatformId.value;
  if (section === 'liked' && (platform === 'netease' || platform === 'qq' || platform === 'kugou')) {
    return 'created';
  }
  return section;
}

const contentKind = computed<LibrarySection>({
  get() {
    const r = currentRoute();
    if (r.name === 'library') {
      const section = r.section && displaySection(r.section);
      if (section && sections.value.includes(section)) return section;
      if (r.tab === 'ximalaya') return 'xm-resume';
    }
    const items = activePlatformBucket.value?.items;
    // A partial QQ sync can return only favorites or likes.
    return sections.value.find(key => items?.some(item => displaySection(item.kind) === key)) ?? sections.value[0];
  },
  set(section) { replaceCurrentRoute({ name: 'library', tab: activeCategory.value, section }); },
});

const specialPanel = computed(() => {
  const key = contentKind.value;
  switch (key) {
    case 'netease-cloud': case 'netease-artists': case 'netease-albums':
    case 'bili-watchlater': case 'xm-liked': case 'xm-following': case 'xm-resume':
      return key;
    default: return null;
  }
});
const filteredPlatformItems = computed(() => {
  const items = (activePlatformBucket.value?.items ?? []).filter(item =>
    displaySection(item.kind) === contentKind.value && item.title.toLowerCase().includes(normalizedQuery.value),
  );
  if (contentKind.value === 'created' && displaySection('liked') === 'created') {
    items.sort((a, b) => Number(b.kind === 'liked') - Number(a.kind === 'liked'));
  }
  return items;
});
const filteredAlbums = computed(() => albumState.items.filter(item =>
  item.title.toLowerCase().includes(normalizedQuery.value),
));

const filteredRecentTracks = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return recentTracks.value;
  return recentTracks.value.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      (t.artist ?? '').toLowerCase().includes(q) ||
      (t.album ?? '').toLowerCase().includes(q),
  );
});

const currentInRecent = computed(() => {
  if (activeCategory.value !== 'recent' || !player.state.current) return false;
  const curKey = trackKey(player.state.current);
  return filteredRecentTracks.value.some((t) => trackKey(t) === curKey);
});

const showKindSwitch = computed(
  () => (!needsLogin.value || activePlatformId.value === 'ximalaya') && activeCategory.value !== 'recent',
);

function platformTabLabel(pid: PlatformId): string {
  return getPlatformLabel(pid);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let idx = 0;
  while (v >= 1024 && idx < units.length - 1) {
    v /= 1024;
    idx++;
  }
  return `${v.toFixed(v >= 10 ? 1 : 2)} ${units[idx]}`;
}

function toRemoteRef(pl: AccountPlaylist): RemotePlaylistRef {
  return {
    id: pl.id,
    platform: pl.platform,
    title: pl.title,
    cover: pl.cover,
    trackCount: pl.trackCount,
    isXimalayaAlbum: isXimalayaPlatform(pl.platform),
    syncedKind: pl.kind,
  };
}

function openSyncedPlaylist(pl: AccountPlaylist): void {
  navigate({
    name: 'remote-playlist',
    playlist: toRemoteRef(pl),
  });
}

function openCreator(c: Creator): void {
  navigate({
    name: 'creator',
    platform: c.platform,
    id: c.id,
    nameHint: c.name,
    avatarHint: c.avatar,
  });
}

function loadPanel() {
  if (needsLogin.value) return;
  const panel = specialPanel.value;
  if (panel === 'netease-albums') void loadAlbums();
  if (panel === 'netease-cloud' && !cloudState.loaded) void loadCloudSongs(true);
  if (panel === 'netease-artists') void loadFollowedArtists();
  if (panel === 'bili-watchlater') void loadWatchLater();
  if (panel === 'xm-liked') void loadXmLiked();
  if (panel === 'xm-following') void loadXmFollowing();
}

let cloudRevision = 0;
watch(() => appStore.accounts.netease?.cookie, () => {
  cloudRevision++;
  Object.assign(cloudState, {
    tracks: [], loaded: false, loading: false, loadingMore: false, error: '',
    total: 0, nextOffset: undefined, usedBytes: 0, maxBytes: 0,
  });
}, { flush: 'sync' });

watch([specialPanel, () => activePlatformId.value && appStore.accounts[activePlatformId.value]?.cookie], loadPanel);

async function loadCloudSongs(reset = true): Promise<void> {
  if (!appStore.accounts.netease?.cookie) return;
  const token = cloudRevision;
  if (cloudState.loading || cloudState.loadingMore) return;
  if (reset) {
    cloudState.loading = true;
    cloudState.error = '';
  } else {
    if (cloudState.nextOffset == null) return;
    cloudState.loadingMore = true;
  }
  try {
    const offset = reset ? 0 : (cloudState.nextOffset ?? 0);
    const res = await neteaseCloudSongs(offset, 100);
    if (token !== cloudRevision) return;
    cloudState.tracks = reset ? res.tracks : [...cloudState.tracks, ...res.tracks];
    cloudState.nextOffset = res.nextOffset;
    cloudState.total = res.total;
    cloudState.usedBytes = res.usedBytes;
    cloudState.maxBytes = res.maxBytes;
    cloudState.loaded = true;
  } catch (err) {
    if (token === cloudRevision) cloudState.error = toChineseError(err, '读取网易云云盘失败');
  } finally {
    if (token === cloudRevision) {
      cloudState.loading = false;
      cloudState.loadingMore = false;
    }
  }
}

function locateInRecent(): void {
  if (!player.state.current) return;
  const k = trackKey(player.state.current);
  const el = recentListEl.value?.querySelector(`[data-track-key="${CSS.escape(k)}"]`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashTrackId.value = k;
    window.setTimeout(() => {
      if (flashTrackId.value === k) flashTrackId.value = '';
    }, 1100);
  }
}

async function confirmDeletePlaylist(id: string, name: string): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除本地歌单',
    message: `确定要删除本地歌单「${name}」吗？此操作不可恢复。`,
    confirmText: '删除歌单',
    cancelText: '取消',
    tone: 'danger',
  });
  if (confirmed) {
    deleteLocalPlaylist(id);
  }
}

onMounted(() => {
  loadPanel();
  for (const p of loggedInPlatforms.value) {
    const bucket = appStore.syncedPlaylists[p];
    if (!bucket || (!bucket.syncedAt && !bucket.loading && !bucket.error)) {
      void syncPlatformPlaylists(p, { silent: true });
    }
  }
});
</script>

<template>
  <div class="library-page">
    <!-- 顶部个人资料卡片（真实头像 + 手动刷新资料 + 扫码登录；已移除播放统计按钮） -->
    <section class="profile-banner">
      <div class="profile-main">
        <div class="profile-avatar">
          <img
            v-if="primaryAvatar && !profileAvatarFailed"
            :src="primaryAvatar"
            :alt="profileTitle"
            class="profile-avatar-img"
            referrerpolicy="no-referrer"
            @error="profileAvatarFailed = true"
          />
          <span v-else-if="primaryAccount">{{ profileTitle.slice(0, 1).toUpperCase() }}</span>
          <Icons v-else name="user" :size="24" />
        </div>
        <div class="min-w-0">
          <h1 class="profile-name">{{ profileTitle }}</h1>
          <p class="profile-sub">{{ profileSubtitle }}</p>
          <p v-if="profileErrorSummary" class="profile-err" role="alert">
            资料补拉异常：{{ profileErrorSummary }}
          </p>
        </div>
      </div>
      <div class="profile-actions">
        <button
          v-if="loggedInPlatforms.length"
          type="button"
          class="btn btn-outline"
          :disabled="appStore.refreshingProfiles"
          title="手动刷新所有已登录平台头像与用户名"
          @click="refreshAllLoggedInProfiles()"
        >
          <Icons name="refresh" :size="15" :class="{ spin: appStore.refreshingProfiles }" />
          {{ appStore.refreshingProfiles ? '刷新中…' : '刷新资料' }}
        </button>
        <button type="button" class="btn btn-primary" @click="openAccountQrModal()">
          <Icons name="qr" :size="16" />
          扫码登录
        </button>
      </div>
    </section>

    <!-- 四等分快捷入口：我喜欢 / 听歌统计 / 最近播放 / 音源 -->
    <section class="shortcuts-grid">
      <button type="button" class="shortcut-card card" @click="navigate({ name: 'liked' })">
        <Icons name="heart-filled" :size="22" style="color: #e6496f" />
        <div class="shortcut-label">我喜欢</div>
        <div class="shortcut-count">{{ appStore.likedTracks.length }} 首</div>
      </button>

      <button type="button" class="shortcut-card card" @click="navigate({ name: 'stats' })">
        <Icons name="stats" :size="22" style="color: var(--accent)" />
        <div class="shortcut-label">听歌统计</div>
        <div class="shortcut-count">
          {{ coreStats.totalPlays }} 次 · {{ formatDurationChinese(coreStats.totalSeconds) }}
        </div>
      </button>

      <button type="button" class="shortcut-card card" @click="activeCategory = 'recent'">
        <Icons name="clock" :size="22" style="color: #1888f5" />
        <div class="shortcut-label">最近播放</div>
        <div class="shortcut-count">{{ recentTracks.length }} 首</div>
      </button>

      <button
        type="button"
        class="shortcut-card card"
        @click="navigate({ name: 'settings', section: 'sources' })"
      >
        <Icons name="sliders" :size="22" style="color: #259b6b" />
        <div class="shortcut-label">音源</div>
        <div class="shortcut-count">
          已启用 {{ enabledSourcesCount }} / {{ appStore.sources.length }} 个
        </div>
      </button>
    </section>

    <!-- 红框区域（参考图二：顶部分类排 + 搜索 + 分类切换 + 列表） -->
    <section class="library-shelf">
      <!-- 1. 顶部分类排：本地 / 收藏 / 各平台 (+ 最近播放激活时显示) -->
      <div class="cat-strip-wrap">
        <div class="cat-strip" role="tablist" aria-label="资料库分类">
          <button
            type="button"
            role="tab"
            class="cat-pill"
            :class="{ active: activeCategory === 'local' }"
            :aria-selected="activeCategory === 'local'"
            @click="activeCategory = 'local'"
          >
            <Icons name="folder" :size="15" />
            <span>本地</span>
          </button>

          <button
            type="button"
            role="tab"
            class="cat-pill"
            :class="{ active: activeCategory === 'favorites' }"
            :aria-selected="activeCategory === 'favorites'"
            @click="activeCategory = 'favorites'"
          >
            <Icons name="heart" :size="15" />
            <span>收藏</span>
          </button>

          <button
            v-for="pid in playlistPlatforms"
            :key="`cat_${pid}`"
            type="button"
            role="tab"
            class="cat-pill"
            :class="{ active: activeCategory === `platform:${pid}` }"
            :aria-selected="activeCategory === `platform:${pid}`"
            @click="activeCategory = `platform:${pid}`"
          >
            <span class="cat-platform-dot" :style="{ background: getPlatformColor(pid) }" />
            <span>{{ platformTabLabel(pid) }}</span>
          </button>

          <button
            v-if="activeCategory === 'recent'"
            type="button"
            role="tab"
            class="cat-pill active"
            aria-selected="true"
            @click="activeCategory = 'recent'"
          >
            <Icons name="clock" :size="15" />
            <span>最近播放</span>
          </button>
        </div>
      </div>

      <!-- 2. 搜索栏 -->
      <div v-if="!needsLogin && (!specialPanel || specialPanel === 'netease-albums')" class="shelf-search">
        <Icons name="search" :size="16" class="shelf-search-icon" />
        <input
          v-model="filterQuery"
          type="text"
          class="shelf-search-input"
          placeholder="搜索"
          aria-label="在当前分类中搜索"
        />
        <button
          v-if="filterQuery"
          type="button"
          class="btn-icon shelf-search-clear"
          title="清空搜索"
          aria-label="清空搜索"
          @click="filterQuery = ''"
        >
          <Icons name="x" :size="14" />
        </button>
      </div>

      <!-- 3. 内容分类 + 右侧操作 -->
      <div v-if="showKindSwitch" class="kind-bar">
        <div class="kind-pills" role="tablist" aria-label="内容类型">
          <button v-for="key in sections" :key="key" type="button" role="tab"
            class="kind-pill" :class="{ active: contentKind === key }"
            :aria-selected="contentKind === key" @click="contentKind = key">
            {{ sectionLabel(key) }}
          </button>
        </div>

        <div class="kind-actions">
          <button
            v-if="activeCategory === 'local'"
            type="button"
            class="btn btn-primary btn-sm"
            @click="appStore.createPlaylistModalOpen = true"
          >
            <Icons name="plus" :size="14" />
            新建歌单
          </button>

          <button
            v-else-if="activePlatformId && !needsLogin && !specialPanel"
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="activePlatformBucket?.loading"
            @click="syncPlatformPlaylists(activePlatformId)"
          >
            <Icons name="refresh" :size="13" :class="{ spin: activePlatformBucket?.loading }" />
            {{ activePlatformBucket?.loading ? '同步中…' : activePlatformId === 'ximalaya' ? '刷新专辑' : '刷新歌单' }}
          </button>
        </div>
      </div>

      <!-- ==================== A. 本地 ==================== -->
      <div v-if="activeCategory === 'local'" class="shelf-body">
        <div class="media-list">
          <div
            v-if="showLikedInLocal"
            class="media-row"
            @click="navigate({ name: 'liked' })"
          >
            <div class="liked-row-cover">
              <Icons name="heart-filled" :size="22" />
            </div>
            <div class="media-row-meta">
              <div class="media-row-title">我喜欢</div>
              <div class="media-row-sub">{{ appStore.likedTracks.length }} 首歌曲</div>
            </div>
          </div>

          <div
            v-for="pl in filteredLocalPlaylists"
            :key="pl.id"
            class="media-row"
            @click="navigate({ name: 'playlist', playlistId: pl.id })"
          >
            <CoverImage :src="pl.tracks[0]?.cover" :alt="pl.name" :size="48" :radius="10" />
            <div class="media-row-meta">
              <div class="media-row-title ellipsis">{{ pl.name }}</div>
              <div class="media-row-sub">{{ pl.tracks.length }} 首歌曲</div>
            </div>
            <div class="media-row-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                title="删除歌单"
                aria-label="删除歌单"
                @click="confirmDeletePlaylist(pl.id, pl.name)"
              >
                <Icons name="trash" :size="15" />
              </button>
            </div>
          </div>

          <div
            v-if="!showLikedInLocal && !filteredLocalPlaylists.length"
            class="empty-box card-subtle"
          >
            未找到匹配的本地歌单。
          </div>
        </div>
      </div>

      <!-- ==================== B. 收藏 ==================== -->
      <div v-else-if="activeCategory === 'favorites'" class="shelf-body">
        <div v-if="filteredFavorites.length" class="media-list">
          <div
            v-for="fav in filteredFavorites"
            :key="`${fav.platform}_${fav.id}`"
            class="media-row"
            @click="navigate({ name: 'remote-playlist', playlist: fav })"
          >
            <CoverImage :src="fav.cover" :alt="fav.title" :size="48" :radius="10" />
            <div class="media-row-meta">
              <div class="media-row-title ellipsis">{{ fav.title }}</div>
              <div class="media-row-sub">
                <span v-if="isPlatformLikedPlaylist(fav)" class="badge badge-danger">{{ getPlatformLabel(fav.platform) }}喜欢</span>
                <span v-else class="badge badge-platform" :style="getPlatformBadgeStyle(fav.platform)">{{ getPlatformLabel(fav.platform) }}</span>
                <template v-if="fav.trackCount != null"> · {{ fav.trackCount }} 首歌曲</template>
              </div>
            </div>
            <div class="media-row-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isPlaylistPinned(fav.platform, fav.id) }"
                :title="isPlaylistPinned(fav.platform, fav.id) ? '取消固定到侧栏' : '固定到左侧栏'"
                :aria-label="isPlaylistPinned(fav.platform, fav.id) ? '取消固定到侧栏' : '固定到左侧栏'"
                @click="togglePinPlaylist(fav)"
              >
                <Icons :name="isPlaylistPinned(fav.platform, fav.id) ? 'pin-filled' : 'pin'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="取消本地收藏"
                aria-label="取消本地收藏"
                @click="toggleFavoritePlaylist(fav)"
              >
                <Icons name="trash" :size="15" />
              </button>
            </div>
          </div>
        </div>
        <div v-else class="empty-box card-subtle">
          {{
            filterQuery
              ? `未找到与「${filterQuery}」匹配的收藏${contentKind === 'album' ? '专辑' : '歌单'}。`
              : `暂无本地收藏的${contentKind === 'album' ? '专辑' : '歌单'}，可在详情页点击「本地收藏」。`
          }}
        </div>
      </div>

      <!-- ==================== D. 最近播放 ==================== -->
      <div v-else-if="activeCategory === 'recent'" ref="recentListEl" class="shelf-body">
        <div class="content-head">
          <h2>最近播放</h2>
          <div class="head-ops">
            <button
              v-if="filteredRecentTracks.length"
              type="button"
              class="btn btn-tonal btn-sm"
              @click="playTrackList(filteredRecentTracks, 0)"
            >
              <Icons name="play" :size="14" />
              全部播放
            </button>
            <button
              v-if="appStore.localRecent.length"
              type="button"
              class="btn btn-ghost btn-sm"
              @click="clearLocalRecentTracks"
            >
              清空本地记录
            </button>
          </div>
        </div>

        <div v-if="filteredRecentTracks.length" class="track-list-wrap">
          <div
            v-for="(track, idx) in filteredRecentTracks"
            :key="`${trackKey(track)}_${idx}`"
            :data-track-key="trackKey(track)"
            class="track-row"
            :class="{
              playing: trackKey(player.state.current) === trackKey(track),
              'locate-flash': flashTrackId === trackKey(track),
            }"
            @dblclick="playTrackList(filteredRecentTracks, idx)"
          >
            <span class="track-index">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="42" :radius="8" />
            <div class="min-w-0" style="cursor: pointer" @click="playTrackList(filteredRecentTracks, idx)">
              <div class="track-title ellipsis">{{ track.title }}</div>
              <div class="track-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
            </div>
            <div class="track-col-album ellipsis muted">{{ track.album || '—' }}</div>
            <div class="track-col-platform">
              <span class="badge badge-platform" :style="getPlatformBadgeStyle(track.platform)">{{ getPlatformLabel(track.platform) }}</span>
            </div>
            <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>
            <div class="track-actions">
              <button
                v-if="track.platform === 'bilibili' && /^BV/i.test(track.platformId)"
                type="button"
                class="btn-icon"
                title="查看视频分P"
                @click="appStore.biliPartsModal = { bvid: track.platformId, title: track.title }"
              >
                <Icons name="layers" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                :class="{ 'is-liked': isTrackLiked(track) }"
                :title="isTrackLiked(track) ? '取消喜欢' : '加入我喜欢'"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="加入播放队列"
                @click="enqueueTrack(track)"
              >
                <Icons name="queue" :size="15" />
              </button>
              <TrackMenu :track="track" />
            </div>
          </div>
        </div>
        <div v-else class="empty-box card-subtle">
          {{ filterQuery ? '未找到匹配的最近播放曲目。' : '暂无最近播放记录，播放任意歌曲后会自动记录在这里。' }}
        </div>
      </div>

      <!-- ==================== E. 平台歌单 ==================== -->
      <div v-else-if="activePlatformId && needsLogin && specialPanel !== 'xm-resume'" class="empty-box platform-login">
        <p>登录{{ getPlatformLabel(activePlatformId) }}后即可同步{{ isXimalayaPlatform(activePlatformId) ? '专辑' : '歌单' }}</p>
        <button type="button" class="btn btn-primary btn-sm" @click="openAccountQrModal(activePlatformId)">
          扫码登录
        </button>
      </div>
      <div v-else-if="activePlatformId" class="shelf-body">
        <div v-if="specialPanel" class="special-back-bar">
          <span>{{ specialPanel === 'xm-liked' ? '收藏的声音' : specialPanel === 'xm-resume' ? '本机收听历史 · 断点续播' : sectionLabel(specialPanel) }}</span>
          <button v-if="specialPanel === 'netease-albums'" type="button" class="btn btn-ghost btn-sm"
            :disabled="albumState.loading" @click="loadAlbums(true)">刷新专辑</button>
          <button
            v-else-if="specialPanel === 'netease-cloud'"
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="cloudState.loading"
            @click="loadCloudSongs(true)"
          >
            <Icons name="refresh" :size="13" :class="{ spin: cloudState.loading }" />
            刷新云盘
          </button>
          <button
            v-else-if="specialPanel === 'netease-artists'"
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="followedArtistsState.loading"
            @click="loadFollowedArtists(true)"
          >
            <Icons name="refresh" :size="13" :class="{ spin: followedArtistsState.loading }" />
            刷新
          </button>
          <button
            v-else-if="specialPanel === 'bili-watchlater'"
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="watchLaterState.loading"
            @click="loadWatchLater(true)"
          >
            <Icons name="refresh" :size="13" :class="{ spin: watchLaterState.loading }" />
            刷新
          </button>
          <button
            v-else-if="specialPanel === 'xm-liked'"
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="xmLikedState.loading"
            @click="loadXmLiked(true)"
          >
            <Icons name="refresh" :size="13" :class="{ spin: xmLikedState.loading }" />
            刷新
          </button>
          <button
            v-else-if="specialPanel === 'xm-following'"
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="xmFollowingState.loading"
            @click="loadXmFollowing(true)"
          >
            <Icons name="refresh" :size="13" :class="{ spin: xmFollowingState.loading }" />
            刷新
          </button>
          <button
            v-else-if="specialPanel === 'xm-resume' && ximalayaResumeList.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="clearXimalayaResumes"
          >
            清空续播记录
          </button>
        </div>

        <!-- E-1: 网易云云盘子视图 -->
        <template v-if="specialPanel === 'netease-cloud'">
          <div v-if="cloudState.loading && !cloudState.tracks.length" class="empty-box card-subtle">
            <Icons name="loader" :size="18" class="spin" /> 正在加载网易云云盘…
          </div>
          <div v-else-if="cloudState.error" class="sync-err-banner" role="alert">
            <span>{{ cloudState.error }}</span>
            <button type="button" class="btn btn-outline btn-sm" @click="loadCloudSongs(true)">重试</button>
          </div>
          <template v-else>
            <div class="cloud-meta-row">
              <span class="badge">共 {{ cloudState.total }} 首云盘曲目</span>
              <span v-if="cloudState.maxBytes > 0" class="badge tabular">
                空间 {{ formatBytes(cloudState.usedBytes) }} / {{ formatBytes(cloudState.maxBytes) }}
              </span>
              <button
                v-if="cloudState.tracks.length"
                type="button"
                class="btn btn-tonal btn-sm"
                @click="playTrackList(cloudState.tracks, 0)"
              >
                <Icons name="play" :size="13" />
                播放全部
              </button>
            </div>
            <div v-if="cloudState.tracks.length" class="track-list-wrap">
              <div
                v-for="(track, idx) in cloudState.tracks"
                :key="`cloud_${trackKey(track)}_${idx}`"
                class="track-row"
                :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
                @dblclick="playTrackList(cloudState.tracks, idx)"
              >
                <span class="track-index">{{ idx + 1 }}</span>
                <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="7" />
                <div class="min-w-0" style="cursor: pointer" @click="playTrackList(cloudState.tracks, idx)">
                  <div class="track-title ellipsis">{{ track.title }}</div>
                  <div class="track-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
                </div>
                <div class="track-col-album ellipsis muted">{{ track.album || '—' }}</div>
                <div class="track-col-platform"><span class="badge badge-platform" :style="getPlatformBadgeStyle('netease')">云盘</span></div>
                <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>
                <div class="track-actions">
                  <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                    <Icons name="queue" :size="15" />
                  </button>
                  <TrackMenu :track="track" />
                </div>
              </div>
              <div v-if="cloudState.nextOffset != null" class="load-more-center">
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  :disabled="cloudState.loadingMore"
                  @click="loadCloudSongs(false)"
                >
                  {{ cloudState.loadingMore ? '加载中…' : '加载更多云盘歌曲' }}
                </button>
              </div>
            </div>
            <div v-else class="empty-box card-subtle">云盘中暂无曲目。</div>
          </template>
        </template>

        <template v-else-if="specialPanel === 'netease-albums'">
          <div v-if="albumState.loading" class="empty-box card-subtle">正在加载专辑…</div>
          <div v-else-if="albumState.error" class="sync-err-banner" role="alert">{{ albumState.error }}</div>
          <div v-else-if="filteredAlbums.length" class="media-list">
            <div v-for="album in filteredAlbums" :key="album.id" class="media-row"
              @click="navigate({ name: 'album', platform: 'netease', id: album.id, titleHint: album.title, coverHint: album.cover })">
              <CoverImage :src="album.cover" :alt="album.title" :size="48" :radius="10" />
              <div class="media-row-meta">
                <div class="media-row-title ellipsis">{{ album.title }}</div>
                <div class="media-row-sub">{{ album.artist }} <span v-if="album.trackCount != null">{{ album.trackCount }} 首歌曲</span></div>
              </div>
            </div>
          </div>
          <div v-else class="empty-box card-subtle">{{ filterQuery ? '未找到匹配的专辑。' : '暂无收藏专辑。' }}</div>
        </template>

        <!-- E-2: 网易云关注歌手子视图 -->
        <template v-else-if="specialPanel === 'netease-artists'">
          <div v-if="followedArtistsState.loading" class="empty-box card-subtle">
            <Icons name="loader" :size="18" class="spin" /> 正在加载关注歌手…
          </div>
          <div v-else-if="followedArtistsState.error" class="sync-err-banner" role="alert">
            <span>{{ followedArtistsState.error }}</span>
            <button type="button" class="btn btn-outline btn-sm" @click="loadFollowedArtists(true)">重试</button>
          </div>
          <div v-else-if="followedArtistsState.items.length" class="media-list">
            <div
              v-for="c in followedArtistsState.items"
              :key="`na_${c.id}`"
              class="media-row"
              @click="openCreator(c)"
            >
              <CoverImage :src="c.avatar" :alt="c.name" :size="48" :radius="24" />
              <div class="media-row-meta">
                <div class="media-row-title ellipsis">{{ c.name }}</div>
                <div class="media-row-sub ellipsis">{{ c.description || '网易云歌手' }}</div>
              </div>
            </div>
          </div>
          <div v-else class="empty-box card-subtle">暂无关注的网易云歌手。</div>
        </template>

        <!-- E-3: B站稍后再看子视图 -->
        <template v-else-if="specialPanel === 'bili-watchlater'">
          <div v-if="watchLaterState.loading" class="empty-box card-subtle">
            <Icons name="loader" :size="18" class="spin" /> 正在加载 B 站稍后再看…
          </div>
          <div v-else-if="watchLaterState.error" class="sync-err-banner" role="alert">
            <span>{{ watchLaterState.error }}</span>
            <button type="button" class="btn btn-outline btn-sm" @click="loadWatchLater(true)">重试</button>
          </div>
          <template v-else-if="watchLaterState.items.length">
            <div class="cloud-meta-row">
              <span class="badge">{{ watchLaterState.items.length }} 条视频</span>
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                @click="playTrackList(watchLaterState.items, 0)"
              >
                <Icons name="play" :size="13" />
                播放全部
              </button>
            </div>
            <div class="track-list-wrap">
              <div
                v-for="(track, idx) in watchLaterState.items"
                :key="`wl_${trackKey(track)}_${idx}`"
                class="track-row"
                :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
                @dblclick="playTrackList(watchLaterState.items, idx)"
              >
                <span class="track-index">{{ idx + 1 }}</span>
                <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="7" />
                <div class="min-w-0" style="cursor: pointer" @click="playTrackList(watchLaterState.items, idx)">
                  <div class="track-title ellipsis">{{ track.title }}</div>
                  <div class="track-artist ellipsis">{{ track.artist || 'B站UP主' }}</div>
                </div>
                <div class="track-col-album ellipsis muted">—</div>
                <div class="track-col-platform"><span class="badge badge-platform" :style="getPlatformBadgeStyle('bilibili')">哔哩哔哩</span></div>
                <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>
                <div class="track-actions">
                  <button
                    v-if="/^BV/i.test(track.platformId)"
                    type="button"
                    class="btn-icon"
                    title="查看分P"
                    @click="appStore.biliPartsModal = { bvid: track.platformId, title: track.title }"
                  >
                    <Icons name="layers" :size="15" />
                  </button>
                  <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                    <Icons name="queue" :size="15" />
                  </button>
                  <TrackMenu :track="track" />
                </div>
              </div>
            </div>
          </template>
          <div v-else class="empty-box card-subtle">B 站稍后再看列表为空。</div>
        </template>

        <!-- E-4: 喜马拉雅喜欢的声音 / 关注主播 / 断点续播 -->
        <template v-else-if="specialPanel === 'xm-liked'">
          <div v-if="xmLikedState.loading" class="empty-box card-subtle">
            <Icons name="loader" :size="18" class="spin" /> 正在加载喜马拉雅喜欢的声音…
          </div>
          <div v-else-if="xmLikedState.error" class="sync-err-banner" role="alert">
            <span>{{ xmLikedState.error }}</span>
            <button type="button" class="btn btn-outline btn-sm" @click="loadXmLiked(true)">重试</button>
          </div>
          <template v-else-if="xmLikedState.items.length">
            <div class="cloud-meta-row">
              <span class="badge">{{ xmLikedState.items.length }} 条声音</span>
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                @click="playTrackList(xmLikedState.items, 0)"
              >
                <Icons name="play" :size="13" />
                播放全部
              </button>
            </div>
            <div class="track-list-wrap">
              <div
                v-for="(track, idx) in xmLikedState.items"
                :key="`xmlike_${trackKey(track)}_${idx}`"
                class="track-row"
                :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
                @dblclick="playTrackList(xmLikedState.items, idx)"
              >
                <span class="track-index">{{ idx + 1 }}</span>
                <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="7" />
                <div class="min-w-0" style="cursor: pointer" @click="playTrackList(xmLikedState.items, idx)">
                  <div class="track-title ellipsis">{{ track.title }}</div>
                  <div class="track-artist ellipsis">{{ track.artist || '喜马拉雅主播' }}</div>
                </div>
                <div class="track-col-album ellipsis muted">{{ track.album || '—' }}</div>
                <div class="track-col-platform"><span class="badge badge-platform" :style="getPlatformBadgeStyle('ximalaya')">喜马拉雅</span></div>
                <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>
                <div class="track-actions">
                  <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                    <Icons name="queue" :size="15" />
                  </button>
                  <TrackMenu :track="track" />
                </div>
              </div>
            </div>
          </template>
          <div v-else class="empty-box card-subtle">暂无喜马拉雅喜欢的声音。</div>
        </template>

        <template v-else-if="specialPanel === 'xm-following'">
          <div v-if="xmFollowingState.loading" class="empty-box card-subtle">
            <Icons name="loader" :size="18" class="spin" /> 正在加载关注的主播…
          </div>
          <div v-else-if="xmFollowingState.error" class="sync-err-banner" role="alert">
            <span>{{ xmFollowingState.error }}</span>
            <button type="button" class="btn btn-outline btn-sm" @click="loadXmFollowing(true)">重试</button>
          </div>
          <div v-else-if="xmFollowingState.items.length" class="media-list">
            <div
              v-for="c in xmFollowingState.items"
              :key="`xmf_${c.id}`"
              class="media-row"
              @click="openCreator(c)"
            >
              <CoverImage :src="c.avatar" :alt="c.name" :size="48" :radius="24" />
              <div class="media-row-meta">
                <div class="media-row-title ellipsis">{{ c.name }}</div>
                <div class="media-row-sub ellipsis">{{ c.description || '喜马拉雅主播' }}</div>
              </div>
            </div>
          </div>
          <div v-else class="empty-box card-subtle">暂无关注的喜马拉雅主播。</div>
        </template>

        <template v-else-if="specialPanel === 'xm-resume'">
          <div v-if="ximalayaResumeList.length" class="download-list">
            <div
              v-for="item in ximalayaResumeList"
              :key="item.trackId"
              class="dl-row card"
              style="cursor: pointer"
              @click="playTrackList([item.track], 0)"
            >
              <CoverImage :src="item.cover" :alt="item.title" :size="46" :radius="9" />
              <div class="dl-info">
                <div class="dl-title ellipsis">{{ item.title }}</div>
                <div class="dl-sub ellipsis">{{ item.artist || '喜马拉雅主播' }}</div>
              </div>
              <span class="badge badge-accent">
                已收听 {{ formatTime(item.positionSec) }}
                <template v-if="item.durationSec"> / {{ formatTime(item.durationSec) }}</template>
              </span>
              <button type="button" class="btn btn-tonal btn-sm">继续收听</button>
              <TrackMenu :track="item.track" />
            </div>
          </div>
          <div v-else class="empty-box card-subtle">暂无喜马拉雅断点续播记录。</div>
        </template>

        <!-- E-Main: 平台同步歌单 / 专辑主列表（严格参考图二列表风格） -->
        <template v-else>
          <div
            v-if="activePlatformBucket?.error"
            class="sync-err-banner"
            role="alert"
          >
            <span>{{ getPlatformLabel(activePlatformId) }} · {{ activePlatformBucket.error }}</span>
            <button
              type="button"
              class="btn btn-outline btn-sm"
              @click="syncPlatformPlaylists(activePlatformId)"
            >
              重试
            </button>
          </div>

          <div
            v-if="activePlatformBucket?.loading && !(activePlatformBucket?.items.length)"
            class="sync-loading"
          >
            <Icons name="loader" :size="16" class="spin" />
            <span>正在同步 {{ getPlatformLabel(activePlatformId) }} {{ activePlatformId === 'ximalaya' ? '专辑' : '歌单' }}…</span>
          </div>

          <div v-else class="media-list">
            <!-- 平台歌单/专辑条目（封面 / 名称 / 歌曲数，点击打开播放，支持固定到侧栏） -->
            <div
              v-for="pl in filteredPlatformItems"
              :key="`sp_${pl.platform}_${pl.id}`"
              class="media-row"
              @click="openSyncedPlaylist(pl)"
            >
              <CoverImage :src="pl.cover" :alt="pl.title" :size="48" :radius="10" />
              <div class="media-row-meta">
                <div class="media-row-title-line">
                  <span class="media-row-title ellipsis">{{ pl.title }}</span>
                  <span v-if="pl.kind === 'liked'" class="badge row-kind-badge badge-danger">
                    {{ getPlatformLabel(pl.platform) }}喜欢
                  </span>
                </div>
                <div class="media-row-sub">
                  <template v-if="pl.trackCount != null">{{ pl.trackCount }} 首歌曲</template>
                  <template v-else>{{ getPlatformLabel(pl.platform) }}</template>
                </div>
              </div>
              <div class="media-row-ops" @click.stop>
                <button
                  type="button"
                  class="btn-icon"
                  :class="{ active: isPlaylistPinned(pl.platform, pl.id) }"
                  :title="isPlaylistPinned(pl.platform, pl.id) ? '取消固定到侧栏' : '固定到左侧栏'"
                  :aria-label="isPlaylistPinned(pl.platform, pl.id) ? '取消固定到侧栏' : '固定到左侧栏'"
                  @click="togglePinPlaylist(toRemoteRef(pl))"
                >
                  <Icons :name="isPlaylistPinned(pl.platform, pl.id) ? 'pin-filled' : 'pin'" :size="15" />
                </button>
              </div>
            </div>

            <div
              v-if="!filteredPlatformItems.length && !activePlatformBucket?.error"
              class="empty-box card-subtle"
            >
              {{
                filterQuery
                  ? `在「${sectionLabel(contentKind)}」中未找到与「${filterQuery}」匹配的内容。`
                  : `「${sectionLabel(contentKind)}」暂无内容。`
              }}
            </div>
          </div>
        </template>
      </div>
    </section>

    <LocatePlayingButton :visible="currentInRecent" @locate="locateInRecent" />
  </div>
</template>

<style scoped>
.library-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-width: 1220px;
}

.profile-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  border: 1px solid var(--border);
  color: var(--color-fg);
  flex-wrap: wrap;
}

.profile-main {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  flex: 1;
}

.profile-avatar {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  font-size: 22px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
}

.profile-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.profile-name {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}

.profile-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.profile-err {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--color-destructive);
}

.profile-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.shortcuts-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.shortcut-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 15px 16px;
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);
}

.shortcut-card:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.shortcut-label {
  font-size: 14.5px;
  font-weight: 600;
}

.shortcut-count {
  font-size: 12px;
  color: var(--text-secondary);
}

/* Reference Image 2 Shelf Layout */
.library-shelf {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.cat-strip-wrap {
  overflow-x: auto;
  padding-bottom: 2px;
}

.cat-strip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: var(--radius-pill);
  background: var(--color-muted);
  border: 1px solid var(--border);
  max-width: 100%;
  flex-wrap: wrap;
}

.cat-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  font-size: 13px;
  font-weight: 500;
  color: var(--color-fg-muted);
  white-space: nowrap;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.cat-pill:hover {
  color: var(--color-fg);
  background: var(--surface-hover);
}

.cat-pill.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

.cat-platform-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.shelf-search {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  background: var(--color-muted);
  border: 1px solid transparent;
  transition:
    border-color var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard);
}

.shelf-search:focus-within {
  background: var(--color-card);
  border-color: var(--border-strong);
}

.shelf-search-icon {
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.shelf-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-size: 13.5px;
  color: var(--color-fg);
}

.shelf-search-input::placeholder {
  color: var(--color-fg-subtle);
}

.shelf-search-clear {
  width: 26px;
  height: 26px;
}

.kind-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.kind-pills {
  flex-wrap: wrap;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.kind-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  font-size: 13px;
  font-weight: 500;
  color: var(--color-fg-muted);
  background: var(--color-muted);
  border: 1px solid transparent;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.kind-pill:hover {
  color: var(--color-fg);
  background: var(--color-muted-hover);
}

.kind-pill.active {
  background: var(--surface-active);
  border-color: var(--border-strong);
  color: var(--color-fg);
  font-weight: 600;
}

.kind-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.shelf-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.special-back-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

/* Reference Image 2 Vertical Playlist/Album List */
.media-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.media-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.media-row:hover {
  background: var(--surface-hover);
}

.liked-row-cover {
  width: 48px;
  height: 48px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.liked-row-cover {
  background: #E11D48;
  color: #ffffff;
}

.media-row-meta {
  flex: 1;
  min-width: 0;
}

.media-row-title-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.media-row-title {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--color-fg);
}

.media-row-sub {
  font-size: 12.5px;
  color: var(--color-fg-muted);
  margin-top: 2px;
}

.row-kind-badge {
  font-size: 10.5px;
  padding: 1px 6px;
}

.media-row-ops {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.content-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.content-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.section-hint {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.head-ops,
.cloud-meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sync-err-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 12.5px;
}

.sync-err-banner > span {
  overflow-wrap: anywhere;
}

.sync-err-banner > button {
  flex-shrink: 0;
}

.sync-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 20px 12px;
  font-size: 13px;
  color: var(--text-muted);
}

.track-list-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.min-w-0 {
  min-width: 0;
}

.track-artist,
.muted {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.download-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dl-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  flex-wrap: wrap;
}

.dl-info {
  flex: 1;
  min-width: 200px;
}

.dl-title {
  font-size: 14px;
  font-weight: 600;
}

.dl-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.load-more-center {
  display: flex;
  justify-content: center;
  padding: 12px 0;
}

.empty-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13.5px;
}

.platform-login {
  display: grid;
  justify-items: center;
  gap: 14px;
  color: var(--text-secondary);
}

.empty-box p {
  margin: 0;
}

@media (max-width: 820px) {
  .shortcuts-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
