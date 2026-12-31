<script setup lang="ts">
/**
 * 创作者详情页：
 * - 网易云歌手：neteaseArtist / neteaseArtistSongs (hot|time) / neteaseArtistAlbums -> AlbumView
 * - Bilibili UP主：biliUploader / biliUploaderVideos / biliUploaderLists -> PlaylistView
 * - 喜马拉雅主播：ximalayaAnchorAlbums -> PlaylistView
 */
import { computed, reactive, ref, watch } from 'vue';
import {
  biliUploader,
  biliUploaderLists,
  biliUploaderVideos,
  neteaseArtist,
  neteaseArtistAlbums,
  neteaseArtistSongs,
  player,
  ximalayaAnchorAlbums,
  type AlbumInfo,
  type Creator,
  type PlaylistResult,
  type Track,
} from '../../core';
import {
  appStore,
  currentRoute,
  enqueueTrack,
  isTrackLiked,
  navigate,
  playTrackList,
  requestDownloadTrack,
  toggleLikeTrack,
  trackKey,
} from '../state/appStore';
import { formatTime, getPlatformLabel, isXimalayaPlatform, toChineseError } from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';

const route = computed(() => currentRoute());
const creatorTarget = computed(() => (route.value.name === 'creator' ? route.value : null));

const activeTab = ref<'primary' | 'secondary'>('primary');
const neteaseSongOrder = ref<'hot' | 'time'>('hot');

const state = reactive({
  profile: null as Creator | null,
  profileLoading: false,
  profileError: '',
  tracks: [] as Track[],
  tracksLoading: false,
  tracksLoadingMore: false,
  tracksError: '',
  tracksPage: 1,
  tracksHasMore: false,
  albums: [] as AlbumInfo[],
  lists: [] as PlaylistResult[],
  listsTotal: 0,
  secondaryLoading: false,
  secondaryError: '',
});

let loadToken = 0;

const displayName = computed(
  () => state.profile?.name || creatorTarget.value?.nameHint || `创作者 #${creatorTarget.value?.id ?? ''}`,
);
const displayAvatar = computed(
  () => state.profile?.avatar || creatorTarget.value?.avatarHint || '',
);

async function loadCreatorAll(): Promise<void> {
  const target = creatorTarget.value;
  if (!target) return;
  const token = ++loadToken;
  activeTab.value = 'primary';

  state.profile = null;
  state.profileError = '';
  state.tracks = [];
  state.tracksError = '';
  state.tracksPage = 1;
  state.tracksHasMore = false;
  state.albums = [];
  state.lists = [];
  state.listsTotal = 0;
  state.secondaryError = '';

  if (target.platform === 'netease') {
    state.profileLoading = true;
    state.tracksLoading = true;
    state.secondaryLoading = true;
    void neteaseArtist(target.id)
      .then((c) => {
        if (token === loadToken) state.profile = c;
      })
      .catch((err) => {
        if (token === loadToken) state.profileError = toChineseError(err, '读取歌手资料失败');
      })
      .finally(() => {
        if (token === loadToken) state.profileLoading = false;
      });

    void loadNeteaseSongs(true, token);

    void neteaseArtistAlbums(target.id, 0, 30)
      .then((albums) => {
        if (token === loadToken) state.albums = albums;
      })
      .catch((err) => {
        if (token === loadToken) state.secondaryError = toChineseError(err, '读取歌手专辑失败');
      })
      .finally(() => {
        if (token === loadToken) state.secondaryLoading = false;
      });
  } else if (target.platform === 'bilibili') {
    state.profileLoading = true;
    state.tracksLoading = true;
    state.secondaryLoading = true;
    void biliUploader(target.id)
      .then((c) => {
        if (token === loadToken) state.profile = c;
      })
      .catch((err) => {
        if (token === loadToken) state.profileError = toChineseError(err, '读取 UP 主信息失败');
      })
      .finally(() => {
        if (token === loadToken) state.profileLoading = false;
      });

    void loadBiliVideos(true, token);

    void biliUploaderLists(target.id, 1)
      .then((lists) => {
        if (token === loadToken) state.lists = lists;
      })
      .catch((err) => {
        if (token === loadToken) state.secondaryError = toChineseError(err, '读取 UP 主合集与系列失败');
      })
      .finally(() => {
        if (token === loadToken) state.secondaryLoading = false;
      });
  } else {
    state.secondaryLoading = true;
    void ximalayaAnchorAlbums(target.id)
      .then((res) => {
        if (token === loadToken) {
          state.lists = res.albums;
          state.listsTotal = res.total;
        }
      })
      .catch((err) => {
        if (token === loadToken) state.secondaryError = toChineseError(err, '读取喜马拉雅主播专辑失败');
      })
      .finally(() => {
        if (token === loadToken) state.secondaryLoading = false;
      });
  }
}

async function loadNeteaseSongs(reset = true, token = loadToken): Promise<void> {
  const target = creatorTarget.value;
  if (!target || target.platform !== 'netease') return;
  if (reset) {
    state.tracksLoading = true;
    state.tracksError = '';
  } else {
    if (state.tracksLoadingMore || !state.tracksHasMore) return;
    state.tracksLoadingMore = true;
  }
  try {
    const offset = reset ? 0 : state.tracks.length;
    const list = await neteaseArtistSongs(target.id, neteaseSongOrder.value, offset, 50);
    if (token !== loadToken) return;
    state.tracks = reset ? list : [...state.tracks, ...list];
    state.tracksHasMore = list.length >= 45;
  } catch (err) {
    if (token !== loadToken) return;
    state.tracksError = toChineseError(err, '读取歌手歌曲失败');
  } finally {
    if (token === loadToken) {
      state.tracksLoading = false;
      state.tracksLoadingMore = false;
    }
  }
}

async function loadBiliVideos(reset = true, token = loadToken): Promise<void> {
  const target = creatorTarget.value;
  if (!target || target.platform !== 'bilibili') return;
  const nextPage = reset ? 1 : state.tracksPage + 1;
  if (reset) {
    state.tracksLoading = true;
    state.tracksError = '';
  } else {
    if (state.tracksLoadingMore || !state.tracksHasMore) return;
    state.tracksLoadingMore = true;
  }
  try {
    const list = await biliUploaderVideos(target.id, nextPage);
    if (token !== loadToken) return;
    state.tracks = reset ? list : [...state.tracks, ...list];
    state.tracksPage = nextPage;
    state.tracksHasMore = list.length >= 25;
  } catch (err) {
    if (token !== loadToken) return;
    state.tracksError = toChineseError(err, '读取 UP 主投稿失败');
  } finally {
    if (token === loadToken) {
      state.tracksLoading = false;
      state.tracksLoadingMore = false;
    }
  }
}

function switchNeteaseOrder(order: 'hot' | 'time'): void {
  if (neteaseSongOrder.value === order) return;
  neteaseSongOrder.value = order;
  void loadNeteaseSongs(true);
}

function openAlbum(album: AlbumInfo): void {
  navigate({
    name: 'album',
    platform: 'netease',
    id: album.id,
    titleHint: album.title,
    coverHint: album.cover,
  });
}

function openRemoteList(item: PlaylistResult): void {
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: item.id,
      platform: item.platform,
      title: item.title,
      cover: item.cover,
      trackCount: item.trackCount,
      isXimalayaAlbum: isXimalayaPlatform(item.platform),
    },
  });
}

watch(
  () => creatorTarget.value && `${creatorTarget.value.platform}:${creatorTarget.value.id}`,
  () => {
    void loadCreatorAll();
  },
  { immediate: true },
);
</script>

<template>
  <div v-if="creatorTarget" class="creator-page">
    <section class="creator-hero card">
      <CoverImage :src="displayAvatar" :alt="displayName" :size="108" :radius="54" />
      <div class="creator-info">
        <div class="badges">
          <span class="badge badge-accent">{{ getPlatformLabel(creatorTarget.platform) }}</span>
          <span class="badge">
            {{
              creatorTarget.platform === 'netease'
                ? '歌手'
                : creatorTarget.platform === 'bilibili'
                  ? 'UP 主'
                  : '喜马拉雅主播'
            }}
          </span>
          <span class="badge tabular">ID: {{ creatorTarget.id }}</span>
        </div>
        <h1 class="creator-name">{{ displayName }}</h1>
        <p v-if="state.profile?.description" class="creator-desc">{{ state.profile.description }}</p>
        <p v-else-if="state.profileError" class="creator-err">{{ state.profileError }}</p>
        <div class="hero-actions">
          <button
            v-if="state.tracks.length"
            type="button"
            class="btn btn-primary btn-sm"
            @click="playTrackList(state.tracks, 0)"
          >
            <Icons name="play" :size="14" />
            播放全部 ({{ state.tracks.length }})
          </button>
          <button type="button" class="btn btn-outline btn-sm" @click="loadCreatorAll">
            <Icons name="refresh" :size="14" />
            刷新
          </button>
        </div>
      </div>
    </section>

    <!-- 喜马拉雅主播仅展示公开专辑 -->
    <template v-if="creatorTarget.platform === 'ximalaya'">
      <section class="card panel">
        <div class="panel-head">
          <h2>公开专辑（{{ state.lists.length }} / 共 {{ state.listsTotal || state.lists.length }}）</h2>
        </div>
        <div v-if="state.secondaryLoading" class="state-box card-subtle">
          <Icons name="loader" :size="16" class="spin" /> 正在加载主播专辑…
        </div>
        <div v-else-if="state.secondaryError" class="err-box" role="alert">
          <span>{{ state.secondaryError }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadCreatorAll">重试</button>
        </div>
        <div v-else-if="state.lists.length" class="pl-grid">
          <button
            v-for="item in state.lists"
            :key="`xma_${item.id}`"
            type="button"
            class="pl-card card-subtle"
            @click="openRemoteList(item)"
          >
            <CoverImage :src="item.cover" :alt="item.title" :size="56" :radius="8" />
            <div class="pl-meta">
              <div class="pl-title">{{ item.title }}</div>
              <div class="pl-sub">
                喜马拉雅专辑
                <template v-if="item.trackCount != null"> · {{ item.trackCount }} 集</template>
              </div>
            </div>
          </button>
        </div>
        <div v-else class="state-box card-subtle">该主播暂无公开专辑。</div>
      </section>
    </template>

    <!-- 网易云歌手 / B站 UP 主双 Tab -->
    <template v-else>
      <div class="tab-bar">
        <button
          type="button"
          class="chip"
          :class="{ active: activeTab === 'primary' }"
          @click="activeTab = 'primary'"
        >
          {{ creatorTarget.platform === 'netease' ? '歌曲作品' : '投稿视频' }} ({{ state.tracks.length }})
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: activeTab === 'secondary' }"
          @click="activeTab = 'secondary'"
        >
          {{
            creatorTarget.platform === 'netease'
              ? `专辑 (${state.albums.length})`
              : `合集与系列 (${state.lists.length})`
          }}
        </button>
        <div
          v-if="creatorTarget.platform === 'netease' && activeTab === 'primary'"
          class="mode-switch"
          style="margin-left: auto"
        >
          <button
            type="button"
            class="mode-btn"
            :class="{ active: neteaseSongOrder === 'hot' }"
            @click="switchNeteaseOrder('hot')"
          >
            热门排序
          </button>
          <button
            type="button"
            class="mode-btn"
            :class="{ active: neteaseSongOrder === 'time' }"
            @click="switchNeteaseOrder('time')"
          >
            按时间
          </button>
        </div>
      </div>

      <!-- 歌曲 / 投稿列表 -->
      <section v-if="activeTab === 'primary'" class="card panel">
        <div v-if="state.tracksLoading && !state.tracks.length" class="state-box card-subtle">
          <Icons name="loader" :size="16" class="spin" /> 正在加载作品…
        </div>
        <div v-else-if="state.tracksError" class="err-box" role="alert">
          <span>{{ state.tracksError }}</span>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            @click="creatorTarget.platform === 'netease' ? loadNeteaseSongs(true) : loadBiliVideos(true)"
          >
            重试
          </button>
        </div>
        <div v-else-if="state.tracks.length" class="track-list">
          <div
            v-for="(track, idx) in state.tracks"
            :key="`cr_${trackKey(track)}_${idx}`"
            class="track-row"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @dblclick="playTrackList(state.tracks, idx)"
          >
            <span class="track-index">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="7" />
            <div class="min-w-0" style="cursor: pointer" @click="playTrackList(state.tracks, idx)">
              <div class="track-title ellipsis">{{ track.title }}</div>
              <div class="track-artist ellipsis">{{ track.artist || displayName }}</div>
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
              <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                <Icons name="queue" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="下载"
                @click="requestDownloadTrack(track)"
              >
                <Icons name="download" :size="15" />
              </button>
            </div>
          </div>

          <div v-if="state.tracksHasMore" class="load-more-row">
            <button
              type="button"
              class="btn btn-outline btn-sm"
              :disabled="state.tracksLoadingMore"
              @click="creatorTarget.platform === 'netease' ? loadNeteaseSongs(false) : loadBiliVideos(false)"
            >
              {{ state.tracksLoadingMore ? '加载中…' : '加载更多' }}
            </button>
          </div>
        </div>
        <div v-else class="state-box card-subtle">暂无作品数据。</div>
      </section>

      <!-- 专辑 / 合集与系列 -->
      <section v-else class="card panel">
        <div v-if="state.secondaryLoading" class="state-box card-subtle">
          <Icons name="loader" :size="16" class="spin" /> 正在加载…
        </div>
        <div v-else-if="state.secondaryError" class="err-box" role="alert">
          <span>{{ state.secondaryError }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadCreatorAll">重试</button>
        </div>

        <div v-else-if="creatorTarget.platform === 'netease' && state.albums.length" class="pl-grid">
          <button
            v-for="alb in state.albums"
            :key="`alb_${alb.id}`"
            type="button"
            class="pl-card card-subtle"
            @click="openAlbum(alb)"
          >
            <CoverImage :src="alb.cover" :alt="alb.title" :size="58" :radius="8" />
            <div class="pl-meta">
              <div class="pl-title">{{ alb.title }}</div>
              <div class="pl-sub">
                {{ alb.artist || displayName }}
                <template v-if="alb.trackCount != null"> · {{ alb.trackCount }} 首</template>
              </div>
            </div>
          </button>
        </div>

        <div v-else-if="creatorTarget.platform === 'bilibili' && state.lists.length" class="pl-grid">
          <button
            v-for="item in state.lists"
            :key="`bl_${item.id}`"
            type="button"
            class="pl-card card-subtle"
            @click="openRemoteList(item)"
          >
            <CoverImage :src="item.cover" :alt="item.title" :size="58" :radius="8" />
            <div class="pl-meta">
              <div class="pl-title">{{ item.title }}</div>
              <div class="pl-sub">
                B站合集/系列
                <template v-if="item.trackCount != null"> · {{ item.trackCount }} 个视频</template>
              </div>
            </div>
          </button>
        </div>

        <div v-else class="state-box card-subtle">暂无相关专辑或合集。</div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.creator-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1200px;
}

.creator-hero {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 20px 22px;
  flex-wrap: wrap;
}

.creator-info {
  flex: 1;
  min-width: 240px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.creator-name {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}

.creator-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.creator-err {
  margin: 0;
  font-size: 12.5px;
  color: var(--color-destructive);
}

.hero-actions,
.tab-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.mode-switch {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
}

.mode-btn {
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--color-fg-muted);
}

.mode-btn.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

.panel {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.panel-head h2 {
  margin: 0;
  font-size: 16px;
}

.track-list {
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

.pl-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 10px;
}

.pl-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  text-align: left;
}

.pl-card:hover {
  background: var(--surface-hover);
}

.pl-meta {
  flex: 1;
  min-width: 0;
}

.pl-title {
  font-size: 13.5px;
  font-weight: 600;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pl-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 3px;
}

.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 16px;
  color: var(--text-secondary);
  font-size: 13px;
}

.err-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 13px;
}

.load-more-row {
  display: flex;
  justify-content: center;
  padding: 10px 0 4px;
}
</style>
