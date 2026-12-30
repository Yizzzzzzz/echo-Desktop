<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  PLATFORMS,
  player,
  searchPlaylists,
  searchTracks,
  type PlatformId,
  type Track,
} from '../../core';
import {
  appStore,
  canGoBack,
  canGoForward,
  clearSearchHistory,
  enqueueTrack,
  goBack,
  goForward,
  isTrackLiked,
  navigate,
  playTrackList,
  pushSearchHistory,
  removeSearchHistoryItem,
  searchInputRef,
  setSearchInputEl,
  showToast,
  startDownloadTrack,
  toggleLikeTrack,
  trackKey,
  updateSettings,
} from '../state/appStore';
import {
  formatTime,
  getPlatformColor,
  getPlatformLabel,
  isTauriRuntime,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';

interface RemotePlaylistItem {
  id: string;
  platform: PlatformId;
  title: string;
  cover?: string;
  trackCount?: number;
}

const wrapperRef = ref<HTMLElement | null>(null);
const dropdownOpen = ref(false);
const keyword = ref('');
const selectedPlatform = ref<PlatformId>(PLATFORMS[0]?.id ?? ('kugou' as PlatformId));
const resultType = ref<'track' | 'playlist'>('track');

const loading = ref(false);
const loadingMore = ref(false);
const errorMsg = ref('');
const trackResults = ref<Track[]>([]);
const playlistResults = ref<RemotePlaylistItem[]>([]);
const page = ref(1);
const hasMore = ref(false);
const searchedOnce = ref(false);

let requestToken = 0;
let lastSearchedKeyword = '';

const tauriEnv = computed(() => isTauriRuntime());

const isCurrentXimalaya = computed(() => isXimalayaPlatform(selectedPlatform.value));

async function executeSearch(resetPage = true): Promise<void> {
  const q = keyword.value.trim();
  if (!q) {
    trackResults.value = [];
    playlistResults.value = [];
    errorMsg.value = '';
    searchedOnce.value = false;
    return;
  }

  lastSearchedKeyword = q;
  const token = ++requestToken;
  if (resetPage) {
    page.value = 1;
    loading.value = true;
    errorMsg.value = '';
    pushSearchHistory(q);
  } else {
    loadingMore.value = true;
  }

  try {
    if (resultType.value === 'track') {
      const targetPage = resetPage ? 1 : page.value + 1;
      const list = await searchTracks(selectedPlatform.value, q, targetPage);
      if (token !== requestToken) return;
      if (resetPage) {
        trackResults.value = list;
      } else {
        const seen = new Set(trackResults.value.map((t) => trackKey(t)));
        trackResults.value = [
          ...trackResults.value,
          ...list.filter((t) => !seen.has(trackKey(t))),
        ];
      }
      page.value = targetPage;
      hasMore.value = list.length >= 15;
    } else {
      const list = await searchPlaylists(selectedPlatform.value, q);
      if (token !== requestToken) return;
      playlistResults.value = list;
      hasMore.value = false;
    }
    searchedOnce.value = true;
  } catch (err) {
    if (token !== requestToken) return;
    errorMsg.value = toChineseError(err, '搜索失败，请检查网络或切换平台后重试');
    if (resetPage) {
      trackResults.value = [];
      playlistResults.value = [];
    }
  } finally {
    if (token === requestToken) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

function handleSubmit(): void {
  dropdownOpen.value = true;
  void executeSearch(true);
}

function selectPlatform(platformId: PlatformId): void {
  if (selectedPlatform.value === platformId) return;
  selectedPlatform.value = platformId;
  if (keyword.value.trim()) {
    void executeSearch(true);
  }
}

function switchType(nextType: 'track' | 'playlist'): void {
  if (resultType.value === nextType) return;
  resultType.value = nextType;
  if (keyword.value.trim()) {
    void executeSearch(true);
  }
}

function applyHistory(item: string): void {
  keyword.value = item;
  dropdownOpen.value = true;
  void executeSearch(true);
}

function clearKeyword(): void {
  keyword.value = '';
  trackResults.value = [];
  playlistResults.value = [];
  errorMsg.value = '';
  searchedOnce.value = false;
  searchInputRef.value?.focus();
}

function playFromSearch(index: number): void {
  void playTrackList(trackResults.value, index);
}

function openRemotePlaylist(item: RemotePlaylistItem): void {
  dropdownOpen.value = false;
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

function openXimalayaAlbumFromTrack(track: Track): void {
  const albumId = track.raw?.albumId?.trim();
  if (!albumId) {
    showToast('该声音未返回所属专辑 ID', 'info');
    return;
  }
  dropdownOpen.value = false;
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: albumId,
      platform: track.platform,
      title: track.album || track.title,
      cover: track.cover,
      isXimalayaAlbum: true,
    },
  });
}

function toggleColorModeQuick(): void {
  const next = appStore.effectiveDark ? 'light' : 'dark';
  updateSettings('colorMode', next);
  showToast(next === 'dark' ? '已切换至深色主题' : '已切换至浅色主题', 'info', 2000);
}

function onDocumentClick(e: MouseEvent): void {
  if (!dropdownOpen.value) return;
  if (wrapperRef.value && !wrapperRef.value.contains(e.target as Node)) {
    dropdownOpen.value = false;
  }
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && dropdownOpen.value) {
    dropdownOpen.value = false;
    searchInputRef.value?.blur();
  }
}

// 关键词被改动后，旧结果不能继续冒充新关键词的搜索结果
watch(keyword, (next, prev) => {
  if (next.trim() === prev.trim() || next.trim() === lastSearchedKeyword) return;
  requestToken++;
  loading.value = false;
  loadingMore.value = false;
  errorMsg.value = '';
  searchedOnce.value = false;
  trackResults.value = [];
  playlistResults.value = [];
  hasMore.value = false;
});

watch(
  () => appStore.historyIndex,
  () => {
    dropdownOpen.value = false;
  },
);

onMounted(() => {
  document.addEventListener('mousedown', onDocumentClick);
  window.addEventListener('keydown', onKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentClick);
  window.removeEventListener('keydown', onKeyDown);
});
</script>

<template>
  <header class="topbar">
    <div class="topbar-left">
      <button
        type="button"
        class="btn-icon"
        :disabled="!canGoBack()"
        title="后退"
        aria-label="后退"
        @click="goBack"
      >
        <Icons name="chevron-left" :size="18" />
      </button>
      <button
        type="button"
        class="btn-icon"
        :disabled="!canGoForward()"
        title="前进"
        aria-label="前进"
        @click="goForward"
      >
        <Icons name="chevron-right" :size="18" />
      </button>
    </div>

    <!-- 顶栏搜索框 + 下拉结果面板（无独立搜索页，按 BRIEF 定稿） -->
    <div ref="wrapperRef" class="search-anchor">
      <form class="search-pill" :class="{ open: dropdownOpen }" @submit.prevent="handleSubmit">
        <Icons name="search" :size="16" class="search-leading" />
        <input
          :ref="(el) => setSearchInputEl(el as HTMLInputElement | null)"
          v-model="keyword"
          type="text"
          class="search-input"
          placeholder="搜索歌曲、歌手、歌单或喜马拉雅专辑（Ctrl + K）"
          autocomplete="off"
          @focus="dropdownOpen = true"
        />
        <span class="search-platform-tag" :style="{ color: getPlatformColor(selectedPlatform) }">
          {{ getPlatformLabel(selectedPlatform) }}
        </span>
        <button
          v-if="keyword"
          type="button"
          class="search-clear"
          title="清空"
          aria-label="清空搜索"
          @click="clearKeyword"
        >
          <Icons name="x" :size="14" />
        </button>
        <button type="submit" class="btn btn-primary btn-sm search-submit">搜索</button>
      </form>

      <Transition name="dropdown">
        <div v-if="dropdownOpen" class="search-dropdown">
          <!-- 平台切换栏 -->
          <div class="dropdown-section platform-strip">
            <button
              v-for="p in PLATFORMS"
              :key="p.id"
              type="button"
              class="chip"
              :class="{ active: selectedPlatform === p.id }"
              @click="selectPlatform(p.id)"
            >
              <span
                class="platform-dot"
                :style="{ background: selectedPlatform === p.id ? 'currentColor' : getPlatformColor(p.id) }"
              />
              <span>{{ p.label }}</span>
            </button>
          </div>

          <!-- 类型切换与状态栏 -->
          <div class="dropdown-toolbar">
            <div class="segmented">
              <button
                type="button"
                class="seg-btn"
                :class="{ active: resultType === 'track' }"
                @click="switchType('track')"
              >
                {{ isCurrentXimalaya ? '声音 / 节目' : '歌曲' }}
              </button>
              <button
                type="button"
                class="seg-btn"
                :class="{ active: resultType === 'playlist' }"
                @click="switchType('playlist')"
              >
                {{ isCurrentXimalaya ? '喜马拉雅专辑' : '歌单' }}
              </button>
            </div>
            <span v-if="isCurrentXimalaya" class="badge badge-warning">
              喜马拉雅支持断点续播与字幕，禁止下载与音频缓存
            </span>
          </div>

          <!-- 搜索历史（关键词为空时展示） -->
          <div v-if="!keyword.trim()" class="dropdown-body">
            <div class="history-header">
              <span class="history-title">搜索历史</span>
              <button
                v-if="appStore.searchHistory.length"
                type="button"
                class="btn btn-ghost btn-sm"
                @click="clearSearchHistory"
              >
                清空
              </button>
            </div>
            <div v-if="appStore.searchHistory.length" class="history-chips">
              <div v-for="item in appStore.searchHistory" :key="item" class="history-chip">
                <button type="button" class="history-chip-text" @click="applyHistory(item)">
                  {{ item }}
                </button>
                <button
                  type="button"
                  class="history-chip-del"
                  title="删除记录"
                  @click.stop="removeSearchHistoryItem(item)"
                >
                  <Icons name="x" :size="12" />
                </button>
              </div>
            </div>
            <div v-else class="dropdown-empty">
              输入关键词并按回车，即可跨 {{ PLATFORMS.length }} 个平台即时搜索歌曲、歌单或喜马拉雅专辑。
            </div>
          </div>

          <!-- 搜索结果区 -->
          <div v-else class="dropdown-body">
            <div v-if="loading" class="dropdown-status">
              <Icons name="loader" :size="18" class="spin" />
              <span>正在 {{ getPlatformLabel(selectedPlatform) }} 中搜索「{{ keyword.trim() }}」…</span>
            </div>

            <div v-else-if="errorMsg" class="dropdown-error">
              <Icons name="alert" :size="18" />
              <div class="dropdown-error-text">
                <strong>搜索失败</strong>
                <p>{{ errorMsg }}</p>
              </div>
              <button type="button" class="btn btn-outline btn-sm" @click="executeSearch(true)">
                重试
              </button>
            </div>

            <!-- 歌曲结果 -->
            <template v-else-if="resultType === 'track'">
              <div v-if="trackResults.length" class="dropdown-list">
                <div
                  v-for="(track, idx) in trackResults"
                  :key="`${trackKey(track)}_${idx}`"
                  class="search-track-row"
                  :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
                  @dblclick="playFromSearch(idx)"
                >
                  <button
                    type="button"
                    class="search-track-cover-btn"
                    title="播放"
                    @click="playFromSearch(idx)"
                  >
                    <CoverImage :src="track.cover" :alt="track.title" :size="44" :radius="8" />
                  </button>
                  <div class="search-track-main" @click="playFromSearch(idx)">
                    <div class="search-track-title ellipsis">{{ track.title }}</div>
                    <div class="search-track-sub ellipsis">
                      <span>{{ track.artist || '未知歌手' }}</span>
                      <template v-if="track.album"> · {{ track.album }}</template>
                    </div>
                  </div>
                  <span class="search-track-dur">{{ formatTime(track.durationSec) }}</span>
                  <div class="search-track-ops">
                    <button
                      v-if="isXimalayaPlatform(track.platform) && track.raw?.albumId"
                      type="button"
                      class="btn-icon"
                      title="打开所属专辑"
                      @click="openXimalayaAlbumFromTrack(track)"
                    >
                      <Icons name="playlist" :size="15" />
                    </button>
                    <button
                      type="button"
                      class="btn-icon"
                      :class="{ active: isTrackLiked(track) }"
                      :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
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
                      type="button"
                      class="btn-icon"
                      v-if="!isXimalayaPlatform(track.platform)"
                      title="下载"
                      @click="startDownloadTrack(track)"
                    >
                      <Icons name="download" :size="15" />
                    </button>
                  </div>
                </div>

                <div v-if="hasMore" class="load-more-row">
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    :disabled="loadingMore"
                    @click="executeSearch(false)"
                  >
                    {{ loadingMore ? '正在加载更多…' : '加载更多结果' }}
                  </button>
                </div>
              </div>
              <div v-else-if="searchedOnce" class="dropdown-empty">
                在 {{ getPlatformLabel(selectedPlatform) }} 中未找到与「{{ keyword.trim() }}」匹配的歌曲，可切换其他平台再试。
              </div>
              <div v-else class="dropdown-empty">按回车键或点击「搜索」开始检索。</div>
            </template>

            <!-- 歌单 / 喜马拉雅专辑结果 -->
            <template v-else>
              <div v-if="playlistResults.length" class="playlist-grid">
                <button
                  v-for="item in playlistResults"
                  :key="`${item.platform}_${item.id}`"
                  type="button"
                  class="search-pl-card"
                  @click="openRemotePlaylist(item)"
                >
                  <CoverImage :src="item.cover" :alt="item.title" :size="52" :radius="10" />
                  <div class="search-pl-info">
                    <div class="search-pl-title ellipsis">{{ item.title }}</div>
                    <div class="search-pl-meta">
                      <span>{{ getPlatformLabel(item.platform) }}</span>
                      <span v-if="item.trackCount"> · {{ item.trackCount }} 首</span>
                    </div>
                  </div>
                </button>
              </div>
              <div v-else-if="searchedOnce" class="dropdown-empty">
                未找到匹配的{{ isCurrentXimalaya ? '专辑' : '歌单' }}，可切换平台或更换关键词。
              </div>
              <div v-else class="dropdown-empty">按回车键或点击「搜索」开始检索。</div>
            </template>
          </div>
        </div>
      </Transition>
    </div>

    <div class="topbar-right">
      <span
        v-if="!tauriEnv"
        class="badge badge-warning env-badge"
        title="当前处于浏览器网页预览模式，下载与部分原生网络/Cookie能力可能受限，桌面端 Tauri 环境可完整运行"
      >
        网页预览
      </span>
      <button
        type="button"
        class="btn-icon"
        :title="appStore.effectiveDark ? '切换到浅色模式' : '切换到深色模式'"
        @click="toggleColorModeQuick"
      >
        <Icons name="palette" :size="18" />
      </button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  height: var(--topbar-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 24px;
  border-bottom: 1px solid var(--border);
  background: var(--glass-bg);
  backdrop-filter: blur(14px);
  z-index: 60;
  flex-shrink: 0;
}

.topbar-left,
.topbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.search-anchor {
  position: relative;
  flex: 1;
  max-width: 640px;
}

.search-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 6px 0 14px;
  border-radius: var(--radius-pill);
  background: var(--surface-low);
  border: 1px solid var(--border);
  transition: border-color 0.16s ease, box-shadow 0.16s ease, background-color 0.16s ease;
}

.search-pill.open,
.search-pill:focus-within {
  background: var(--bg-elevated);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.search-leading {
  color: var(--text-muted);
  flex-shrink: 0;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-size: 13.5px;
  color: var(--text);
}

.search-input::placeholder {
  color: var(--text-muted);
}

.search-platform-tag {
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-mid);
  flex-shrink: 0;
}

.search-clear {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
}

.search-clear:hover {
  background: var(--surface-high);
  color: var(--text);
}

.search-submit {
  border-radius: var(--radius-pill);
  padding: 5px 14px;
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  max-height: min(74vh, 620px);
  display: flex;
  flex-direction: column;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
  z-index: 90;
}

.platform-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 12px 14px 10px;
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.platform-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dropdown-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
  flex-shrink: 0;
}

.segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: var(--radius-md);
  background: var(--surface-low);
}

.seg-btn {
  padding: 4px 12px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-secondary);
}

.seg-btn.active {
  background: var(--bg-elevated);
  color: var(--text);
  box-shadow: var(--shadow-sm);
}

.dropdown-body {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  padding: 12px 14px 16px;
}

.history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.history-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.history-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.history-chip {
  display: inline-flex;
  align-items: center;
  background: var(--surface-low);
  border-radius: var(--radius-pill);
  overflow: hidden;
}

.history-chip-text {
  padding: 5px 8px 5px 12px;
  font-size: 12.5px;
  color: var(--text);
}

.history-chip-text:hover {
  color: var(--accent);
}

.history-chip-del {
  padding: 5px 8px 5px 2px;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
}

.history-chip-del:hover {
  color: var(--danger);
}

.dropdown-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 36px 16px;
  color: var(--text-secondary);
}

.dropdown-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--danger-soft);
  color: var(--danger);
}

.dropdown-error-text {
  flex: 1;
  min-width: 0;
}

.dropdown-error-text p {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: var(--text);
}

.dropdown-empty {
  padding: 32px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}

.dropdown-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.search-track-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border-radius: var(--radius-md);
  transition: background-color 0.14s ease;
}

.search-track-row:hover {
  background: var(--surface-low);
}

.search-track-row.playing {
  background: var(--accent-soft);
}

.search-track-cover-btn {
  flex-shrink: 0;
  border-radius: 8px;
}

.search-track-main {
  flex: 1;
  min-width: 0;
  cursor: pointer;
}

.search-track-title {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--text);
}

.search-track-row.playing .search-track-title {
  color: var(--accent);
  font-weight: 600;
}

.search-track-sub {
  font-size: 12px;
  color: var(--text-secondary);
}

.search-track-dur {
  font-size: 12px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.search-track-ops {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.load-more-row {
  display: flex;
  justify-content: center;
  padding-top: 10px;
}

.playlist-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 10px;
}

.search-pl-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: var(--radius-md);
  background: var(--surface-low);
  text-align: left;
  transition: background-color 0.14s ease;
}

.search-pl-card:hover {
  background: var(--surface-high);
}

.search-pl-info {
  flex: 1;
  min-width: 0;
}

.search-pl-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text);
}

.search-pl-meta {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 3px;
}

.env-badge {
  cursor: help;
}

.dropdown-enter-active,
.dropdown-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>
