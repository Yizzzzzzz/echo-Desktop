<script setup lang="ts">
/**
 * 我的音乐视图
 * - 顶部个人资料卡：真实头像（加载失败占位）+ 手动刷新资料 + 扫码登录
 * - 分类切换：本地歌单 / 平台歌单同步 / 收藏歌单 / 最近播放 / 下载管理（取消/本地播放/打开目录）/ 平台专属（云盘/关注/稍后再看/喜马拉雅）/ 喜马拉雅续播
 */
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  biliWatchLater,
  getStats,
  neteaseCloudSongs,
  neteaseFollowedArtists,
  player,
  ximalayaFollowing,
  ximalayaLikedTracks,
  ximalayaSubscriptions,
  type AccountPlaylist,
  type Creator,
  type PlatformId,
  type PlaylistResult,
  type Track,
} from '../../core';
import {
  appStore,
  cancelDownloadTask,
  clearLocalRecentTracks,
  clearXimalayaResumes,
  currentRoute,
  deleteLocalPlaylist,
  enqueueTrack,
  getMergedRecentTracks,
  getPrimaryLoggedInAccount,
  isTrackLiked,
  navigate,
  openAccountQrModal,
  openDownloadsFolder,
  playDownloadedRecord,
  playTrackList,
  refreshAllLoggedInProfiles,
  removeDownloadRecord,
  replaceCurrentRoute,
  requestDownloadTrack,
  syncAllLoggedInPlaylists,
  syncPlatformPlaylists,
  toggleFavoritePlaylist,
  toggleLikeTrack,
  trackKey,
} from '../state/appStore';
import {
  formatDurationChinese,
  formatTime,
  getPlatformColor,
  getPlatformLabel,
  getQrLoginPlatforms,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';
import LocatePlayingButton from '../components/LocatePlayingButton.vue';

type LibraryTab =
  | 'local'
  | 'synced'
  | 'favorites'
  | 'recent'
  | 'downloads'
  | 'platform'
  | 'ximalaya';

type PlatformExtraSub =
  | 'netease-cloud'
  | 'netease-artists'
  | 'bili-watchlater'
  | 'xm-subs'
  | 'xm-liked'
  | 'xm-following';

const activeTab = ref<LibraryTab>('local');
const platformSub = ref<PlatformExtraSub>('netease-cloud');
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

const followedArtistsState = reactive({
  items: [] as Creator[],
  loading: false,
  loaded: false,
  error: '',
});

const watchLaterState = reactive({
  items: [] as Track[],
  loading: false,
  loaded: false,
  error: '',
});

const xmSubsState = reactive({
  items: [] as PlaylistResult[],
  loading: false,
  loaded: false,
  error: '',
});

const xmLikedState = reactive({
  items: [] as Track[],
  loading: false,
  loaded: false,
  error: '',
});

const xmFollowingState = reactive({
  items: [] as Creator[],
  loading: false,
  loaded: false,
  error: '',
});

watch(
  () => currentRoute(),
  (r) => {
    if (r.name === 'library' && r.tab) {
      if (
        ['local', 'synced', 'favorites', 'recent', 'downloads', 'platform', 'ximalaya'].includes(
          r.tab,
        )
      ) {
        activeTab.value = r.tab as LibraryTab;
      }
    }
  },
  { immediate: true },
);

watch(activeTab, (tab) => {
  const r = currentRoute();
  if (r.name === 'library' && r.tab !== tab) {
    replaceCurrentRoute({ name: 'library', tab });
  }
  if (tab === 'platform') {
    void loadActivePlatformSub(false);
  }
});

watch(platformSub, () => {
  if (activeTab.value === 'platform') {
    void loadActivePlatformSub(false);
  }
});

const primaryAccount = computed(() => getPrimaryLoggedInAccount());

const primaryAvatar = computed(() => primaryAccount.value?.avatar?.trim() || '');

watch(primaryAvatar, () => {
  profileAvatarFailed.value = false;
});

const loggedInPlatforms = computed<PlatformId[]>(() =>
  getQrLoginPlatforms()
    .map((p) => p.id)
    .filter((id) => Boolean(appStore.accounts[id]?.cookie)),
);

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

const profileTitle = computed(() => {
  if (!primaryAccount.value) return '我的音乐库';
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

const totalSyncedCount = computed(() =>
  loggedInPlatforms.value.reduce(
    (sum, p) => sum + (appStore.syncedPlaylists[p]?.items.length ?? 0),
    0,
  ),
);

const anyPlatformSyncing = computed(() =>
  loggedInPlatforms.value.some((p) => appStore.syncedPlaylists[p]?.loading),
);

const currentInRecent = computed(() => {
  if (activeTab.value !== 'recent' || !player.state.current) return false;
  const curKey = trackKey(player.state.current);
  return recentTracks.value.some((t) => trackKey(t) === curKey);
});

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

function kindLabel(kind: AccountPlaylist['kind']): string {
  if (kind === 'liked') return '喜欢';
  if (kind === 'created') return '自建';
  if (kind === 'favorite') return '收藏';
  return '其他';
}

function openSyncedPlaylist(pl: AccountPlaylist): void {
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: pl.id,
      platform: pl.platform,
      title: pl.title,
      cover: pl.cover,
      trackCount: pl.trackCount,
      isXimalayaAlbum: isXimalayaPlatform(pl.platform),
      syncedKind: pl.kind,
    },
  });
}

function openRemoteAlbumOrPlaylist(pl: PlaylistResult): void {
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: pl.id,
      platform: pl.platform,
      title: pl.title,
      cover: pl.cover,
      trackCount: pl.trackCount,
      isXimalayaAlbum: isXimalayaPlatform(pl.platform),
    },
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

async function loadCloudSongs(reset = true): Promise<void> {
  if (!appStore.accounts.netease?.cookie) return;
  if (reset) {
    if (cloudState.loading) return;
    cloudState.loading = true;
    cloudState.error = '';
  } else {
    if (cloudState.loadingMore || cloudState.nextOffset == null) return;
    cloudState.loadingMore = true;
  }
  try {
    const offset = reset ? 0 : (cloudState.nextOffset ?? 0);
    const res = await neteaseCloudSongs(offset, 100);
    cloudState.tracks = reset ? res.tracks : [...cloudState.tracks, ...res.tracks];
    cloudState.nextOffset = res.nextOffset;
    cloudState.total = res.total;
    cloudState.usedBytes = res.usedBytes;
    cloudState.maxBytes = res.maxBytes;
    cloudState.loaded = true;
  } catch (err) {
    cloudState.error = toChineseError(err, '读取网易云云盘失败');
  } finally {
    cloudState.loading = false;
    cloudState.loadingMore = false;
  }
}

async function loadFollowedArtists(force = false): Promise<void> {
  if (!appStore.accounts.netease?.cookie) return;
  if (!force && (followedArtistsState.loaded || followedArtistsState.loading)) return;
  followedArtistsState.loading = true;
  followedArtistsState.error = '';
  try {
    followedArtistsState.items = await neteaseFollowedArtists(0, 50);
    followedArtistsState.loaded = true;
  } catch (err) {
    followedArtistsState.error = toChineseError(err, '读取关注歌手失败');
  } finally {
    followedArtistsState.loading = false;
  }
}

async function loadWatchLater(force = false): Promise<void> {
  if (!appStore.accounts.bilibili?.cookie) return;
  if (!force && (watchLaterState.loaded || watchLaterState.loading)) return;
  watchLaterState.loading = true;
  watchLaterState.error = '';
  try {
    watchLaterState.items = await biliWatchLater(1);
    watchLaterState.loaded = true;
  } catch (err) {
    watchLaterState.error = toChineseError(err, '读取 B 站稍后再看失败');
  } finally {
    watchLaterState.loading = false;
  }
}

async function loadXmSubs(force = false): Promise<void> {
  if (!appStore.accounts.ximalaya?.cookie) return;
  if (!force && (xmSubsState.loaded || xmSubsState.loading)) return;
  xmSubsState.loading = true;
  xmSubsState.error = '';
  try {
    xmSubsState.items = await ximalayaSubscriptions();
    xmSubsState.loaded = true;
  } catch (err) {
    xmSubsState.error = toChineseError(err, '读取喜马拉雅订阅失败');
  } finally {
    xmSubsState.loading = false;
  }
}

async function loadXmLiked(force = false): Promise<void> {
  if (!appStore.accounts.ximalaya?.cookie) return;
  if (!force && (xmLikedState.loaded || xmLikedState.loading)) return;
  xmLikedState.loading = true;
  xmLikedState.error = '';
  try {
    xmLikedState.items = await ximalayaLikedTracks();
    xmLikedState.loaded = true;
  } catch (err) {
    xmLikedState.error = toChineseError(err, '读取喜马拉雅喜欢声音失败');
  } finally {
    xmLikedState.loading = false;
  }
}

async function loadXmFollowing(force = false): Promise<void> {
  if (!appStore.accounts.ximalaya?.cookie) return;
  if (!force && (xmFollowingState.loaded || xmFollowingState.loading)) return;
  xmFollowingState.loading = true;
  xmFollowingState.error = '';
  try {
    xmFollowingState.items = await ximalayaFollowing(1);
    xmFollowingState.loaded = true;
  } catch (err) {
    xmFollowingState.error = toChineseError(err, '读取喜马拉雅关注主播失败');
  } finally {
    xmFollowingState.loading = false;
  }
}

async function loadActivePlatformSub(force = false): Promise<void> {
  switch (platformSub.value) {
    case 'netease-cloud':
      if (force || !cloudState.loaded) await loadCloudSongs(true);
      break;
    case 'netease-artists':
      await loadFollowedArtists(force);
      break;
    case 'bili-watchlater':
      await loadWatchLater(force);
      break;
    case 'xm-subs':
      await loadXmSubs(force);
      break;
    case 'xm-liked':
      await loadXmLiked(force);
      break;
    case 'xm-following':
      await loadXmFollowing(force);
      break;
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

function confirmDeletePlaylist(id: string, name: string): void {
  if (window.confirm(`确定要删除本地歌单「${name}」吗？此操作不可恢复。`)) {
    deleteLocalPlaylist(id);
  }
}

onMounted(() => {
  // 进入资料库时，对尚未同步过的已登录平台触发一次静默同步
  for (const p of loggedInPlatforms.value) {
    const bucket = appStore.syncedPlaylists[p];
    if (!bucket || (!bucket.syncedAt && !bucket.loading && !bucket.error)) {
      void syncPlatformPlaylists(p, { silent: true });
    }
  }
  if (activeTab.value === 'platform') {
    void loadActivePlatformSub(false);
  }
});
</script>

<template>
  <div class="library-page">
    <!-- 顶部个人资料卡片（真实头像 + 手动刷新资料） -->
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
        <button type="button" class="btn btn-tonal" @click="navigate({ name: 'stats' })">
          <Icons name="stats" :size="16" />
          播放统计
        </button>
        <button type="button" class="btn btn-primary" @click="openAccountQrModal()">
          <Icons name="qr" :size="16" />
          扫码登录
        </button>
      </div>
    </section>

    <!-- 四等分快捷入口 -->
    <section class="shortcuts-grid">
      <button type="button" class="shortcut-card card" @click="navigate({ name: 'liked' })">
        <Icons name="heart-filled" :size="22" style="color: #e6496f" />
        <div class="shortcut-label">我喜欢的音乐</div>
        <div class="shortcut-count">{{ appStore.likedTracks.length }} 首</div>
      </button>

      <button type="button" class="shortcut-card card" @click="activeTab = 'synced'">
        <Icons name="cloud" :size="22" style="color: var(--accent)" />
        <div class="shortcut-label">平台同步歌单</div>
        <div class="shortcut-count">
          {{ loggedInPlatforms.length }} 平台 · {{ totalSyncedCount }} 个
        </div>
      </button>

      <button type="button" class="shortcut-card card" @click="activeTab = 'recent'">
        <Icons name="clock" :size="22" style="color: #1888f5" />
        <div class="shortcut-label">最近播放</div>
        <div class="shortcut-count">{{ recentTracks.length }} 首</div>
      </button>

      <button type="button" class="shortcut-card card" @click="activeTab = 'downloads'">
        <Icons name="download" :size="22" style="color: #259b6b" />
        <div class="shortcut-label">下载管理</div>
        <div class="shortcut-count">{{ appStore.downloads.length }} 条记录</div>
      </button>
    </section>

    <!-- 分类筛选条 -->
    <section class="tab-bar">
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'local' }"
        @click="activeTab = 'local'"
      >
        本地歌单 ({{ appStore.localPlaylists.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'synced' }"
        @click="activeTab = 'synced'"
      >
        平台同步 ({{ totalSyncedCount }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'favorites' }"
        @click="activeTab = 'favorites'"
      >
        本地收藏 ({{ appStore.favoritePlaylists.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'recent' }"
        @click="activeTab = 'recent'"
      >
        最近播放 ({{ recentTracks.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'downloads' }"
        @click="activeTab = 'downloads'"
      >
        下载管理 ({{ appStore.downloads.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'platform' }"
        @click="activeTab = 'platform'"
      >
        云盘与关注
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'ximalaya' }"
        @click="activeTab = 'ximalaya'"
      >
        喜马拉雅续播 ({{ ximalayaResumeList.length }})
      </button>
    </section>

    <!-- 1. 本地歌单 -->
    <section v-if="activeTab === 'local'" class="tab-content">
      <div class="content-head">
        <h2>本地歌单</h2>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          @click="appStore.createPlaylistModalOpen = true"
        >
          <Icons name="plus" :size="15" />
          新建歌单
        </button>
      </div>

      <div class="playlist-cards-grid">
        <div class="pl-tile card liked-tile" @click="navigate({ name: 'liked' })">
          <div class="liked-cover">
            <Icons name="heart-filled" :size="26" />
          </div>
          <div class="pl-tile-info">
            <div class="pl-tile-name">我喜欢的音乐</div>
            <div class="pl-tile-sub">{{ appStore.likedTracks.length }} 首歌曲</div>
          </div>
        </div>

        <div
          v-for="pl in appStore.localPlaylists"
          :key="pl.id"
          class="pl-tile card"
          @click="navigate({ name: 'playlist', playlistId: pl.id })"
        >
          <CoverImage :src="pl.tracks[0]?.cover" :alt="pl.name" :size="56" :radius="10" />
          <div class="pl-tile-info">
            <div class="pl-tile-name ellipsis">{{ pl.name }}</div>
            <div class="pl-tile-sub">{{ pl.tracks.length }} 首歌曲</div>
          </div>
          <button
            type="button"
            class="btn-icon"
            title="删除歌单"
            @click.stop="confirmDeletePlaylist(pl.id, pl.name)"
          >
            <Icons name="trash" :size="16" />
          </button>
        </div>
      </div>
    </section>

    <!-- 2. 平台同步歌单（只读实时快照） -->
    <section v-else-if="activeTab === 'synced'" class="tab-content">
      <div class="content-head">
        <div>
          <h2>平台同步歌单（只读同步）</h2>
          <p class="section-hint">
            从各已登录平台实时拉取的自建、喜欢与收藏歌单，与本地收藏独立存储；退出登录自动清除。
          </p>
        </div>
        <div class="head-ops">
          <button
            v-if="loggedInPlatforms.length"
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="anyPlatformSyncing"
            @click="syncAllLoggedInPlaylists()"
          >
            <Icons name="refresh" :size="14" :class="{ spin: anyPlatformSyncing }" />
            {{ anyPlatformSyncing ? '同步中…' : '同步全部平台' }}
          </button>
          <button type="button" class="btn btn-primary btn-sm" @click="openAccountQrModal()">
            <Icons name="qr" :size="14" />
            管理平台登录
          </button>
        </div>
      </div>

      <div v-if="!loggedInPlatforms.length" class="empty-box card-subtle">
        当前尚未登录任何支持歌单同步的平台（QQ音乐、酷狗、网易云、哔哩哔哩、喜马拉雅），点击上方「管理平台登录」扫码即可同步。
      </div>

      <div v-else class="synced-platform-groups">
        <div
          v-for="pid in loggedInPlatforms"
          :key="`sync_group_${pid}`"
          class="card synced-group-card"
        >
          <div class="synced-group-head">
            <div class="synced-group-title">
              <span class="acc-dot" :style="{ background: getPlatformColor(pid) }" />
              <strong>{{ getPlatformLabel(pid) }}</strong>
              <span class="badge">
                {{ appStore.syncedPlaylists[pid]?.items.length ?? 0 }} 个歌单
              </span>
            </div>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              :disabled="appStore.syncedPlaylists[pid]?.loading"
              @click="syncPlatformPlaylists(pid)"
            >
              <Icons
                name="refresh"
                :size="13"
                :class="{ spin: appStore.syncedPlaylists[pid]?.loading }"
              />
              刷新
            </button>
          </div>

          <div
            v-if="appStore.syncedPlaylists[pid]?.error"
            class="sync-err-banner"
            role="alert"
          >
            <span>同步失败：{{ appStore.syncedPlaylists[pid]?.error }}</span>
            <button
              type="button"
              class="btn btn-outline btn-sm"
              @click="syncPlatformPlaylists(pid)"
            >
              重试
            </button>
          </div>

          <div
            v-if="
              appStore.syncedPlaylists[pid]?.loading &&
              !(appStore.syncedPlaylists[pid]?.items.length)
            "
            class="sync-loading"
          >
            <Icons name="loader" :size="15" class="spin" />
            <span>正在拉取 {{ getPlatformLabel(pid) }} 歌单…</span>
          </div>

          <div
            v-else-if="appStore.syncedPlaylists[pid]?.items.length"
            class="playlist-cards-grid"
          >
            <div
              v-for="pl in appStore.syncedPlaylists[pid].items"
              :key="`sp_${pl.platform}_${pl.id}`"
              class="pl-tile card-subtle"
              @click="openSyncedPlaylist(pl)"
            >
              <CoverImage :src="pl.cover" :alt="pl.title" :size="52" :radius="8" />
              <div class="pl-tile-info">
                <div class="pl-tile-name ellipsis">{{ pl.title }}</div>
                <div class="pl-tile-sub">
                  <span class="badge" :class="pl.kind === 'liked' ? 'badge-danger' : ''">
                    {{ kindLabel(pl.kind) }}
                  </span>
                  <template v-if="pl.trackCount != null"> · {{ pl.trackCount }} 首</template>
                </div>
              </div>
            </div>
          </div>

          <div
            v-else-if="!appStore.syncedPlaylists[pid]?.error"
            class="empty-mini"
          >
            该账号暂无返回的同步歌单。
          </div>
        </div>
      </div>
    </section>

    <!-- 3. 本地收藏歌单 -->
    <section v-else-if="activeTab === 'favorites'" class="tab-content">
      <div class="content-head">
        <div>
          <h2>本地收藏歌单与专辑</h2>
          <p class="section-hint">
            仅保存在本设备的快捷收藏书签，不会修改第三方平台的远端收藏状态。
          </p>
        </div>
      </div>
      <div v-if="appStore.favoritePlaylists.length" class="playlist-cards-grid">
        <div
          v-for="fav in appStore.favoritePlaylists"
          :key="`${fav.platform}_${fav.id}`"
          class="pl-tile card"
          @click="navigate({ name: 'remote-playlist', playlist: fav })"
        >
          <CoverImage :src="fav.cover" :alt="fav.title" :size="56" :radius="10" />
          <div class="pl-tile-info">
            <div class="pl-tile-name ellipsis">{{ fav.title }}</div>
            <div class="pl-tile-sub">
              {{ getPlatformLabel(fav.platform) }}
              <template v-if="fav.trackCount"> · {{ fav.trackCount }} 首</template>
            </div>
          </div>
          <button
            type="button"
            class="btn-icon"
            title="取消本地收藏"
            @click.stop="toggleFavoritePlaylist(fav)"
          >
            <Icons name="trash" :size="15" />
          </button>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无本地收藏的在线歌单或喜马拉雅专辑，可在歌单详情页点击「本地收藏」。
      </div>
    </section>

    <!-- 4. 最近播放 -->
    <section v-else-if="activeTab === 'recent'" ref="recentListEl" class="tab-content">
      <div class="content-head">
        <h2>最近播放</h2>
        <div class="head-ops">
          <button
            v-if="recentTracks.length"
            type="button"
            class="btn btn-tonal btn-sm"
            @click="playTrackList(recentTracks, 0)"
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

      <div v-if="recentTracks.length" class="track-list-wrap">
        <div
          v-for="(track, idx) in recentTracks"
          :key="`${trackKey(track)}_${idx}`"
          :data-track-key="trackKey(track)"
          class="track-row"
          :class="{
            playing: trackKey(player.state.current) === trackKey(track),
            'locate-flash': flashTrackId === trackKey(track),
          }"
          @dblclick="playTrackList(recentTracks, idx)"
        >
          <span class="track-index">{{ idx + 1 }}</span>
          <CoverImage :src="track.cover" :alt="track.title" :size="42" :radius="8" />
          <div class="min-w-0" style="cursor: pointer" @click="playTrackList(recentTracks, idx)">
            <div class="track-title ellipsis">{{ track.title }}</div>
            <div class="track-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
          </div>
          <div class="track-col-album ellipsis muted">{{ track.album || '—' }}</div>
          <div class="track-col-platform">
            <span class="badge">{{ getPlatformLabel(track.platform) }}</span>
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
              :class="{ active: isTrackLiked(track) }"
              title="喜欢"
              @click="toggleLikeTrack(track)"
            >
              <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
            </button>
            <button
              type="button"
              class="btn-icon"
              title="添加到歌单"
              @click="appStore.addToPlaylistTracks = [track]"
            >
              <Icons name="playlist-add" :size="15" />
            </button>
            <button
              type="button"
              class="btn-icon"
              title="加入播放队列"
              @click="enqueueTrack(track)"
            >
              <Icons name="queue" :size="15" />
            </button>
            <button
              v-if="!isXimalayaPlatform(track.platform)"
              type="button"
              class="btn-icon"
              title="下载"
              @click="requestDownloadTrack(track)"
            >
              <Icons name="download" :size="15" />
            </button>
            <button
              v-else
              type="button"
              class="btn-icon is-restricted"
              disabled
              title="喜马拉雅源因版权限制禁止下载"
              aria-label="喜马拉雅源因版权限制禁止下载"
            >
              <Icons name="ban" :size="15" />
            </button>
          </div>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无最近播放记录，播放任意歌曲后会自动记录在这里。
      </div>
    </section>

    <!-- 5. 下载管理（取消下载 / 本地播放 / 打开下载目录） -->
    <section v-else-if="activeTab === 'downloads'" class="tab-content">
      <div class="content-head">
        <div>
          <h2>下载管理</h2>
          <p class="section-hint">
            支持取消进行中的下载、直接播放本地已下载文件与打开系统下载目录（喜马拉雅节目禁止下载）
          </p>
        </div>
        <div class="head-ops">
          <button type="button" class="btn btn-outline btn-sm" @click="openDownloadsFolder">
            <Icons name="folder" :size="15" />
            打开下载目录
          </button>
        </div>
      </div>

      <div v-if="appStore.downloads.length" class="download-list">
        <div v-for="rec in appStore.downloads" :key="rec.id" class="dl-row card">
          <CoverImage :src="rec.track.cover" :alt="rec.track.title" :size="46" :radius="9" />
          <div class="dl-info">
            <div class="dl-title ellipsis">{{ rec.track.title }}</div>
            <div class="dl-sub ellipsis">
              {{ rec.track.artist }} · {{ getPlatformLabel(rec.track.platform) }}
            </div>
            <div v-if="rec.status === 'done' && rec.savedPath" class="dl-path ellipsis" :title="rec.savedPath">
              本地文件：{{ rec.savedPath }}
            </div>
            <div v-else-if="rec.status === 'error'" class="dl-err">
              失败原因：{{ rec.error || '未知错误' }}
            </div>
            <div v-else-if="rec.status === 'cancelled'" class="dl-cancelled">
              {{ rec.error || '下载已取消并清理临时文件' }}
            </div>
          </div>

          <span
            class="badge"
            :class="
              rec.status === 'done'
                ? 'badge-success'
                : rec.status === 'error'
                  ? 'badge-danger'
                  : rec.status === 'cancelled'
                    ? 'badge-warning'
                    : 'badge-accent'
            "
          >
            {{
              rec.status === 'done'
                ? '已完成'
                : rec.status === 'error'
                  ? '下载失败'
                  : rec.status === 'cancelled'
                    ? '已取消'
                    : rec.cancelling
                      ? '取消中…'
                      : '下载中…'
            }}
          </span>

          <div class="dl-actions">
            <button
              v-if="rec.status === 'downloading'"
              type="button"
              class="btn btn-danger btn-sm"
              :disabled="rec.cancelling || !rec.transferId"
              @click="cancelDownloadTask(rec.id)"
            >
              {{ rec.cancelling ? '取消中…' : '取消下载' }}
            </button>

            <button
              v-if="rec.status === 'done' && rec.savedPath"
              type="button"
              class="btn btn-tonal btn-sm"
              @click="playDownloadedRecord(rec)"
            >
              <Icons name="play" :size="13" />
              本地播放
            </button>

            <button
              v-if="
                (rec.status === 'error' || rec.status === 'cancelled') &&
                !isXimalayaPlatform(rec.track.platform)
              "
              type="button"
              class="btn btn-outline btn-sm"
              @click="requestDownloadTrack(rec.track)"
            >
              {{ rec.status === 'cancelled' ? '重新下载' : '重试' }}
            </button>

            <button
              type="button"
              class="btn-icon"
              title="移除记录"
              :disabled="rec.status === 'downloading'"
              @click="removeDownloadRecord(rec.id)"
            >
              <Icons name="trash" :size="15" />
            </button>
          </div>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无下载记录。可在搜索结果、歌单列表或底部播放栏点击下载按钮保存歌曲，或点击上方「打开下载目录」查看已存文件。
      </div>
    </section>

    <!-- 6. 平台专属（网易云云盘 / 关注歌手 / B站稍后再看 / 喜马拉雅订阅与喜欢与关注） -->
    <section v-else-if="activeTab === 'platform'" class="tab-content">
      <div class="content-head">
        <h2>平台云盘、稍后再看与关注</h2>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="loadActivePlatformSub(true)"
        >
          <Icons name="refresh" :size="14" />
          刷新当前项
        </button>
      </div>

      <div class="sub-chip-bar">
        <button
          type="button"
          class="chip"
          :class="{ active: platformSub === 'netease-cloud' }"
          @click="platformSub = 'netease-cloud'"
        >
          网易云音乐云盘
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: platformSub === 'netease-artists' }"
          @click="platformSub = 'netease-artists'"
        >
          网易云关注歌手
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: platformSub === 'bili-watchlater' }"
          @click="platformSub = 'bili-watchlater'"
        >
          B 站稍后再看
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: platformSub === 'xm-subs' }"
          @click="platformSub = 'xm-subs'"
        >
          喜马拉雅订阅专辑
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: platformSub === 'xm-liked' }"
          @click="platformSub = 'xm-liked'"
        >
          喜马拉雅喜欢的声音
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: platformSub === 'xm-following' }"
          @click="platformSub = 'xm-following'"
        >
          喜马拉雅关注主播
        </button>
      </div>

      <!-- 6.1 网易云云盘 -->
      <template v-if="platformSub === 'netease-cloud'">
        <div v-if="!appStore.accounts.netease?.cookie" class="empty-box card-subtle">
          <p>请先登录网易云音乐账号后查看音乐云盘。</p>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            style="margin-top: 10px"
            @click="openAccountQrModal('netease')"
          >
            登录网易云
          </button>
        </div>
        <div v-else-if="cloudState.loading && !cloudState.tracks.length" class="empty-box card-subtle">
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
              <div class="track-col-platform"><span class="badge">云盘</span></div>
              <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>
              <div class="track-actions">
                <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                  <Icons name="queue" :size="15" />
                </button>
                <button type="button" class="btn-icon" title="下载" @click="requestDownloadTrack(track)">
                  <Icons name="download" :size="15" />
                </button>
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

      <!-- 6.2 网易云关注歌手 -->
      <template v-else-if="platformSub === 'netease-artists'">
        <div v-if="!appStore.accounts.netease?.cookie" class="empty-box card-subtle">
          <p>请先登录网易云音乐账号查看关注的歌手。</p>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            style="margin-top: 10px"
            @click="openAccountQrModal('netease')"
          >
            登录网易云
          </button>
        </div>
        <div v-else-if="followedArtistsState.loading" class="empty-box card-subtle">
          <Icons name="loader" :size="18" class="spin" /> 正在加载关注歌手…
        </div>
        <div v-else-if="followedArtistsState.error" class="sync-err-banner" role="alert">
          <span>{{ followedArtistsState.error }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadFollowedArtists(true)">重试</button>
        </div>
        <div v-else-if="followedArtistsState.items.length" class="playlist-cards-grid">
          <div
            v-for="c in followedArtistsState.items"
            :key="`na_${c.id}`"
            class="pl-tile card"
            @click="openCreator(c)"
          >
            <CoverImage :src="c.avatar" :alt="c.name" :size="52" :radius="26" />
            <div class="pl-tile-info">
              <div class="pl-tile-name ellipsis">{{ c.name }}</div>
              <div class="pl-tile-sub ellipsis">{{ c.description || '网易云歌手' }}</div>
            </div>
          </div>
        </div>
        <div v-else class="empty-box card-subtle">暂无关注的网易云歌手。</div>
      </template>

      <!-- 6.3 B站稍后再看 -->
      <template v-else-if="platformSub === 'bili-watchlater'">
        <div v-if="!appStore.accounts.bilibili?.cookie" class="empty-box card-subtle">
          <p>请先登录哔哩哔哩账号查看稍后再看。</p>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            style="margin-top: 10px"
            @click="openAccountQrModal('bilibili')"
          >
            登录哔哩哔哩
          </button>
        </div>
        <div v-else-if="watchLaterState.loading" class="empty-box card-subtle">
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
              <div class="track-col-platform"><span class="badge">哔哩哔哩</span></div>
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
                <button type="button" class="btn-icon" title="下载" @click="requestDownloadTrack(track)">
                  <Icons name="download" :size="15" />
                </button>
              </div>
            </div>
          </div>
        </template>
        <div v-else class="empty-box card-subtle">B 站稍后再看列表为空。</div>
      </template>

      <!-- 6.4 喜马拉雅订阅 -->
      <template v-else-if="platformSub === 'xm-subs'">
        <div v-if="!appStore.accounts.ximalaya?.cookie" class="empty-box card-subtle">
          <p>请先登录喜马拉雅账号查看订阅专辑。</p>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            style="margin-top: 10px"
            @click="openAccountQrModal('ximalaya')"
          >
            登录喜马拉雅
          </button>
        </div>
        <div v-else-if="xmSubsState.loading" class="empty-box card-subtle">
          <Icons name="loader" :size="18" class="spin" /> 正在加载喜马拉雅订阅…
        </div>
        <div v-else-if="xmSubsState.error" class="sync-err-banner" role="alert">
          <span>{{ xmSubsState.error }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadXmSubs(true)">重试</button>
        </div>
        <div v-else-if="xmSubsState.items.length" class="playlist-cards-grid">
          <div
            v-for="item in xmSubsState.items"
            :key="`xmsub_${item.id}`"
            class="pl-tile card"
            @click="openRemoteAlbumOrPlaylist(item)"
          >
            <CoverImage :src="item.cover" :alt="item.title" :size="54" :radius="9" />
            <div class="pl-tile-info">
              <div class="pl-tile-name ellipsis">{{ item.title }}</div>
              <div class="pl-tile-sub">
                喜马拉雅专辑
                <template v-if="item.trackCount != null"> · {{ item.trackCount }} 集</template>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty-box card-subtle">暂无喜马拉雅订阅专辑。</div>
      </template>

      <!-- 6.5 喜马拉雅喜欢的声音 -->
      <template v-else-if="platformSub === 'xm-liked'">
        <div v-if="!appStore.accounts.ximalaya?.cookie" class="empty-box card-subtle">
          <p>请先登录喜马拉雅账号查看喜欢的声音。</p>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            style="margin-top: 10px"
            @click="openAccountQrModal('ximalaya')"
          >
            登录喜马拉雅
          </button>
        </div>
        <div v-else-if="xmLikedState.loading" class="empty-box card-subtle">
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
              <div class="track-col-platform"><span class="badge">喜马拉雅</span></div>
              <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>
              <div class="track-actions">
                <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                  <Icons name="queue" :size="15" />
                </button>
                <button
                  type="button"
                  class="btn-icon is-restricted"
                  disabled
                  title="喜马拉雅源因版权限制禁止下载"
                >
                  <Icons name="ban" :size="15" />
                </button>
              </div>
            </div>
          </div>
        </template>
        <div v-else class="empty-box card-subtle">暂无喜马拉雅喜欢的声音。</div>
      </template>

      <!-- 6.6 喜马拉雅关注主播 -->
      <template v-else>
        <div v-if="!appStore.accounts.ximalaya?.cookie" class="empty-box card-subtle">
          <p>请先登录喜马拉雅账号查看关注的主播。</p>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            style="margin-top: 10px"
            @click="openAccountQrModal('ximalaya')"
          >
            登录喜马拉雅
          </button>
        </div>
        <div v-else-if="xmFollowingState.loading" class="empty-box card-subtle">
          <Icons name="loader" :size="18" class="spin" /> 正在加载关注的主播…
        </div>
        <div v-else-if="xmFollowingState.error" class="sync-err-banner" role="alert">
          <span>{{ xmFollowingState.error }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadXmFollowing(true)">重试</button>
        </div>
        <div v-else-if="xmFollowingState.items.length" class="playlist-cards-grid">
          <div
            v-for="c in xmFollowingState.items"
            :key="`xmf_${c.id}`"
            class="pl-tile card"
            @click="openCreator(c)"
          >
            <CoverImage :src="c.avatar" :alt="c.name" :size="52" :radius="26" />
            <div class="pl-tile-info">
              <div class="pl-tile-name ellipsis">{{ c.name }}</div>
              <div class="pl-tile-sub ellipsis">{{ c.description || '喜马拉雅主播' }}</div>
            </div>
          </div>
        </div>
        <div v-else class="empty-box card-subtle">暂无关注的喜马拉雅主播。</div>
      </template>
    </section>

    <!-- 7. 喜马拉雅续播记录 -->
    <section v-else class="tab-content">
      <div class="content-head">
        <h2>喜马拉雅断点续播</h2>
        <button
          v-if="ximalayaResumeList.length"
          type="button"
          class="btn btn-ghost btn-sm"
          @click="clearXimalayaResumes"
        >
          清空续播记录
        </button>
      </div>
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
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无喜马拉雅续播进度。收听喜马拉雅节目时会自动保存断点，下次点击继续收听。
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

.tab-bar,
.sub-chip-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.tab-content {
  display: flex;
  flex-direction: column;
  gap: 14px;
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

.synced-platform-groups {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.synced-group-card {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.synced-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.synced-group-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14.5px;
}

.acc-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.sync-err-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 12.5px;
}

.sync-loading,
.empty-mini {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 4px;
  font-size: 12.5px;
  color: var(--text-muted);
}

.playlist-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.pl-tile {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);
}

.pl-tile:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.liked-cover {
  width: 56px;
  height: 56px;
  border-radius: 10px;
  background: #E11D48;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.pl-tile-info {
  flex: 1;
  min-width: 0;
}

.pl-tile-name {
  font-size: 14.5px;
  font-weight: 600;
}

.pl-tile-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 3px;
  display: flex;
  align-items: center;
  gap: 5px;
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

.dl-path {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 3px;
}

.dl-err {
  font-size: 12px;
  color: var(--danger);
  margin-top: 3px;
}

.dl-cancelled {
  font-size: 12px;
  color: var(--warning);
  margin-top: 3px;
}

.dl-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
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

.empty-box p {
  margin: 0;
}

@media (max-width: 820px) {
  .shortcuts-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
