<script setup lang="ts">
/**
 * 顶部自绘标题栏 & 精简搜索框 + 下拉结果面板：
 * - 无边框窗口拖动区（data-tauri-drag-region），按钮与输入框不可拖动
 * - 右上角挂载 WindowControls.vue（网页预览非 Tauri 下自动隐藏、界面照常）
 * - 搜索框仅保留放大镜 + 「搜索音乐」，回车搜索；平台筛选与类型切换放在搜索下拉内
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  PLATFORMS,
  player,
  recognizeSharedLink,
  searchCreators,
  searchPlaylists,
  searchTracks,
  type Creator,
  type PlatformId,
  type SharedLink,
  type Track,
} from '../../core';
import {
  appStore,
  canGoBack,
  canGoForward,
  clearSearchHistory,
  enqueueTrack,
  getActiveTogetherSummary,
  goBack,
  goForward,
  isAnyTogetherConnected,
  isTrackLiked,
  navigate,
  playTrackList,
  pushSearchHistory,
  removeSearchHistoryItem,
  requestDownloadTrack,
  searchInputRef,
  setSearchInputEl,
  showToast,
  toggleLikeTrack,
  trackKey,
  updateSettings,
  type GlassThemeId,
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
import WindowControls from './WindowControls.vue';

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
const resultType = ref<'track' | 'playlist' | 'creator'>('track');

const loading = ref(false);
const loadingMore = ref(false);
const errorMsg = ref('');
const trackResults = ref<Track[]>([]);
const playlistResults = ref<RemotePlaylistItem[]>([]);
const creatorResults = ref<Creator[]>([]);
const page = ref(1);
const hasMore = ref(false);
const searchedOnce = ref(false);
const isComposing = ref(false);

let requestToken = 0;
let lastSearchedKeyword = '';

const tauriEnv = computed(() => isTauriRuntime());
const isCurrentXimalaya = computed(() => isXimalayaPlatform(selectedPlatform.value));
const supportsCreatorSearch = computed(
  () => selectedPlatform.value === 'netease' || selectedPlatform.value === 'bilibili',
);
const recognizedLink = computed<SharedLink | undefined>(() => {
  const q = keyword.value.trim();
  if (!q) return undefined;
  return recognizeSharedLink(q);
});
const accountPlaylistScopeHint = computed(() => {
  if (resultType.value !== 'playlist') return '';
  if (selectedPlatform.value === 'bilibili') {
    return '仅搜索已登录 B 站账号个人收藏夹（平台无全站歌单搜索协议，找合集可切「UP主」）';
  }
  if (selectedPlatform.value === 'qq') {
    return '仅搜索已登录 QQ 音乐账号自建与收藏歌单（平台无全站歌单搜索协议）';
  }
  return '';
});
const activeDownloadCount = computed(
  () => appStore.downloads.filter((d) => d.status === 'downloading').length,
);

async function executeSearch(resetPage = true): Promise<void> {
  const q = keyword.value.trim();
  if (!q) {
    trackResults.value = [];
    playlistResults.value = [];
    creatorResults.value = [];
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
    } else if (
      resultType.value === 'creator' &&
      (selectedPlatform.value === 'netease' || selectedPlatform.value === 'bilibili')
    ) {
      const targetPage = resetPage ? 1 : page.value + 1;
      const list = await searchCreators(selectedPlatform.value, q, targetPage);
      if (token !== requestToken) return;
      if (resetPage) {
        creatorResults.value = list;
      } else {
        const seen = new Set(creatorResults.value.map((c) => `${c.platform}:${c.id}`));
        creatorResults.value = [
          ...creatorResults.value,
          ...list.filter((c) => !seen.has(`${c.platform}:${c.id}`)),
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
      creatorResults.value = [];
    }
  } finally {
    if (token === requestToken) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

function handleSubmit(): void {
  if (isComposing.value) return;
  dropdownOpen.value = true;
  void executeSearch(true);
}

function handleSearchEnter(e: KeyboardEvent): void {
  if (isComposing.value || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  handleSubmit();
}

function selectPlatform(platformId: PlatformId): void {
  if (selectedPlatform.value === platformId) return;
  selectedPlatform.value = platformId;
  if (resultType.value === 'creator' && platformId !== 'netease' && platformId !== 'bilibili') {
    resultType.value = 'track';
  }
  if (keyword.value.trim()) {
    void executeSearch(true);
  }
}

function switchType(nextType: 'track' | 'playlist' | 'creator'): void {
  if (resultType.value === nextType) return;
  resultType.value = nextType;
  if (keyword.value.trim()) {
    void executeSearch(true);
  }
}

function openCreatorItem(c: Creator): void {
  dropdownOpen.value = false;
  navigate({
    name: 'creator',
    platform: c.platform,
    id: c.id,
    nameHint: c.name,
    avatarHint: c.avatar,
  });
}

function sharedLinkSummary(link: SharedLink): string {
  if (link.platform === 'netease') {
    if (link.kind === 'playlist') return `网易云歌单 #${link.id}`;
    if (link.kind === 'artist') return `网易云歌手 #${link.id}`;
    return `网易云单曲 #${link.id}`;
  }
  if (link.platform === 'bilibili') {
    if (link.kind === 'uploader') return `B站 UP 主 UID ${link.id}`;
    return `B站视频 ${link.id}${link.page ? ` (P${link.page})` : ''}`;
  }
  if (link.platform === 'youtube') return `YouTube 视频 ${link.id}`;
  if (link.platform === 'qq') return `QQ 音乐单曲 ${link.id}`;
  return `酷狗分享链接`;
}

function openRecognizedSharedLink(): void {
  const link = recognizedLink.value;
  if (!link) return;
  dropdownOpen.value = false;
  if (link.platform === 'netease') {
    if (link.kind === 'playlist') {
      navigate({
        name: 'remote-playlist',
        playlist: { id: link.id, platform: 'netease', title: `网易云歌单 #${link.id}` },
      });
      return;
    }
    if (link.kind === 'artist') {
      navigate({ name: 'creator', platform: 'netease', id: link.id });
      return;
    }
    void playTrackList(
      [{ id: `netease:${link.id}`, platform: 'netease', platformId: link.id, title: `网易云歌曲 #${link.id}`, artist: '' }],
      0,
    );
    return;
  }
  if (link.platform === 'bilibili') {
    if (link.kind === 'uploader') {
      navigate({ name: 'creator', platform: 'bilibili', id: link.id });
      return;
    }
    appStore.biliPartsModal = { bvid: link.id, title: `B站视频 ${link.id}` };
    return;
  }
  if (link.platform === 'youtube') {
    void playTrackList(
      [{ id: `youtube:${link.id}`, platform: 'youtube', platformId: link.id, title: `YouTube ${link.id}`, artist: '' }],
      0,
    );
    return;
  }
  if (link.platform === 'qq') {
    void playTrackList(
      [{ id: `qq:${link.id}`, platform: 'qq', platformId: link.id, title: `QQ音乐 ${link.id}`, artist: '' }],
      0,
    );
    return;
  }
  showToast('已识别酷狗分享链接（暂不支持短链自动展开，可复制歌名搜索）', 'info', 4200);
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
  creatorResults.value = [];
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

function openLyricsStageQuick(): void {
  if (!player.state.current) {
    showToast('当前暂无正在播放的歌曲', 'info', 2000);
    return;
  }
  appStore.nowPlayingFocusLyrics = true;
  appStore.nowPlayingOpen = true;
}

function cycleThemeQuick(): void {
  const order: GlassThemeId[] = ['midnight', 'oled', 'light'];
  const labels: Record<GlassThemeId, string> = {
    midnight: '午夜深色',
    oled: '极夜纯黑',
    light: '晨曦浅色',
  };
  const idx = order.indexOf(appStore.settings.glassTheme);
  const next = order[(idx + 1) % order.length];
  updateSettings('glassTheme', next);
  showToast(`已切换至「${labels[next]}」主题`, 'info', 1800);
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

watch(keyword, (next, prev) => {
  if (next.trim() === prev.trim() || next.trim() === lastSearchedKeyword) return;
  requestToken++;
  loading.value = false;
  loadingMore.value = false;
  errorMsg.value = '';
  searchedOnce.value = false;
  trackResults.value = [];
  playlistResults.value = [];
  creatorResults.value = [];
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
  <header class="topbar" data-tauri-drag-region>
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

    <!-- 精简搜索框：仅放大镜 + 提示文字「搜索音乐」，回车搜索；平台筛选位于下拉内 -->
    <div ref="wrapperRef" class="search-anchor" role="search">
      <form class="search-pill" :class="{ open: dropdownOpen }" @submit.prevent="handleSubmit">
        <Icons name="search" :size="15" class="search-leading" />
        <label for="globalSearchInput" class="sr-only">搜索音乐</label>
        <input
          id="globalSearchInput"
          :ref="(el) => setSearchInputEl(el as HTMLInputElement | null)"
          v-model="keyword"
          type="text"
          class="search-input"
          placeholder="搜索音乐"
          autocomplete="off"
          :aria-expanded="dropdownOpen"
          aria-controls="searchDropdown"
          @focus="dropdownOpen = true"
          @compositionstart="isComposing = true"
          @compositionend="isComposing = false"
          @keydown.enter="handleSearchEnter"
        />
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
      </form>

      <Transition name="dropdown">
        <div
          v-if="dropdownOpen"
          id="searchDropdown"
          class="search-dropdown"
          role="region"
          aria-label="搜索结果与平台筛选"
        >
          <!-- 平台筛选栏（收纳在下拉内，不占搜索框） -->
          <div class="dropdown-section platform-strip">
            <button
              v-for="p in PLATFORMS"
              :key="p.id"
              type="button"
              class="chip"
              :class="{ active: selectedPlatform === p.id }"
              :aria-pressed="selectedPlatform === p.id"
              @click="selectPlatform(p.id)"
            >
              <span
                class="platform-dot"
                :style="{ background: getPlatformColor(p.id) }"
              />
              <span>{{ p.label }}</span>
            </button>
          </div>

          <!-- 类型切换与喜马拉雅策略 / QQ与B站账号范围说明 -->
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
                {{
                  isCurrentXimalaya
                    ? '喜马拉雅专辑'
                    : selectedPlatform === 'qq' || selectedPlatform === 'bilibili'
                      ? '账号歌单'
                      : '歌单'
                }}
              </button>
              <button
                v-if="supportsCreatorSearch"
                type="button"
                class="seg-btn"
                :class="{ active: resultType === 'creator' }"
                @click="switchType('creator')"
              >
                {{ selectedPlatform === 'bilibili' ? 'UP 主' : '歌手' }}
              </button>
            </div>
            <span v-if="isCurrentXimalaya" class="badge badge-danger">
              <Icons name="lock" :size="12" />
              喜马拉雅支持断点续播与字幕，禁止下载
            </span>
            <span v-else-if="accountPlaylistScopeHint" class="badge scope-hint">
              <Icons name="user" :size="12" />
              {{ accountPlaylistScopeHint }}
            </span>
          </div>

          <!-- 分享链接识别直达条 -->
          <div v-if="recognizedLink" class="shared-link-banner">
            <Icons name="link" :size="14" />
            <span class="ellipsis">已识别分享链接：{{ sharedLinkSummary(recognizedLink) }}</span>
            <button type="button" class="btn btn-primary btn-sm" @click="openRecognizedSharedLink">
              直达
            </button>
          </div>

          <!-- 搜索历史（关键词为空时） -->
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
                  aria-label="删除记录"
                  @click.stop="removeSearchHistoryItem(item)"
                >
                  <Icons name="x" :size="12" />
                </button>
              </div>
            </div>
            <div v-else class="dropdown-empty">
              输入关键词并按回车，即可在所选平台搜索歌曲、歌单或喜马拉雅专辑。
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
                    aria-label="播放"
                    @click="playFromSearch(idx)"
                  >
                    <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="8" />
                  </button>
                  <div class="search-track-main" @click="playFromSearch(idx)">
                    <div class="search-track-title-line">
                      <span class="search-track-title ellipsis">{{ track.title }}</span>
                      <span v-if="isXimalayaPlatform(track.platform)" class="badge badge-danger restrict-mini">
                        禁下载
                      </span>
                    </div>
                    <div class="search-track-sub ellipsis">
                      <span>{{ track.artist || '未知歌手' }}</span>
                      <template v-if="track.album"> · {{ track.album }}</template>
                    </div>
                  </div>
                  <span class="search-track-dur tabular">{{ formatTime(track.durationSec) }}</span>
                  <div class="search-track-ops">
                    <button
                      v-if="track.platform === 'bilibili' && /^BV/i.test(track.platformId)"
                      type="button"
                      class="btn-icon"
                      title="查看视频分P"
                      aria-label="查看视频分P"
                      @click="
                        dropdownOpen = false;
                        appStore.biliPartsModal = { bvid: track.platformId, title: track.title };
                      "
                    >
                      <Icons name="layers" :size="15" />
                    </button>
                    <button
                      v-if="isXimalayaPlatform(track.platform) && track.raw?.albumId"
                      type="button"
                      class="btn-icon"
                      title="打开所属专辑"
                      aria-label="打开所属专辑"
                      @click="openXimalayaAlbumFromTrack(track)"
                    >
                      <Icons name="playlist" :size="15" />
                    </button>
                    <button
                      type="button"
                      class="btn-icon"
                      :class="{ active: isTrackLiked(track) }"
                      :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                      :aria-label="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                      @click="toggleLikeTrack(track)"
                    >
                      <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
                    </button>
                    <button
                      type="button"
                      class="btn-icon"
                      title="添加到歌单"
                      aria-label="添加到歌单"
                      @click="appStore.addToPlaylistTracks = [track]"
                    >
                      <Icons name="playlist-add" :size="15" />
                    </button>
                    <button
                      type="button"
                      class="btn-icon"
                      title="加入播放队列"
                      aria-label="加入播放队列"
                      @click="enqueueTrack(track)"
                    >
                      <Icons name="queue" :size="15" />
                    </button>
                    <button
                      v-if="!isXimalayaPlatform(track.platform)"
                      type="button"
                      class="btn-icon"
                      title="下载到本地"
                      aria-label="下载到本地"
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
              <div v-else class="dropdown-empty">按回车键开始搜索。</div>
            </template>

            <!-- 歌手 / UP 主结果 -->
            <template v-else-if="resultType === 'creator'">
              <div v-if="creatorResults.length" class="playlist-grid">
                <button
                  v-for="c in creatorResults"
                  :key="`${c.platform}_${c.id}`"
                  type="button"
                  class="search-pl-card"
                  @click="openCreatorItem(c)"
                >
                  <CoverImage :src="c.avatar" :alt="c.name" :size="48" :radius="24" />
                  <div class="search-pl-info">
                    <div class="search-pl-title ellipsis">{{ c.name }}</div>
                    <div class="search-pl-meta ellipsis">
                      {{ c.description || (c.platform === 'bilibili' ? '哔哩哔哩 UP 主' : '网易云歌手') }}
                    </div>
                  </div>
                </button>
              </div>
              <div v-if="hasMore && creatorResults.length" class="load-more-row">
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  :disabled="loadingMore"
                  @click="executeSearch(false)"
                >
                  {{ loadingMore ? '正在加载更多…' : '加载更多' }}
                </button>
              </div>
              <div v-else-if="searchedOnce && !creatorResults.length" class="dropdown-empty">
                未找到匹配的{{ selectedPlatform === 'bilibili' ? ' UP 主' : '歌手' }}，可更换关键词再试。
              </div>
              <div v-else-if="!creatorResults.length" class="dropdown-empty">按回车键开始搜索。</div>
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
                  <CoverImage :src="item.cover" :alt="item.title" :size="50" :radius="8" />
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
                <template v-if="selectedPlatform === 'bilibili'">
                  在当前登录 B 站账号的收藏夹中未找到匹配项（暂不支持搜索全站歌单），可更换关键词或切换平台。
                </template>
                <template v-else-if="selectedPlatform === 'qq'">
                  在当前登录 QQ 音乐账号的自建/收藏歌单中未找到匹配项（暂不支持搜索全站歌单），可更换关键词或切换平台。
                </template>
                <template v-else>
                  未找到匹配的{{ isCurrentXimalaya ? '专辑' : '歌单' }}，可切换平台或更换关键词。
                </template>
              </div>
              <div v-else class="dropdown-empty">按回车键开始搜索。</div>
            </template>
          </div>
        </div>
      </Transition>
    </div>

    <!-- 可拖动空白区（无边框桌面端窗口拖动） -->
    <div class="topbar-drag-spacer" data-tauri-drag-region />

    <!-- 右侧平按钮快捷入口 + 窗口控制区 -->
    <div class="topbar-actions">
      <button
        type="button"
        class="pill-btn"
        :class="{ 'pill-live': isAnyTogetherConnected() }"
        title="前往一起听房间"
        @click="navigate({ name: 'together' })"
      >
        <span
          class="live-dot"
          :class="{ active: isAnyTogetherConnected() }"
          aria-hidden="true"
        />
        <span class="pill-label">
          {{ getActiveTogetherSummary() }}
        </span>
      </button>

      <button
        type="button"
        class="pill-btn"
        title="前往下载管理"
        @click="navigate({ name: 'library', tab: 'downloads' })"
      >
        <Icons name="download" :size="14" />
        <span class="pill-label">下载</span>
        <span v-if="activeDownloadCount > 0" class="pill-badge tabular">
          {{ activeDownloadCount }}
        </span>
      </button>

      <button
        type="button"
        class="pill-btn pill-primary"
        title="打开沉浸式逐字歌词舞台 (L)"
        @click="openLyricsStageQuick"
      >
        <Icons name="lyrics" :size="14" />
        <span class="pill-label">逐字歌词</span>
      </button>

      <span
        v-if="!tauriEnv"
        class="badge badge-warning env-badge"
        title="当前处于浏览器网页预览模式，下载与部分原生网络/Cookie 能力可能受限，桌面端 Tauri 环境可完整运行"
      >
        网页预览
      </span>

      <button
        type="button"
        class="btn-icon"
        title="切换主题（午夜深色 / 极夜纯黑 / 晨曦浅色）"
        aria-label="切换主题"
        @click="cycleThemeQuick"
      >
        <Icons name="palette" :size="17" />
      </button>

      <!-- 无边框窗口控制组件挂载位（仅 Tauri 桌面端显示，网页预览自动隐藏） -->
      <div v-if="tauriEnv" class="window-controls-slot">
        <WindowControls />
      </div>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  height: var(--topbar-h);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 18px 0 20px;
  border-bottom: 1px solid var(--border);
  background: var(--chrome-topbar-bg);
  backdrop-filter: blur(var(--blur-chrome));
  -webkit-backdrop-filter: blur(var(--blur-chrome));
  position: relative;
  z-index: 40;
  flex-shrink: 0;
  -webkit-app-region: drag;
}

.topbar-left,
.search-anchor,
.search-dropdown,
.topbar-actions,
.window-controls-slot,
.topbar button,
.topbar input {
  -webkit-app-region: no-drag;
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.topbar-drag-spacer {
  flex: 1 1 16px;
  min-width: 12px;
  height: 100%;
  -webkit-app-region: drag;
}

.search-anchor {
  flex: 0 1 360px;
  min-width: 190px;
  width: 100%;
}

.search-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 12px;
  border-radius: var(--radius-pill);
  background: var(--color-muted);
  border: 1px solid transparent;
  transition:
    border-color var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard);
}

.search-pill.open,
.search-pill:focus-within {
  background: var(--color-card);
  border-color: var(--border-strong);
}

.search-leading {
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-size: 13px;
  color: var(--color-fg);
}

.search-input::placeholder {
  color: var(--color-fg-subtle);
}

.search-clear {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-fg-muted);
  flex-shrink: 0;
}

.search-clear:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

/* Clean Solid Search Dropdown */
.search-dropdown {
  --dropdown-w: min(620px, calc(100% - 32px));
  position: absolute;
  top: calc(var(--topbar-h) - 2px);
  left: min(104px, calc(100% - var(--dropdown-w) - 16px));
  width: var(--dropdown-w);
  max-height: min(540px, calc(100vh - var(--topbar-h) - var(--dock-h) - 28px));
  display: flex;
  flex-direction: column;
  background: var(--color-card);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-dropdown);
  overflow: hidden;
  z-index: 90;
  transform-origin: top left;
}

.platform-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 11px 14px 10px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.platform-strip .chip {
  height: 27px;
  padding: 0 10px;
  font-size: 12px;
}

.platform-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.scope-hint {
  color: var(--color-fg-muted);
  background: var(--color-muted);
}

.dropdown-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
  flex-shrink: 0;
}

.segmented {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
  gap: 2px;
}

.seg-btn {
  padding: 4px 11px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-fg-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.seg-btn:hover {
  color: var(--color-fg);
}

.seg-btn.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

.dropdown-body {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  padding: 10px 12px 14px;
}

.history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.history-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-fg-muted);
}

.history-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.history-chip {
  display: inline-flex;
  align-items: center;
  background: var(--color-muted);
  border-radius: var(--radius-pill);
  overflow: hidden;
}

.history-chip-text {
  padding: 4px 8px 4px 12px;
  font-size: 12px;
  color: var(--color-fg);
}

.history-chip-text:hover {
  color: var(--accent);
}

.history-chip-del {
  padding: 4px 8px 4px 2px;
  color: var(--color-fg-subtle);
  display: inline-flex;
  align-items: center;
}

.history-chip-del:hover {
  color: var(--color-destructive);
}

.dropdown-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 34px 16px;
  color: var(--color-fg-muted);
}

.dropdown-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
}

.dropdown-error-text {
  flex: 1;
  min-width: 0;
}

.dropdown-error-text p {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: var(--color-fg);
}

.dropdown-empty {
  padding: 30px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--color-fg-muted);
}

.dropdown-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.search-track-row {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.search-track-row:hover {
  background: var(--surface-hover);
}

.search-track-row.playing {
  background: var(--surface-active);
}

.search-track-cover-btn {
  display: inline-flex;
  border-radius: 8px;
}

.search-track-main {
  min-width: 0;
  cursor: pointer;
}

.search-track-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.search-track-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-fg);
}

.search-track-row.playing .search-track-title {
  color: var(--accent);
}

.restrict-mini {
  padding: 0 5px;
  font-size: 10px;
}

.search-track-sub {
  font-size: 12px;
  color: var(--color-fg-muted);
  margin-top: 1px;
}

.search-track-dur {
  font-size: 12px;
  color: var(--color-fg-subtle);
}

.search-track-ops {
  display: flex;
  align-items: center;
  gap: 2px;
}

.search-track-ops .btn-icon {
  width: 30px;
  height: 30px;
}

.load-more-row {
  display: flex;
  justify-content: center;
  padding-top: 10px;
}

.playlist-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;
}

.search-pl-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.search-pl-card:hover {
  background: var(--surface-hover);
}

.search-pl-info {
  flex: 1;
  min-width: 0;
}

.search-pl-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-fg);
}

.search-pl-meta {
  font-size: 11.5px;
  color: var(--color-fg-muted);
  margin-top: 2px;
}

/* Topbar Right Flat Actions & Window Controls */
.topbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-fg-muted);
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.pill-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.pill-btn.pill-live {
  background: var(--accent-soft);
  color: var(--accent);
}

.pill-btn.pill-primary {
  background: var(--surface-subtle);
  color: var(--color-fg);
}

.pill-btn.pill-primary:hover {
  background: var(--surface-active);
}

.live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-fg-subtle);
  flex-shrink: 0;
}

.live-dot.active {
  background: var(--accent);
}

.pill-badge {
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: var(--accent-contrast);
  font-size: 11px;
  font-weight: 600;
}

.window-controls-slot {
  display: inline-flex;
  align-items: center;
  margin-left: 4px;
  padding-left: 8px;
  border-left: 1px solid var(--border);
  flex-shrink: 0;
}

.shared-link-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12.5px;
  font-weight: 600;
  border-bottom: 1px solid var(--border);
}

.shared-link-banner > span {
  flex: 1;
  min-width: 0;
}

/* Dropdown Transition */
.dropdown-enter-active {
  transition:
    opacity var(--dur-medium) var(--ease-emphasized-decel),
    transform var(--dur-medium) var(--ease-emphasized-decel);
}

.dropdown-leave-active {
  transition:
    opacity var(--dur-exit) var(--ease-emphasized-accel),
    transform var(--dur-exit) var(--ease-emphasized-accel);
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (max-width: 1080px) {
  .pill-label,
  .env-badge {
    display: none;
  }
  .pill-btn {
    padding: 0 9px;
  }
}
</style>
