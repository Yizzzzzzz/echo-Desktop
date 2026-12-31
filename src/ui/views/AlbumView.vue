<script setup lang="ts">
/**
 * 网易云专辑详情页（接入 neteaseAlbum）
 */
import { computed, ref, watch } from 'vue';
import { neteaseAlbum, player, type AlbumInfo, type Track } from '../../core';
import {
  appStore,
  currentRoute,
  enqueueTrack,
  isNeteaseRemoteLiked,
  isTrackLiked,
  navigate,
  playTrackList,
  requestDownloadTrack,
  toggleLikeTrack,
  toggleNeteaseRemoteLike,
  trackKey,
} from '../state/appStore';
import { formatTime, toChineseError } from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';

const route = computed(() => currentRoute());
const albumTarget = computed(() => (route.value.name === 'album' ? route.value : null));

const albumData = ref<(AlbumInfo & { tracks: Track[] }) | null>(null);
const loading = ref(false);
const error = ref('');
let token = 0;

async function loadAlbum(): Promise<void> {
  if (!albumTarget.value) return;
  const req = ++token;
  loading.value = true;
  error.value = '';
  try {
    const res = await neteaseAlbum(albumTarget.value.id);
    if (req !== token) return;
    albumData.value = res;
  } catch (err) {
    if (req !== token) return;
    albumData.value = null;
    error.value = toChineseError(err, '加载专辑详情失败');
  } finally {
    if (req === token) loading.value = false;
  }
}

function openArtist(): void {
  if (!albumData.value?.artistId) return;
  navigate({
    name: 'creator',
    platform: 'netease',
    id: albumData.value.artistId,
    nameHint: albumData.value.artist,
  });
}

watch(
  () => albumTarget.value?.id,
  () => {
    void loadAlbum();
  },
  { immediate: true },
);
</script>

<template>
  <div v-if="albumTarget" class="album-page">
    <section class="album-hero card">
      <CoverImage
        :src="albumData?.cover || albumTarget.coverHint"
        :alt="albumData?.title || albumTarget.titleHint || '专辑'"
        :size="144"
        :radius="14"
      />
      <div class="album-info">
        <div class="badges">
          <span class="badge badge-accent">网易云专辑</span>
          <span v-if="albumData" class="badge">{{ albumData.tracks.length }} 首</span>
        </div>
        <h1 class="album-title">{{ albumData?.title || albumTarget.titleHint || `专辑 #${albumTarget.id}` }}</h1>
        <div v-if="albumData?.artist" class="album-artist-row">
          <button
            v-if="albumData.artistId"
            type="button"
            class="artist-link"
            @click="openArtist"
          >
            <Icons name="user" :size="14" />
            <span>{{ albumData.artist }}</span>
          </button>
          <span v-else class="muted">{{ albumData.artist }}</span>
        </div>
        <p v-if="albumData?.description" class="album-desc">{{ albumData.description }}</p>
        <div class="hero-actions">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="!albumData?.tracks.length"
            @click="albumData && playTrackList(albumData.tracks, 0)"
          >
            <Icons name="play" :size="14" />
            播放全部
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="loading"
            @click="loadAlbum"
          >
            <Icons name="refresh" :size="14" :class="{ spin: loading }" />
            刷新
          </button>
        </div>
      </div>
    </section>

    <div v-if="loading" class="state-box card-subtle">
      <Icons name="loader" :size="18" class="spin" /> 正在加载专辑曲目…
    </div>
    <div v-else-if="error" class="err-box" role="alert">
      <span>{{ error }}</span>
      <button type="button" class="btn btn-outline btn-sm" @click="loadAlbum">重试</button>
    </div>
    <section v-else-if="albumData?.tracks.length" class="card panel">
      <div class="track-list">
        <div
          v-for="(track, idx) in albumData.tracks"
          :key="`alb_t_${trackKey(track)}_${idx}`"
          class="track-row"
          :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
          @dblclick="playTrackList(albumData.tracks, idx)"
        >
          <span class="track-index">{{ idx + 1 }}</span>
          <CoverImage :src="track.cover || albumData.cover" :alt="track.title" :size="40" :radius="7" />
          <div class="min-w-0" style="cursor: pointer" @click="playTrackList(albumData.tracks, idx)">
            <div class="track-title ellipsis">{{ track.title }}</div>
            <div class="track-artist ellipsis">{{ track.artist || albumData.artist }}</div>
          </div>
          <div class="track-col-album ellipsis muted">{{ albumData.title }}</div>
          <div class="track-col-platform"><span class="badge">网易云</span></div>
          <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>
          <div class="track-actions">
            <button
              v-if="appStore.accounts.netease?.cookie"
              type="button"
              class="btn-icon"
              :class="{ active: isNeteaseRemoteLiked(track) }"
              title="同步网易云红心"
              @click="toggleNeteaseRemoteLike(track)"
            >
              <Icons name="cloud" :size="14" />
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
      </div>
    </section>
    <div v-else class="state-box card-subtle">该专辑暂无可播放曲目。</div>
  </div>
</template>

<style scoped>
.album-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1200px;
}

.album-hero {
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 20px 22px;
  flex-wrap: wrap;
}

.album-info {
  flex: 1;
  min-width: 240px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.badges,
.hero-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.album-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}

.artist-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--accent);
  font-size: 13.5px;
  font-weight: 600;
}

.artist-link:hover {
  text-decoration: underline;
}

.album-desc {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.panel {
  padding: 14px 16px;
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

.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 30px 16px;
  color: var(--text-secondary);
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
</style>
