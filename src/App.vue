<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { player } from './core';
import {
  appStore,
  broadcastTogetherState,
  currentRoute,
  initAppStore,
  searchInputRef,
  showToast,
} from './ui/state/appStore';
import { toChineseError } from './ui/utils/format';
import AddToPlaylistModal from './ui/components/AddToPlaylistModal.vue';
import DesktopClose from './ui/components/DesktopClose.vue';
import BiliPartsModal from './ui/components/BiliPartsModal.vue';
import NowPlayingOverlay from './ui/components/NowPlayingOverlay.vue';
import PlayerBar from './ui/components/PlayerBar.vue';
import QrLoginModal from './ui/components/QrLoginModal.vue';
import QueueDrawer from './ui/components/QueueDrawer.vue';
import SidebarNav from './ui/components/SidebarNav.vue';
import ToastHost from './ui/components/ToastHost.vue';
import TopSearchBar from './ui/components/TopSearchBar.vue';
import AlbumView from './ui/views/AlbumView.vue';
import CreatorView from './ui/views/CreatorView.vue';
import DiscoverView from './ui/views/DiscoverView.vue';
import HomeView from './ui/views/HomeView.vue';
import DownloadsView from './ui/views/DownloadsView.vue';
import LibraryView from './ui/views/LibraryView.vue';
import ListenTogetherView from './ui/views/ListenTogetherView.vue';
import PlaylistView from './ui/views/PlaylistView.vue';
import SettingsView from './ui/views/SettingsView.vue';
import StatsView from './ui/views/StatsView.vue';

initAppStore();

const route = computed(() => currentRoute());
const initialRailNoTransition = ref(true);

const routeStageKey = computed(() => {
  const r = route.value;
  if (r.name === 'playlist') return `playlist:${r.playlistId}`;
  if (r.name === 'remote-playlist') return `remote:${r.playlist.platform}:${r.playlist.id}`;
  if (r.name === 'creator') return `creator:${r.platform}:${r.id}`;
  if (r.name === 'album') return `album:${r.platform}:${r.id}`;
  return r.name;
});

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function handleGlobalShortcuts(e: KeyboardEvent): void {
  // Ctrl+K 或 Cmd+K 聚焦顶栏搜索框
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    searchInputRef.value?.focus();
    searchInputRef.value?.select();
    return;
  }

  // Esc 依次关闭弹窗 / 播放页 / 队列抽屉
  if (e.key === 'Escape') {
    if (appStore.qrModalPlatform) {
      appStore.qrModalForceRescan = false;
      appStore.qrModalPlatform = null;
    } else if (appStore.addToPlaylistTracks) {
      appStore.addToPlaylistTracks = null;
      appStore.onAddedToLiked = null;
    } else if (appStore.biliPartsModal) {
      appStore.biliPartsModal = null;
    } else if (appStore.createPlaylistModalOpen) {
      appStore.createPlaylistModalOpen = false;
    } else if (appStore.queueOpen) {
      appStore.queueOpen = false;
    } else if (appStore.nowPlayingOpen) {
      appStore.nowPlayingOpen = false;
    }
    return;
  }

  if (isTypingTarget(e.target)) return;

  if (e.key === '/') {
    e.preventDefault();
    searchInputRef.value?.focus();
    return;
  }

  if (e.key.toLowerCase() === 'l' && player.state.current) {
    e.preventDefault();
    appStore.nowPlayingFocusLyrics = true;
    appStore.nowPlayingOpen = !appStore.nowPlayingOpen;
    return;
  }

  const targetEl = e.target instanceof HTMLElement ? e.target : null;
  if (e.code === 'Space' && targetEl?.closest('button, a, [role="slider"]')) return;
  if (e.code === 'Space' && player.state.current) {
    e.preventDefault();
    togglePlayback();
  }
}

function togglePlayback(): void {
  if (!player.state.current) return;
  void player
    .toggle()
    .then(() => broadcastTogetherState(player.state.playing ? 'play' : 'pause'))
    .catch((err) => showToast(`播放控制失败：${toChineseError(err)}`, 'error'));
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalShortcuts);
  requestAnimationFrame(() => {
    initialRailNoTransition.value = false;
  });
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalShortcuts);
});
</script>

<template>
  <a href="#main-content" class="skip-link">跳转到主工作区</a>

  <div
    class="echo-shell"
    :class="{
      'rail-collapsed': appStore.settings.sidebarCollapsed,
      'rail-no-transition': initialRailNoTransition,
    }"
  >
    <!-- 左侧可收起导航栏（贴底延伸至界面最底部，不被播放栏遮挡） -->
    <SidebarNav />

    <!-- 右侧主内容列（毛玻璃顶栏搜索 + 页面视口 + 底部播放坞） -->
    <div class="echo-main-column">
      <TopSearchBar />

      <main id="main-content" class="echo-viewport" tabindex="-1">
        <div :key="routeStageKey" class="view-stage">
          <HomeView v-if="route.name === 'home'" />
          <DiscoverView v-else-if="route.name === 'discover'" />
          <CreatorView v-else-if="route.name === 'creator'" />
          <AlbumView v-else-if="route.name === 'album'" />
          <DownloadsView v-else-if="route.name === 'downloads'" />
          <LibraryView v-else-if="route.name === 'library'" />
          <PlaylistView
            v-else-if="
              route.name === 'liked' ||
              route.name === 'playlist' ||
              route.name === 'remote-playlist'
            "
          />
          <ListenTogetherView v-else-if="route.name === 'together'" />
          <StatsView v-else-if="route.name === 'stats'" />
          <SettingsView v-else-if="route.name === 'settings'" />
        </div>
      </main>

      <!-- 底部播放坞（位于主内容列底部，不遮挡侧栏底部账号区） -->
      <PlayerBar />
    </div>

    <!-- 播放队列抽屉 -->
    <QueueDrawer />

    <!-- 全屏沉浸播放页与逐字歌词舞台 -->
    <NowPlayingOverlay />

    <!-- 全局弹窗：五平台扫码登录 / 添加到歌单 / 新建歌单 / B站分P -->
    <QrLoginModal />
    <AddToPlaylistModal />
    <BiliPartsModal />

    <!-- 全局中文提示条 -->
    <DesktopClose @toggle="togglePlayback" />
    <ToastHost />
  </div>
</template>
