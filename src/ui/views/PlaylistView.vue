<script setup lang="ts">
/**
 * 歌单 / 我喜欢的音乐 / 收藏歌单 / 喜马拉雅专辑详情页
 * - 区分「本地收藏（写入 echo.pc.favoritePlaylists.v1）」与「远端平台收藏状态（只读查询 isAccountPlaylistFavorite）」
 * - 喜马拉雅专辑拉取 ximalayaAlbumInfo（主播跳转、简介、曲目数），支持断点续播、正/倒序、跳集，禁止下载
 * - 网易云曲目支持同步远端红心（toggleNeteaseRemoteLike）；B站视频支持查看分P
 */
import { computed, nextTick, ref, watch } from 'vue';
import {
  isAccountPlaylistFavorite,
  player,
  playlistTracks,
  ximalayaAlbumInfo,
  type AlbumInfo,
  type Track,
} from '../../core';
import {
  appStore,
  currentRoute,
  deleteLocalPlaylist,
  enqueueTrack,
  getLatestXimalayaResumeForAlbum,
  getXimalayaResumeForTrack,
  isFavoritePlaylist,
  isNeteaseRemoteLiked,
  isPlaylistPinned,
  isTrackLiked,
  navigate,
  playTrackList,
  removeTracksFromPlaylist,
  renameLocalPlaylist,
  requestDownloadTrack,
  showToast,
  toggleFavoritePlaylist,
  toggleLikeTrack,
  toggleNeteaseRemoteLike,
  togglePinPlaylist,
  trackKey,
} from '../state/appStore';
import {
  formatTime,
  getPlatformLabel,
  isQrLoginPlatformId,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';
import LocatePlayingButton from '../components/LocatePlayingButton.vue';

const listContainerRef = ref<HTMLElement | null>(null);
const filterQuery = ref('');
const descending = ref(false);
const jumpInput = ref('');
const showJumpBox = ref(false);

const remoteTracks = ref<Track[]>([]);
const remoteLoading = ref(false);
const remoteError = ref('');

// 远端平台只读收藏状态（与本地收藏明确区分；查询失败绝不解释为 false）
const remoteFavStatus = ref<'idle' | 'loading' | 'yes' | 'no' | 'error'>('idle');
const remoteFavError = ref('');

// 喜马拉雅专辑详情（主播、简介等）
const xmAlbumMeta = ref<AlbumInfo | null>(null);

const multiSelect = ref(false);
const selectedKeys = ref<Set<string>>(new Set());
const flashTrackId = ref('');

const renaming = ref(false);
const renameDraft = ref('');

let loadToken = 0;

const route = computed(() => currentRoute());

const mode = computed<'liked' | 'local' | 'remote'>(() => {
  if (route.value.name === 'liked') return 'liked';
  if (route.value.name === 'playlist') return 'local';
  return 'remote';
});

const localPlaylist = computed(() => {
  const cur = route.value;
  if (cur.name !== 'playlist') return null;
  return appStore.localPlaylists.find((p) => p.id === cur.playlistId) ?? null;
});

const remoteRef = computed(() =>
  route.value.name === 'remote-playlist' ? route.value.playlist : null,
);

const isXimalayaAlbum = computed(
  () =>
    mode.value === 'remote' &&
    Boolean(
      remoteRef.value &&
        (remoteRef.value.isXimalayaAlbum || isXimalayaPlatform(remoteRef.value.platform)),
    ),
);

const canCheckRemoteFavorite = computed(() => {
  if (mode.value !== 'remote' || !remoteRef.value) return false;
  const p = remoteRef.value.platform;
  return isQrLoginPlatformId(p) && Boolean(appStore.accounts[p]?.cookie);
});

const syncedKindBadge = computed(() => {
  const k = remoteRef.value?.syncedKind;
  if (!k) return '';
  if (k === 'liked') return '平台喜欢（只读同步）';
  if (k === 'created') return '平台自建（只读同步）';
  if (k === 'favorite') return '平台收藏（只读同步）';
  return '平台同步（只读）';
});

const baseTracks = computed<Track[]>(() => {
  if (mode.value === 'liked') return appStore.likedTracks;
  if (mode.value === 'local') return localPlaylist.value?.tracks ?? [];
  return remoteTracks.value;
});

const displayedTracks = computed<Track[]>(() => {
  const ordered = descending.value ? [...baseTracks.value].reverse() : baseTracks.value;
  const q = filterQuery.value.trim().toLowerCase();
  if (!q) return ordered;
  return ordered.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      (t.artist ?? '').toLowerCase().includes(q) ||
      (t.album ?? '').toLowerCase().includes(q),
  );
});

const headerTitle = computed(() => {
  if (mode.value === 'liked') return '我喜欢';
  if (mode.value === 'local') return localPlaylist.value?.name ?? '本地歌单';
  return xmAlbumMeta.value?.title || remoteRef.value?.title || '在线歌单';
});

const headerCover = computed(() => {
  if (mode.value === 'remote') {
    return xmAlbumMeta.value?.cover || remoteRef.value?.cover || baseTracks.value[0]?.cover;
  }
  return baseTracks.value[0]?.cover;
});

const ximalayaResumeCandidate = computed(() => {
  if (!isXimalayaAlbum.value || !remoteRef.value) return null;
  const byAlbum = getLatestXimalayaResumeForAlbum(remoteRef.value.id);
  if (byAlbum) return byAlbum;
  const candidates = baseTracks.value
    .map((t) => getXimalayaResumeForTrack(t))
    .filter((x): x is NonNullable<typeof x> => Boolean(x && x.positionSec > 5))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return candidates[0] ?? null;
});

const currentPlayingInVisible = computed(() => {
  const cur = player.state.current;
  if (!cur) return false;
  const k = trackKey(cur);
  return displayedTracks.value.some((t) => trackKey(t) === k);
});

async function queryRemoteFavoriteStatus(token: number): Promise<void> {
  if (!remoteRef.value || !canCheckRemoteFavorite.value) {
    remoteFavStatus.value = 'idle';
    remoteFavError.value = '';
    return;
  }
  remoteFavStatus.value = 'loading';
  remoteFavError.value = '';
  try {
    const favored = await isAccountPlaylistFavorite(remoteRef.value.platform, remoteRef.value.id);
    if (token !== loadToken) return;
    remoteFavStatus.value = favored ? 'yes' : 'no';
  } catch (err) {
    if (token !== loadToken) return;
    remoteFavStatus.value = 'error';
    remoteFavError.value = toChineseError(err, '远端收藏状态查询失败');
  }
}

async function loadRemoteTracks(): Promise<void> {
  if (route.value.name !== 'remote-playlist') return;
  const target = route.value.playlist;
  const token = ++loadToken;
  remoteLoading.value = true;
  remoteError.value = '';
  xmAlbumMeta.value = null;

  if (canCheckRemoteFavorite.value) {
    void queryRemoteFavoriteStatus(token);
  } else {
    remoteFavStatus.value = 'idle';
    remoteFavError.value = '';
  }

  if (target.isXimalayaAlbum || isXimalayaPlatform(target.platform)) {
    void ximalayaAlbumInfo(target.id)
      .then((info) => {
        if (token === loadToken) xmAlbumMeta.value = info;
      })
      .catch(() => {
        // 专辑详情补充失败不影响曲目列表打开
      });
  }

  try {
    const list = await playlistTracks(target.platform, target.id);
    if (token !== loadToken) return;
    remoteTracks.value = list;
  } catch (err) {
    if (token !== loadToken) return;
    remoteTracks.value = [];
    remoteError.value = toChineseError(err, '加载歌单曲目失败，请检查网络或登录后重试');
  } finally {
    if (token === loadToken) remoteLoading.value = false;
  }
}

watch(
  () => route.value,
  () => {
    filterQuery.value = '';
    descending.value = false;
    multiSelect.value = false;
    selectedKeys.value = new Set();
    renaming.value = false;
    showJumpBox.value = false;
    if (route.value.name === 'remote-playlist') {
      void loadRemoteTracks();
    }
  },
  { immediate: true },
);

function handlePrimaryPlay(): void {
  if (!displayedTracks.value.length) return;
  if (isXimalayaAlbum.value && ximalayaResumeCandidate.value) {
    const idx = displayedTracks.value.findIndex(
      (t) => trackKey(t) === ximalayaResumeCandidate.value?.trackId,
    );
    if (idx >= 0) {
      void playTrackList(displayedTracks.value, idx);
      return;
    }
    void playTrackList([ximalayaResumeCandidate.value.track], 0);
    return;
  }
  void playTrackList(displayedTracks.value, 0);
}

async function handleJumpEpisode(): Promise<void> {
  const num = Number.parseInt(String(jumpInput.value ?? '').trim(), 10);
  if (!Number.isFinite(num) || num < 1 || num > baseTracks.value.length) {
    showToast(`请输入 1 到 ${baseTracks.value.length} 之间的分集序号`, 'error');
    return;
  }
  const target = baseTracks.value[num - 1];
  const k = trackKey(target);
  await nextTick();
  const row = listContainerRef.value?.querySelector(`[data-track-key="${CSS.escape(k)}"]`);
  row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  flashTrackId.value = k;
  window.setTimeout(() => {
    if (flashTrackId.value === k) flashTrackId.value = '';
  }, 1300);
  showJumpBox.value = false;
  jumpInput.value = '';
}

async function locatePlayingTrack(): Promise<void> {
  const cur = player.state.current;
  if (!cur) return;
  const k = trackKey(cur);
  await nextTick();
  const row = listContainerRef.value?.querySelector(`[data-track-key="${CSS.escape(k)}"]`);
  if (row) {
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashTrackId.value = k;
    window.setTimeout(() => {
      if (flashTrackId.value === k) flashTrackId.value = '';
    }, 1200);
  }
}

function toggleSelectTrack(k: string): void {
  const next = new Set(selectedKeys.value);
  if (next.has(k)) next.delete(k);
  else next.add(k);
  selectedKeys.value = next;
}

function toggleSelectAll(): void {
  if (selectedKeys.value.size === displayedTracks.value.length) {
    selectedKeys.value = new Set();
  } else {
    selectedKeys.value = new Set(displayedTracks.value.map((t) => trackKey(t)));
  }
}

function addSelectedToPlaylist(): void {
  const chosen = displayedTracks.value.filter((t) => selectedKeys.value.has(trackKey(t)));
  if (!chosen.length) return;
  appStore.addToPlaylistTracks = chosen;
}

function removeSelected(): void {
  if (!selectedKeys.value.size) return;
  if (mode.value === 'local' && localPlaylist.value) {
    removeTracksFromPlaylist(localPlaylist.value.id, selectedKeys.value);
  } else if (mode.value === 'liked') {
    for (const t of [...appStore.likedTracks]) {
      if (selectedKeys.value.has(trackKey(t))) {
        toggleLikeTrack(t);
      }
    }
  }
  selectedKeys.value = new Set();
  multiSelect.value = false;
}

function startRename(): void {
  if (!localPlaylist.value) return;
  renameDraft.value = localPlaylist.value.name;
  renaming.value = true;
}

function commitRename(): void {
  if (!localPlaylist.value) return;
  const res = renameLocalPlaylist(localPlaylist.value.id, renameDraft.value);
  if (!res.ok) {
    showToast(res.error || '重命名失败', 'error');
    return;
  }
  renaming.value = false;
}

function handleDeletePlaylist(): void {
  if (!localPlaylist.value) return;
  if (window.confirm(`确定要删除歌单「${localPlaylist.value.name}」吗？`)) {
    deleteLocalPlaylist(localPlaylist.value.id);
  }
}

function openXmAnchor(): void {
  if (!xmAlbumMeta.value?.artistId) return;
  navigate({
    name: 'creator',
    platform: 'ximalaya',
    id: xmAlbumMeta.value.artistId,
    nameHint: xmAlbumMeta.value.artist,
  });
}
</script>

<template>
  <div class="playlist-page">
    <!-- 歌单头部信息 -->
    <section class="pl-header card">
      <div v-if="mode === 'liked' && !headerCover" class="liked-hero-cover">
        <Icons name="heart-filled" :size="48" />
      </div>
      <CoverImage v-else :src="headerCover" :alt="headerTitle" :size="148" :radius="14" />

      <div class="pl-header-info">
        <div class="pl-badges">
          <span class="badge badge-accent">
            {{
              mode === 'liked'
                ? '我喜欢'
                : mode === 'local'
                  ? '本地歌单'
                  : isXimalayaAlbum
                    ? '喜马拉雅专辑'
                    : `${getPlatformLabel(remoteRef?.platform)}歌单`
            }}
          </span>
          <span v-if="syncedKindBadge" class="badge">{{ syncedKindBadge }}</span>
          <span class="badge">
            {{ baseTracks.length || xmAlbumMeta?.trackCount || remoteRef?.trackCount || 0 }} 首
          </span>
          <span v-if="isXimalayaAlbum" class="badge badge-warning">
            禁止下载与音频缓存 · 支持断点续播
          </span>
        </div>

        <div v-if="renaming" class="rename-row">
          <input
            v-model="renameDraft"
            type="text"
            class="input"
            style="max-width: 300px"
            @keyup.enter="commitRename"
          />
          <button type="button" class="btn btn-primary btn-sm" @click="commitRename">保存</button>
          <button type="button" class="btn btn-ghost btn-sm" @click="renaming = false">取消</button>
        </div>
        <h1 v-else class="pl-title">{{ headerTitle }}</h1>

        <!-- 喜马拉雅主播与简介 -->
        <div v-if="xmAlbumMeta" class="xm-meta-block">
          <button
            v-if="xmAlbumMeta.artistId"
            type="button"
            class="xm-anchor-link"
            @click="openXmAnchor"
          >
            <Icons name="user" :size="13" />
            <span>主播：{{ xmAlbumMeta.artist || '查看主页' }}</span>
          </button>
          <span v-else-if="xmAlbumMeta.artist" class="muted">主播：{{ xmAlbumMeta.artist }}</span>
          <p v-if="xmAlbumMeta.description" class="xm-desc">{{ xmAlbumMeta.description }}</p>
        </div>

        <p v-if="ximalayaResumeCandidate" class="resume-hint">
          上次收听：{{ ximalayaResumeCandidate.title }}（{{ formatTime(ximalayaResumeCandidate.positionSec) }}）
        </p>

        <!-- 远端平台收藏状态（只读，与本地收藏明确分离） -->
        <div v-if="canCheckRemoteFavorite && remoteFavStatus !== 'idle'" class="remote-fav-row">
          <span v-if="remoteFavStatus === 'loading'" class="badge">正在查询平台收藏状态…</span>
          <span v-else-if="remoteFavStatus === 'yes'" class="badge badge-success">
            平台账号已收藏（只读）
          </span>
          <span v-else-if="remoteFavStatus === 'no'" class="badge">
            未在平台账号收藏（只读）
          </span>
          <span v-else-if="remoteFavStatus === 'error'" class="badge badge-danger" :title="remoteFavError">
            平台收藏状态查询失败：{{ remoteFavError }}
          </span>
        </div>

        <div class="pl-action-bar">
          <button
            type="button"
            class="btn btn-primary"
            :disabled="!displayedTracks.length"
            @click="handlePrimaryPlay"
          >
            <Icons name="play" :size="16" />
            {{ isXimalayaAlbum && ximalayaResumeCandidate ? '继续收听' : '播放全部' }}
          </button>

          <button
            v-if="mode === 'remote' && remoteRef"
            type="button"
            class="btn btn-tonal"
            title="保存到本设备收藏歌单列表，不影响第三方平台远端状态"
            @click="toggleFavoritePlaylist(remoteRef)"
          >
            <Icons
              :name="isFavoritePlaylist(remoteRef.platform, remoteRef.id) ? 'heart-filled' : 'heart'"
              :size="16"
            />
            {{ isFavoritePlaylist(remoteRef.platform, remoteRef.id) ? '已本地收藏' : '本地收藏' }}
          </button>

          <button
            v-if="mode === 'remote' && remoteRef"
            type="button"
            class="btn btn-outline"
            :title="
              isPlaylistPinned(remoteRef.platform, remoteRef.id)
                ? '从左侧栏取消固定'
                : '固定到左侧栏（与我喜欢同一分类）'
            "
            @click="togglePinPlaylist(remoteRef)"
          >
            <Icons
              :name="isPlaylistPinned(remoteRef.platform, remoteRef.id) ? 'pin-filled' : 'pin'"
              :size="15"
            />
            {{ isPlaylistPinned(remoteRef.platform, remoteRef.id) ? '已固定侧栏' : '固定到侧栏' }}
          </button>

          <button
            v-if="isXimalayaAlbum"
            type="button"
            class="btn btn-outline"
            @click="descending = !descending"
          >
            <Icons name="sort" :size="15" />
            {{ descending ? '当前倒序' : '当前正序' }}
          </button>

          <button
            v-if="isXimalayaAlbum && displayedTracks.length > 1"
            type="button"
            class="btn btn-outline"
            @click="showJumpBox = !showJumpBox"
          >
            跳集
          </button>

          <button
            v-if="mode === 'local' && localPlaylist"
            type="button"
            class="btn btn-outline"
            @click="startRename"
          >
            <Icons name="edit" :size="15" />
            重命名
          </button>

          <button
            v-if="mode === 'local' && localPlaylist"
            type="button"
            class="btn btn-danger"
            @click="handleDeletePlaylist"
          >
            <Icons name="trash" :size="15" />
            删除歌单
          </button>

          <button
            v-if="mode === 'remote'"
            type="button"
            class="btn btn-outline"
            :disabled="remoteLoading"
            @click="loadRemoteTracks"
          >
            <Icons name="refresh" :size="15" :class="{ spin: remoteLoading }" />
            刷新
          </button>
        </div>

        <!-- 喜马拉雅跳集输入条 -->
        <div v-if="showJumpBox" class="jump-bar">
          <input
            v-model="jumpInput"
            type="number"
            min="1"
            :max="displayedTracks.length"
            class="input"
            style="width: 140px"
            :placeholder="`1 ~ ${displayedTracks.length}`"
            @keyup.enter="handleJumpEpisode"
          />
          <button type="button" class="btn btn-primary btn-sm" @click="handleJumpEpisode">
            定位分集
          </button>
        </div>
      </div>
    </section>

    <!-- 工具栏：歌单内搜索 + 多选 -->
    <section class="pl-toolbar">
      <div class="pl-search-box">
        <Icons name="search" :size="15" />
        <input
          v-model="filterQuery"
          type="text"
          class="pl-search-input"
          placeholder="搜索歌单内歌曲、歌手或专辑…"
        />
        <button v-if="filterQuery" type="button" class="btn-icon" @click="filterQuery = ''">
          <Icons name="x" :size="13" />
        </button>
      </div>

      <div class="pl-toolbar-right">
        <template v-if="multiSelect">
          <button type="button" class="btn btn-outline btn-sm" @click="toggleSelectAll">
            {{ selectedKeys.size === displayedTracks.length ? '取消全选' : '全选' }}
          </button>
          <button
            type="button"
            class="btn btn-tonal btn-sm"
            :disabled="!selectedKeys.size"
            @click="addSelectedToPlaylist"
          >
            添加到歌单 ({{ selectedKeys.size }})
          </button>
          <button
            v-if="mode === 'local' || mode === 'liked'"
            type="button"
            class="btn btn-danger btn-sm"
            :disabled="!selectedKeys.size"
            @click="removeSelected"
          >
            移除 ({{ selectedKeys.size }})
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            @click="
              multiSelect = false;
              selectedKeys = new Set();
            "
          >
            完成
          </button>
        </template>
        <button
          v-else
          type="button"
          class="btn btn-outline btn-sm"
          :disabled="!displayedTracks.length"
          @click="multiSelect = true"
        >
          多选管理
        </button>
      </div>
    </section>

    <!-- 状态与歌曲列表 -->
    <div v-if="remoteLoading" class="pl-state card-subtle">
      <Icons name="loader" :size="20" class="spin" />
      <span>正在加载{{ isXimalayaAlbum ? '专辑分集' : '歌单内容' }}…</span>
    </div>

    <div v-else-if="remoteError" class="pl-error card-subtle">
      <Icons name="alert" :size="20" />
      <div class="pl-error-body">
        <strong>加载失败</strong>
        <p>{{ remoteError }}</p>
      </div>
      <button type="button" class="btn btn-outline btn-sm" @click="loadRemoteTracks">
        重试
      </button>
    </div>

    <div v-else-if="displayedTracks.length" ref="listContainerRef" class="pl-track-list">
      <div class="track-table-head track-row">
        <span class="track-index">#</span>
        <span />
        <span>标题 / 歌手</span>
        <span class="track-col-album">专辑</span>
        <span class="track-col-platform">平台</span>
        <span>时长</span>
        <span style="text-align: right">操作</span>
      </div>

      <div
        v-for="(track, idx) in displayedTracks"
        :key="`${trackKey(track)}_${idx}`"
        :data-track-key="trackKey(track)"
        class="track-row"
        :class="{
          playing: trackKey(player.state.current) === trackKey(track),
          'locate-flash': flashTrackId === trackKey(track),
        }"
        @dblclick="playTrackList(displayedTracks, idx)"
      >
        <div class="track-index">
          <input
            v-if="multiSelect"
            type="checkbox"
            :checked="selectedKeys.has(trackKey(track))"
            @change="toggleSelectTrack(trackKey(track))"
          />
          <span v-else>{{ idx + 1 }}</span>
        </div>

        <CoverImage :src="track.cover" :alt="track.title" :size="42" :radius="8" />

        <div
          class="track-title-col"
          @click="multiSelect ? toggleSelectTrack(trackKey(track)) : playTrackList(displayedTracks, idx)"
        >
          <div class="track-title ellipsis">
            {{ track.title }}
            <span
              v-if="getXimalayaResumeForTrack(track)"
              class="badge badge-accent"
              style="margin-left: 6px"
            >
              已听至 {{ formatTime(getXimalayaResumeForTrack(track)?.positionSec) }}
            </span>
          </div>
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
            v-if="track.platform === 'netease' && appStore.accounts.netease?.cookie"
            type="button"
            class="btn-icon"
            :class="{ active: isNeteaseRemoteLiked(track) }"
            :title="isNeteaseRemoteLiked(track) ? '取消网易云红心（同步远端）' : '同步到网易云红心'"
            @click="toggleNeteaseRemoteLike(track)"
          >
            <Icons name="cloud" :size="14" />
          </button>
          <button
            type="button"
            class="btn-icon"
            :class="{ active: isTrackLiked(track) }"
            :title="isTrackLiked(track) ? '取消本地喜欢' : '加入本地喜欢'"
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

    <div v-else class="pl-state card-subtle">
      {{
        filterQuery
          ? '歌单内没有找到匹配的歌曲'
          : '歌单里还没有歌曲，可以通过顶栏搜索添加喜欢的曲目。'
      }}
    </div>

    <!-- 悬浮圆形定位当前播放按钮 -->
    <LocatePlayingButton :visible="currentPlayingInVisible" @locate="locatePlayingTrack" />
  </div>
</template>

<style scoped>
.playlist-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1220px;
}

.pl-header {
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 22px 24px;
  flex-wrap: wrap;
}

.liked-hero-cover {
  width: 148px;
  height: 148px;
  border-radius: 14px;
  background: #E11D48;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.pl-header-info {
  flex: 1;
  min-width: 240px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pl-badges {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pl-title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.25;
}

.xm-meta-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-items: flex-start;
}

.xm-anchor-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 600;
  color: var(--accent);
}

.xm-anchor-link:hover {
  text-decoration: underline;
}

.xm-desc {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.remote-fav-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.rename-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.resume-hint {
  margin: 0;
  font-size: 13px;
  color: var(--accent);
}

.pl-action-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 4px;
}

.jump-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pl-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.pl-search-box {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(320px, 100%);
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  background: var(--color-muted);
  border: 1px solid transparent;
  color: var(--color-fg-muted);
}

.pl-search-box:focus-within {
  border-color: var(--border-strong);
  background: var(--color-card);
}

.pl-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 13px;
}

.pl-toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pl-track-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.track-table-head {
  font-size: 12px;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border);
  border-radius: 0;
  padding-bottom: 8px;
  margin-bottom: 4px;
}

.track-table-head:hover {
  background: transparent;
}

.track-title-col {
  min-width: 0;
  cursor: pointer;
}

.track-artist,
.muted {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.pl-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 42px 20px;
  color: var(--text-secondary);
}

.pl-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 18px;
  border-color: var(--danger);
  color: var(--danger);
}

.pl-error-body {
  flex: 1;
}

.pl-error-body p {
  margin: 2px 0 0;
  font-size: 13px;
  color: var(--text);
}
</style>
